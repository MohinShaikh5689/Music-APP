import { Platform } from 'react-native';
import TrackPlayer, { Capability, Event, IOSCategory, State } from 'react-native-track-player';
import { API_BASE_URL } from './api';
import { artworkUrl, FULL_ART_PX } from './artwork';
import { recordPlay } from './history';
import { createHlsSourceUrl } from './hls-source';
import { resolveStream, type TrackSummary } from './music';

let setupPromise: Promise<void> | null = null;

export function setupPlayer(): Promise<void> {
  if (!setupPromise) {
    setupPromise = (async () => {
      await TrackPlayer.setupPlayer({
        // Explicit rather than relying on the native default: `.playback`
        // is what actually lets audio play through the iOS silent/mute
        // switch and continue in the background - the default `ambient`-
        // like categories would otherwise produce total, error-free silence
        // exactly when the switch is flipped, which is easy to mistake for
        // a broken stream.
        iosCategory: IOSCategory.Playback,
      });
      await TrackPlayer.updateOptions({
        capabilities: [
          Capability.Play,
          Capability.Pause,
          Capability.SkipToNext,
          Capability.SkipToPrevious,
        ],
        compactCapabilities: [Capability.Play, Capability.Pause],
        // Drives lastKnownPosition below, so a failed stream can be resumed
        // from where it died rather than from the start.
        progressUpdateEventInterval: 1,
      });
    })();
  }
  return setupPromise;
}

// State for stream recovery. googlevideo URLs stop serving after a handful of
// requests (see hls-playlist.ts), and the URL never recovers - but a freshly
// resolved URL starts with a fresh budget. So on a playback failure we resolve
// again, load the new source and seek back to where we were.
let currentTrack: TrackSummary | null = null;

// An app-level queue. The native queue deliberately holds one track: stream
// URLs are resolved per track and expire, so they can't all be added upfront.
// Skipping therefore means resolving the neighbour and playing it through the
// same proven path, rather than TrackPlayer.skipToNext() - which silently did
// nothing on a single-track queue, leaving the Dynamic Island's skip buttons
// dead even though the capabilities were registered.
let queue: TrackSummary[] = [];
let queueIndex = -1;
const queueListeners = new Set<() => void>();
export interface QueueSnapshot {
  tracks: TrackSummary[];
  index: number;
  hasPrevious: boolean;
  hasNext: boolean;
  /**
   * True between picking a track and handing a URL to the player. The player's
   * own state is still whatever the previous track left behind for that
   * stretch, so it is the only way the UI can tell "working on it" from
   * "paused".
   */
  resolving: boolean;
}

let resolving = false;

let queueSnapshot: QueueSnapshot = {
  tracks: [],
  index: -1,
  hasPrevious: false,
  hasNext: false,
  resolving: false,
};

function publishQueue(): void {
  if (
    queue === queueSnapshot.tracks &&
    queueIndex === queueSnapshot.index &&
    resolving === queueSnapshot.resolving
  ) {
    return;
  }
  // Identity only changes when the contents do, so useSyncExternalStore is stable.
  queueSnapshot = {
    tracks: queue,
    index: queueIndex,
    hasPrevious: queueIndex > 0,
    hasNext: queueIndex >= 0 && queueIndex < queue.length - 1,
    resolving,
  };
  queueListeners.forEach((listener) => listener());
}

export function subscribeToQueue(listener: () => void): () => void {
  queueListeners.add(listener);
  return () => {
    queueListeners.delete(listener);
  };
}

export function getQueueSnapshot(): QueueSnapshot {
  return queueSnapshot;
}
let lastKnownPosition = 0;
let recoveryAttempts = 0;
let lastRecoveryPosition = 0;
let recovering: Promise<boolean> | null = null;
const MAX_RECOVERY_ATTEMPTS = 3;

export function notePlaybackProgress(positionSec: number): void {
  if (positionSec > 0) lastKnownPosition = positionSec;
  // A long track can legitimately outlive several stream URLs, so the attempt
  // budget is meant to stop a *failure loop*, not to cap a track's lifetime.
  // Once a recovery has produced real, sustained playback, give it back.
  if (recoveryAttempts > 0 && positionSec - lastRecoveryPosition > 30) {
    recoveryAttempts = 0;
  }
}

async function resolvePlayableUrl(track: TrackSummary): Promise<{ url: string; mimeType: string }> {
  const stream = await resolveStream(track.videoId);
  let url: string;
  if (Platform.OS === 'ios') {
    url = await createHlsSourceUrl(track.videoId, stream.url);
  } else if (Platform.OS === 'web') {
    url = `${API_BASE_URL}/audio/${track.videoId}`;
  } else {
    url = stream.url;
  }
  return { url, mimeType: stream.mimeType };
}

/**
 * Called from the playback service when the player reports State.Error.
 * Resolves true if playback was resumed with a fresh stream URL.
 */
export function recoverFromPlaybackError(): Promise<boolean> {
  if (recovering) return recovering;
  recovering = (async () => {
    const track = currentTrack;
    if (!track || recoveryAttempts >= MAX_RECOVERY_ATTEMPTS) return false;
    recoveryAttempts += 1;
    const resumeAt = lastKnownPosition;
    lastRecoveryPosition = resumeAt;
    console.log(`Recovering playback (attempt ${recoveryAttempts}) at ${resumeAt.toFixed(1)}s`);
    try {
      const { url, mimeType } = await resolvePlayableUrl(track);
      // Order matters. SwiftAudioEx watches AVPlayer's timeControlStatus and
      // treats a dip to .paused while playWhenReady is true and currentTime is
      // mid-track as an *external* pause (a bluetooth device disconnecting),
      // forcing playWhenReady = false. Seeking a freshly loaded item produces
      // exactly that dip, so load -> seek -> play left the player paused at the
      // resume position. Seeking while already paused takes the harmless branch
      // of that check, so pause first and only then start playback.
      await TrackPlayer.pause();
      await TrackPlayer.load({
        url,
        contentType: mimeType,
        // Extra fields survive on the Track and come back from
        // useActiveTrack(); the now playing screen needs this to fetch lyrics.
        videoId: track.videoId,
        title: track.title,
        artist: track.artist,
        album: track.album,
        artwork: artworkUrl(track.thumbnailUrl, FULL_ART_PX),
        duration: track.durationSeconds,
      });
      if (resumeAt > 1) await TrackPlayer.seekTo(resumeAt);
      await TrackPlayer.play();
      return await confirmPlaying();
    } catch (err) {
      console.error('Playback recovery failed', err);
      return false;
    } finally {
      recovering = null;
    }
  })();
  return recovering;
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * play() only means the command was accepted. If the same external-pause
 * heuristic still catches us (it fires on any rate-0 moment mid-track), the
 * player settles on Paused with no error, so re-issue play() a few times
 * before reporting the recovery as failed.
 */
async function confirmPlaying(): Promise<boolean> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    await delay(500);
    const { state } = await TrackPlayer.getPlaybackState();
    if (state === State.Playing) return true;
    if (state === State.Error) return false;
    // Buffering/Loading is the player doing its job - a fresh segment fetch on
    // a slow connection legitimately takes a while, and an earlier 3s budget
    // reported failure while playback was still on its way.
    if (state === State.Paused || state === State.Ready) {
      await TrackPlayer.play().catch(() => {});
    }
  }
  return false;
}

/** Remote play must work after a failure too: recover instead of replaying a dead URL. */
export async function playOrRecover(): Promise<void> {
  const { state } = await TrackPlayer.getPlaybackState();
  if (state === State.Error && (await recoverFromPlaybackError())) return;
  await TrackPlayer.play();
}

/**
 * Shared by the mini bar and the now playing screen. Reads the live state
 * rather than trusting a rendered `isPlaying` flag, which can be a frame stale
 * on a fast double tap, and resumes through the recovery path.
 */
export async function togglePlayback(): Promise<void> {
  const { state } = await TrackPlayer.getPlaybackState();
  if (state === State.Playing) {
    await TrackPlayer.pause();
  } else {
    await playOrRecover();
  }
}

export interface PlayOptions {
  /** The list this track came from, so next/previous have somewhere to go. */
  queue?: TrackSummary[];
  index?: number;
  onDiagnostic?: (message: string) => void;
}

export async function playTrack(track: TrackSummary, options: PlayOptions = {}): Promise<void> {
  const { onDiagnostic } = options;
  if (options.queue) {
    queue = options.queue;
    queueIndex = options.index ?? options.queue.indexOf(track);
  } else if (queue[queueIndex]?.videoId !== track.videoId) {
    queue = [track];
    queueIndex = 0;
  }
  resolving = true;
  publishQueue();
  currentTrack = track;
  lastKnownPosition = 0;
  lastRecoveryPosition = 0;
  recoveryAttempts = 0;
  try {
    await loadAndPlay(track, onDiagnostic);
  } finally {
    resolving = false;
    publishQueue();
  }
}

async function loadAndPlay(
  track: TrackSummary,
  onDiagnostic: PlayOptions['onDiagnostic']
): Promise<void> {
  const stream = await resolveStream(track.videoId);

  // YouTube's audio-only formats are all fragmented/DASH-style MP4 (moov with
  // no sample table, then sidx/moof/mdat - confirmed by inspecting the bytes).
  //  - Android: ExoPlayer plays fragmented MP4 natively from the on-device URL.
  //  - iOS: AVPlayer won't play it from a raw URL, but plays it natively as
  //    HLS, so we synthesize a byte-range HLS playlist from the stream's sidx
  //    and point AVPlayer at that local .m3u8. Segments are still fetched by
  //    the phone directly from googlevideo - no server, no remux.
  //  - Web: browsers enforce CORS on media range requests and googlevideo
  //    sends no CORS headers, so web goes through the backend proxy.
  let url: string;
  if (Platform.OS === 'ios') {
    url = await createHlsSourceUrl(track.videoId, stream.url);
  } else if (Platform.OS === 'web') {
    url = `${API_BASE_URL}/audio/${track.videoId}`;
  } else {
    url = stream.url;
  }

  // data: playlists are tens of KB of base64 - don't dump that into the UI.
  onDiagnostic?.(
    `playing via: ${url.startsWith('data:') ? `${url.slice(0, 60)}… (${url.length} chars)` : url}`
  );

  // Fire and forget, and only when signed in: this feeds the home page, and
  // nothing about playback should wait on it or fail with it.
  recordPlay(track).catch(() => {});

  await TrackPlayer.reset();
  await TrackPlayer.add({
    url,
    contentType: stream.mimeType,
    videoId: track.videoId,
    title: track.title,
    artist: track.artist,
    album: track.album,
    artwork: artworkUrl(track.thumbnailUrl, FULL_ART_PX),
    duration: track.durationSeconds,
  });
  await TrackPlayer.play();
}

export { Event };

// First press restarts the track and only a second one steps back, which is
// what every music player does and what a remote double-press expects.
const RESTART_THRESHOLD_SECONDS = 3;

export async function skipToNextTrack(): Promise<void> {
  if (queueIndex < 0 || queueIndex >= queue.length - 1) return;
  const next = queueIndex + 1;
  await playTrack(queue[next], { queue, index: next });
}

export async function skipToPreviousTrack(): Promise<void> {
  const { position } = await TrackPlayer.getProgress().catch(() => ({ position: 0 }) as any);
  if (position > RESTART_THRESHOLD_SECONDS || queueIndex <= 0) {
    await TrackPlayer.seekTo(0);
    return;
  }
  const previous = queueIndex - 1;
  await playTrack(queue[previous], { queue, index: previous });
}

/** Plays a specific entry of the current queue, for tapping a row in it. */
export async function playQueueIndex(index: number): Promise<void> {
  if (index < 0 || index >= queue.length || index === queueIndex) return;
  await playTrack(queue[index], { queue, index });
}
