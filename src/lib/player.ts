import { Platform } from 'react-native';
import TrackPlayer, {
  AppKilledPlaybackBehavior,
  Capability,
  Event,
  IOSCategory,
  RepeatMode,
  State,
  TrackType,
} from 'react-native-track-player';
import { API_BASE_URL } from './api';
import { artworkUrl, FULL_ART_PX } from './artwork';
import { noteListened, notePlayed } from './history';
import { noteCurrentTrack, republishNowPlayingIsrc } from './isrc';
import { localArtworkUrl, localTrackUrl, noteLocalPlaybackFailed } from './downloads';
import { createHlsSourceUrl } from './hls-source';
import { localStore } from './local-store';
import { isOffline } from './network';
import { fetchLyrics, getRadioTracks, resolveStream, type TrackSummary } from './music';
import { shuffled } from './shuffle';

let setupPromise: Promise<void> | null = null;

export function setupPlayer(): Promise<void> {
  if (!setupPromise) {
    // Before the awaits below, so the mini bar shows the last session's track
    // immediately rather than after the native player has been configured.
    restorePlayback();
    setupPromise = configurePlayer().catch((err) => {
      // Don't leave a rejected promise cached. Every later caller would be
      // handed the same old failure back without anything having been retried,
      // so one bad launch left the player unconfigured for the whole session.
      setupPromise = null;
      throw err;
    });
  }
  return setupPromise;
}

async function configurePlayer(): Promise<void> {
  try {
    await TrackPlayer.setupPlayer({
      // Explicit rather than relying on the native default: `.playback`
      // is what actually lets audio play through the iOS silent/mute
      // switch and continue in the background - the default `ambient`-
      // like categories would otherwise produce total, error-free silence
      // exactly when the switch is flipped, which is easy to mistake for
      // a broken stream.
      iosCategory: IOSCategory.Playback,
      // Android only: pauses for a call or another app's audio, and carries on
      // after a call. Off by default, which left the music playing over both.
      // iOS interrupts the audio session itself.
      autoHandleInterruptions: Platform.OS === 'android',
    });
  } catch (err) {
    // The native player outlives the JS bundle: Android keeps the playback
    // service running after the app is killed, and reattaching a dev client
    // reuses a process that is still initialised. setupPlayer() then rejects
    // with player_already_initialized, which is not a failure - the player is
    // there and perfectly usable. Treating it as one aborted this function
    // before updateOptions below, and that call is the only thing that
    // registers the remote capabilities, so the lock screen and the Dynamic
    // Island came back showing the track with dead buttons.
    if (!isAlreadyInitialized(err)) throw err;
  }
  await TrackPlayer.updateOptions({
    android: {
      // Swiping the app away from recents ends the music with it.
      appKilledPlaybackBehavior: AppKilledPlaybackBehavior.StopPlaybackAndRemoveNotification,
    },
    capabilities: [
      Capability.Play,
      Capability.Pause,
      Capability.SkipToNext,
      Capability.SkipToPrevious,
      // Enables MPRemoteCommandCenter's changePlaybackPosition command,
      // which is what makes the lock screen's and Dynamic Island's
      // scrubber draggable rather than a read-only progress line. The
      // drag arrives as Event.RemoteSeek, handled in service.js.
      Capability.SeekTo,
    ],
    compactCapabilities: [Capability.Play, Capability.Pause],
    // Drives lastKnownPosition below, so a failed stream can be resumed
    // from where it died rather than from the start.
    progressUpdateEventInterval: 1,
  });
  // After setup, not with the rest of the restore: the native player has
  // to exist before it will accept a repeat mode.
  applyNativeRepeat();
}

function isAlreadyInitialized(err: unknown): boolean {
  const { code, message } = (err ?? {}) as { code?: string; message?: string };
  return code === 'player_already_initialized' || !!message?.includes('already been initialized');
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
  /** What happens when the queue or the track runs out. */
  repeat: RepeatSetting;
  /** Whether next and previous follow a shuffled order rather than the list. */
  shuffle: boolean;
  /**
   * When playback will stop by itself, as a timestamp, or null for never.
   * A time rather than a countdown so the UI can tick without this module
   * publishing once a second.
   */
  sleepAt: number | null;
  /** Stop at the end of the song instead of at a time. */
  sleepAfterTrack: boolean;
  /** Whether the queue refills itself from a station when it runs out. */
  autoplay: boolean;
  /**
   * Where a restored session is waiting to pick up, in seconds, or 0 when
   * there is nothing pending. Nothing is loaded into the native player until
   * the first play, so this is the only thing the UI can draw a scrubber from
   * on a cold start - the player itself reports a flat 0 of 0.
   */
  pendingPositionSec: number;
}

/**
 * 'queue' loops back to the first track once the last one ends; 'one' plays
 * the same track over. Ours rather than the player's own RepeatMode, which
 * cannot express 'queue' here - the native queue deliberately holds a single
 * track, so looping the whole thing is something only this module can do.
 */
export type RepeatSetting = 'off' | 'queue' | 'one';
const REPEAT_KEY = 'playback.repeat';
let repeatSetting: RepeatSetting = 'off';

/**
 * Shuffle is an order laid over the queue rather than a reordering of it.
 *
 * The list someone can see stays as they built it - dragging a song in the
 * queue while shuffle is on would otherwise move something they are not
 * looking at - and this holds the indices into it, in the order they will be
 * played. Rebuilt whenever the queue itself changes.
 */
const SHUFFLE_KEY = 'playback.shuffle';
const RADIO_KEY = 'playback.radio';
/**
 * How many of the station's songs to take at a time.
 *
 * Enough that the queue does not have to be topped up every few minutes, few
 * enough that the list someone opens still looks like a queue rather than an
 * endless scroll they did not ask for.
 */
const RADIO_BATCH = 20;

/**
 * Whether the queue keeps going once it runs out.
 *
 * On by default. A player that falls silent at the end of a playlist is a
 * player you have to come back to, and the whole point of leaving music on is
 * not having to.
 */
let radioOn = true;
/** The one fetch in flight, so the end of a queue cannot ask twice at once. */
let extending: Promise<boolean> | null = null;
/**
 * Set once a station has nothing more to offer for this queue, so the end is
 * not asked about again and again for a song the service has run dry on.
 */
let radioExhausted = false;
let shuffleOn = false;
let playOrder: number[] = [];

/** The shuffled order, starting from whatever is playing now. */
function rebuildPlayOrder(): void {
  if (!shuffleOn || !queue.length) {
    playOrder = [];
    return;
  }
  const rest = queue.map((_track, index) => index).filter((index) => index !== queueIndex);
  playOrder = queueIndex >= 0 ? [queueIndex, ...shuffled(rest)] : shuffled(rest);
}

/** Where the playing track sits in the shuffled order, or -1. */
/**
 * Adds newly appended songs to the shuffled order.
 *
 * Appended rather than reshuffled: rebuilding the order would put songs
 * already played back in the running, and a station's songs arriving is not a
 * reason to hear the start of the playlist again.
 */
function extendPlayOrder(from: number): void {
  if (!shuffleOn) return;
  const added = [];
  for (let index = from; index < queue.length; index += 1) added.push(index);
  playOrder = [...playOrder, ...shuffled(added)];
}

function orderPosition(): number {
  return playOrder.indexOf(queueIndex);
}

let resolving = false;

let queueSnapshot: QueueSnapshot = {
  tracks: [],
  index: -1,
  hasPrevious: false,
  hasNext: false,
  resolving: false,
  repeat: 'off',
  shuffle: false,
  sleepAt: null,
  sleepAfterTrack: false,
  autoplay: true,
  pendingPositionSec: 0,
};

function publishQueue(): void {
  const pendingPositionSec = pendingResume?.positionSec ?? 0;
  if (
    queue === queueSnapshot.tracks &&
    queueIndex === queueSnapshot.index &&
    resolving === queueSnapshot.resolving &&
    repeatSetting === queueSnapshot.repeat &&
    shuffleOn === queueSnapshot.shuffle &&
    sleepAt === queueSnapshot.sleepAt &&
    sleepAfterTrack === queueSnapshot.sleepAfterTrack &&
    radioOn === queueSnapshot.autoplay &&
    pendingPositionSec === queueSnapshot.pendingPositionSec
  ) {
    return;
  }
  // Identity only changes when the contents do, so useSyncExternalStore is stable.
  queueSnapshot = {
    tracks: queue,
    index: queueIndex,
    hasPrevious: queueIndex > 0,
    // With a loop on there is always somewhere further to go. Shuffled, the
    // end of the list is not the end of the order.
    hasNext:
      queueIndex >= 0 &&
      (repeatSetting !== 'off' ||
        (shuffleOn ? orderPosition() < playOrder.length - 1 : queueIndex < queue.length - 1)),
    resolving,
    repeat: repeatSetting,
    shuffle: shuffleOn,
    sleepAt,
    sleepAfterTrack,
    autoplay: radioOn,
    pendingPositionSec,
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
/**
 * What was playing when the app was last closed, kept on the device so it comes
 * back rather than the player starting empty every launch.
 *
 * The queue and the position are separate keys because they change on wildly
 * different schedules: the queue only when a track is picked, the position
 * every few seconds throughout.
 */
const RESUME_QUEUE_KEY = 'playback.queue';
const RESUME_POSITION_KEY = 'playback.position';
const RESUME_VERSION = 1;
/**
 * A cap on what is written back. An imported playlist can run to thousands of
 * tracks, and re-serialising all of them on every skip is not worth it - a
 * window either side of where we are covers anywhere the user can get to.
 */
const MAX_SAVED_TRACKS = 400;
/** How far playback has to move before the position is written again. */
const POSITION_SAVE_STEP_SEC = 5;

/**
 * The track a restored queue is waiting to pick up, and where in it. Held
 * rather than played: coming back to the app should show what you were
 * listening to, not start making noise on its own.
 */
let pendingResume: { track: TrackSummary; positionSec: number } | null = null;
let restored = false;
let lastSavedPosition = 0;

/** The slice of the queue worth keeping, with the index moved to match. */
function savedWindow(): { tracks: TrackSummary[]; index: number } {
  if (queue.length <= MAX_SAVED_TRACKS) return { tracks: queue, index: queueIndex };
  const half = Math.floor(MAX_SAVED_TRACKS / 2);
  const start = Math.max(0, Math.min(queueIndex - half, queue.length - MAX_SAVED_TRACKS));
  return { tracks: queue.slice(start, start + MAX_SAVED_TRACKS), index: queueIndex - start };
}

function saveQueue(): void {
  try {
    if (queueIndex < 0 || !queue.length) {
      localStore.remove(RESUME_QUEUE_KEY);
      localStore.remove(RESUME_POSITION_KEY);
      return;
    }
    const { tracks, index } = savedWindow();
    localStore.set(RESUME_QUEUE_KEY, JSON.stringify({ version: RESUME_VERSION, tracks, index }));
  } catch {
    // Losing the resume point is not a reason to fail playback.
  }
}

function savePosition(positionSec: number): void {
  lastSavedPosition = positionSec;
  try {
    localStore.set(RESUME_POSITION_KEY, String(Math.floor(positionSec)));
  } catch {
    // As above.
  }
}

/**
 * Brings back the queue from the last session, without touching the player.
 * Synchronous so the mini bar is on screen before the native player is even
 * set up, and a no-op once something is already queued.
 */
export function restorePlayback(): void {
  if (restored || queue.length) return;
  restored = true;
  radioOn = localStore.get(RADIO_KEY) !== '0';
  const savedRepeat = localStore.get(REPEAT_KEY);
  if (savedRepeat === 'queue' || savedRepeat === 'one') repeatSetting = savedRepeat;
  shuffleOn = localStore.get(SHUFFLE_KEY) === 'on';
  try {
    const raw = localStore.get(RESUME_QUEUE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (saved?.version !== RESUME_VERSION || !Array.isArray(saved.tracks)) return;
    const index = Number(saved.index);
    const track = saved.tracks[index];
    if (!track?.videoId) return;

    const savedPosition = Number(localStore.get(RESUME_POSITION_KEY));
    const positionSec = Number.isFinite(savedPosition) && savedPosition > 0 ? savedPosition : 0;

    queue = saved.tracks;
    queueIndex = index;
    currentTrack = track;
    lastKnownPosition = positionSec;
    lastSavedPosition = positionSec;
    pendingResume = { track, positionSec };
    rebuildPlayOrder();
    publishQueue();
  } catch {
    // A record we cannot read is worse than none at all.
    localStore.remove(RESUME_QUEUE_KEY);
    localStore.remove(RESUME_POSITION_KEY);
  }
}

/** Picks up a restored queue on the first play. True if it took the play. */
async function resumePending(): Promise<boolean> {
  const resume = pendingResume;
  if (!resume) return false;
  pendingResume = null;
  await playTrack(resume.track, {
    queue,
    index: queueIndex,
    startAtSec: resume.positionSec,
  });
  return true;
}

let lastKnownPosition = 0;
let recoveryAttempts = 0;
let lastRecoveryPosition = 0;
let recovering: Promise<boolean> | null = null;
const MAX_RECOVERY_ATTEMPTS = 3;

/**
 * How far past its real length a track has to be reported before the player's
 * own reading of it is treated as wrong rather than as a long song.
 */
const DURATION_DISBELIEF_RATIO = 1.5;
/** A moment past the last of the audio, so nothing is clipped off the end. */
const END_GRACE_SEC = 1;

/**
 * The length to believe about a track.
 *
 * AVFoundation reads a downloaded song as exactly twice its length - measured
 * on three tracks, and on the same bytes that report correctly when streamed.
 * The audio is plain AAC-LC at 44.1kHz and the playback clock runs at the
 * right speed, so it is the container being parsed wrong rather than anything
 * about the sound: a fragmented MP4 carries its total duration in the header
 * and again across its fragments, and one of them is being counted twice.
 *
 * The song is the authority when the two disagree by more than a song ever
 * could. Anything closer is the player's, which knows the file and is right
 * about the odd track whose listed length is a few seconds out.
 */
export function trustedDuration(reportedSec: number, knownSec?: number): number {
  if (!knownSec || knownSec <= 0) return reportedSec;
  if (reportedSec <= 0) return knownSec;
  return reportedSec > knownSec * DURATION_DISBELIEF_RATIO ? knownSec : reportedSec;
}

/** Set once per track, so the end is not called twice on the way out. */
let endedEarly = false;

export function notePlaybackProgress(positionSec: number, reportedDurationSec = 0): void {
  // How much of the song was actually heard since the last report. A jump
  // means a seek rather than time passing, and a negative one means the song
  // restarted, so only a plausible step counts as listening.
  const step = positionSec - lastKnownPosition;
  if (currentTrack && step > 0 && step < 5) noteListened(currentTrack.videoId, step);
  if (positionSec > 0) lastKnownPosition = positionSec;

  // A track the player thinks is twice as long plays its audio and then sits
  // in silence for the rest of the phantom half before moving on. Ending it
  // where the audio ends is the whole of the fix that is visible: the clock
  // itself is right, so the real last second arrives exactly when it should.
  const known = currentTrack?.durationSeconds;
  if (
    !endedEarly &&
    known &&
    reportedDurationSec > known * DURATION_DISBELIEF_RATIO &&
    positionSec >= known + END_GRACE_SEC
  ) {
    endedEarly = true;
    console.log(`Ending ${currentTrack?.title} at its real length of ${known}s`);
    advanceToNextTrack().catch((err) => console.warn('Could not advance at the real end', err));
  }
  // What happens as a song nears its end: the next one is got ready, and the
  // fade into it starts. Measured against the length the app believes, so a
  // downloaded song is not treated as having minutes still to run.
  const length = trustedDuration(reportedDurationSec, known);
  if (length > 0) {
    const remaining = length - positionSec;
    if (remaining <= PREPARE_LEAD_SEC) prepareNextTrack();
    maybeStartFadeOut(remaining);
  }
  // Every few seconds rather than every tick: the service reports once a
  // second, and the resume point does not need that resolution.
  if (Math.abs(positionSec - lastSavedPosition) >= POSITION_SAVE_STEP_SEC) {
    savePosition(positionSec);
  }
  // A long track can legitimately outlive several stream URLs, so the attempt
  // budget is meant to stop a *failure loop*, not to cap a track's lifetime.
  // Once a recovery has produced real, sustained playback, give it back.
  if (recoveryAttempts > 0 && positionSec - lastRecoveryPosition > 30) {
    recoveryAttempts = 0;
  }
}

/**
 * Writes the resume point straight away, for the moments progress events do
 * not cover. They only tick while the player is playing, so a scrub made on
 * the lock screen while paused - or the last few seconds before a pause - was
 * lost if the app was killed before playback started again.
 */
export function notePlaybackPosition(positionSec: number): void {
  if (!Number.isFinite(positionSec) || positionSec < 0) return;
  lastKnownPosition = positionSec;
  savePosition(positionSec);
  // Scrubbing a restored session before pressing play has to move where that
  // play will start from, or the drag would be undone the moment it took.
  if (pendingResume) {
    pendingResume = { ...pendingResume, positionSec };
    publishQueue();
  }
}

/** Moves playback, and remembers where to, for every seek in the app. */
export async function seekTo(positionSec: number): Promise<void> {
  notePlaybackPosition(positionSec);
  await TrackPlayer.seekTo(positionSec);
}

/**
 * Whether what is loaded right now came off the disk.
 *
 * Kept so that a playback error can be read as being about the file rather
 * than about the network, which are fixed in opposite ways: one by streaming
 * the song instead, the other by resolving a fresh URL.
 */
let playingLocal = false;

/** What a play without a connection is refused with, for the screen to show. */
const OFFLINE_MESSAGE = "You're offline. Only downloaded songs can play.";

type Playable = {
  url: string;
  mimeType: string;
  local: boolean;
  /** Set for HLS on Android, which picks its source by this and not by mime type. */
  type?: TrackType;
};

/**
 * How long before the end the next song's stream is looked up.
 *
 * Resolving a stream is a round trip to YouTube, and on iOS a second one for
 * the segment index the playlist is built from - together most of the wait
 * between one song ending and the next being heard. Done ahead, that wait
 * happens while the last song is still playing.
 */
const PREPARE_LEAD_SEC = 25;
/**
 * How old a prepared stream may be and still be used. The URLs last for hours,
 * but a song paused near its end and picked up much later is better off asking
 * again than trusting one that has sat that long.
 */
const PREPARED_TTL_MS = 10 * 60_000;

let prepared: { videoId: string; at: number; result: Promise<Playable | null> } | null = null;

/**
 * The song that will play when this one ends by itself, if that can be known
 * now. Not a repeated song, which is already loaded, and not whatever a
 * station might add, which has not been fetched yet.
 */
function peekNextTrack(): TrackSummary | null {
  if (queueIndex < 0 || !queue.length || repeatSetting === 'one') return null;
  if (shuffleOn) {
    const next = playOrder[orderPosition() + 1];
    return next != null ? (queue[next] ?? null) : null;
  }
  if (queueIndex + 1 < queue.length) return queue[queueIndex + 1];
  return repeatSetting === 'queue' ? (queue[0] ?? null) : null;
}

/** Looks up the next song's stream in the background, once per song. */
function prepareNextTrack(): void {
  const next = peekNextTrack();
  if (!next || isOffline() || localTrackUrl(next.videoId)) return;
  if (prepared?.videoId === next.videoId && Date.now() - prepared.at < PREPARED_TTL_MS) return;
  console.log(`Preparing ${next.title} ahead of time`);
  prepared = {
    videoId: next.videoId,
    at: Date.now(),
    // A failure here costs nothing: the song resolves the ordinary way when it
    // starts, exactly as it would have without this.
    result: resolveRemote(next).catch((err) => {
      console.warn('Could not prepare the next song', err);
      return null;
    }),
  };
}

/**
 * The prepared stream for a song, handed over once. Still in flight is fine -
 * waiting for a lookup that is already halfway there beats starting another.
 */
async function takePrepared(videoId: string): Promise<Playable | null> {
  const entry = prepared;
  if (!entry || entry.videoId !== videoId) return null;
  prepared = null;
  if (Date.now() - entry.at > PREPARED_TTL_MS) return null;
  return entry.result;
}

/**
 * Crossfade: the end of a song fading out and the next fading in.
 *
 * The native queue holds one song, so two can never actually sound together;
 * this is the volume of the one player brought down over the last seconds and
 * back up over the first seconds of the song that follows. Only a song ending
 * on its own fades - a tap is a choice to hear something now.
 */
const CROSSFADE_KEY = 'playback.crossfade';
export const CROSSFADE_CHOICES: readonly number[] = [0, 3, 6, 9, 12];
/** How often the volume is moved during a fade. */
const FADE_STEP_MS = 150;

let crossfadeSec: number | null = null;
let fadeTimer: ReturnType<typeof setInterval> | null = null;
/** True from the moment a song starts fading out until the next one starts. */
let fadingOut = false;

function crossfadeSeconds(): number {
  if (crossfadeSec == null) {
    const saved = Number(localStore.get(CROSSFADE_KEY));
    crossfadeSec = CROSSFADE_CHOICES.includes(saved) ? saved : 0;
  }
  return crossfadeSec;
}

export function getCrossfadeSeconds(): number {
  return crossfadeSeconds();
}

export function setCrossfadeSeconds(seconds: number): void {
  crossfadeSec = CROSSFADE_CHOICES.includes(seconds) ? seconds : 0;
  localStore.set(CROSSFADE_KEY, String(crossfadeSec));
  // Turned off halfway through a fade, the song comes straight back up.
  if (!crossfadeSec && (fadeTimer || fadingOut)) cancelFade();
}

function clearFadeTimer(): void {
  if (fadeTimer) clearInterval(fadeTimer);
  fadeTimer = null;
}

/** Stops any fade and puts the volume back, for everything that interrupts one. */
function cancelFade(): void {
  clearFadeTimer();
  fadingOut = false;
  TrackPlayer.setVolume(1).catch(() => {});
}

function maybeStartFadeOut(remainingSec: number): void {
  const seconds = crossfadeSeconds();
  if (!seconds || fadingOut || remainingSec <= 0 || remainingSec > seconds) return;
  // Nothing to fade into: the same song again, a stop at the end of this one,
  // or the end of the queue.
  if (repeatSetting === 'one' || sleepAfterTrack || !peekNextTrack()) return;
  fadingOut = true;
  clearFadeTimer();
  // Driven by where the song is rather than by the clock, so a pause holds the
  // fade where it is and a seek back out of the last seconds undoes it.
  fadeTimer = setInterval(() => {
    TrackPlayer.getProgress()
      .then(({ position, duration }) => {
        const left = trustedDuration(duration, currentTrack?.durationSeconds) - position;
        if (left > seconds + 1) {
          cancelFade();
          return;
        }
        TrackPlayer.setVolume(Math.max(0, Math.min(1, left / seconds))).catch(() => {});
      })
      .catch(() => {});
  }, FADE_STEP_MS);
}

/** Brings the song that just started up from silence. */
function fadeInCurrentTrack(): void {
  const seconds = crossfadeSeconds();
  clearFadeTimer();
  const started = Date.now();
  fadeTimer = setInterval(() => {
    const share = Math.min(1, (Date.now() - started) / (seconds * 1000));
    TrackPlayer.setVolume(share).catch(() => {});
    if (share >= 1) clearFadeTimer();
  }, FADE_STEP_MS);
}

/**
 * Where to play a song from.
 *
 * A saved copy wins outright. It needs no stream resolution, no token, no
 * synthesized playlist and no network at all, and on iOS it sidesteps the
 * whole reason the HLS trick exists: AVFoundation will read a fragmented MP4
 * from a local file, given the extension to know it by, where it refuses the
 * same bytes from a bare remote URL.
 */
async function resolvePlayableUrl(track: TrackSummary, preferHls = false): Promise<Playable> {
  const saved = localTrackUrl(track.videoId);
  if (saved) return { url: saved, mimeType: 'audio/mp4', local: true };
  if (isOffline()) throw new Error(OFFLINE_MESSAGE);

  // A stream looked up ahead of time is a file URL on Android, which is the
  // thing being avoided when HLS is asked for.
  const ready = preferHls ? null : await takePrepared(track.videoId);
  if (ready) return ready;
  return resolveRemote(track, preferHls);
}

/**
 * A song's stream off the network, in the form this platform's player takes.
 * `preferHls` is for Android, retrying a song whose file URL was refused; iOS
 * always asks for HLS.
 */
async function resolveRemote(track: TrackSummary, preferHls = false): Promise<Playable> {
  const androidHls = preferHls && Platform.OS === 'android';
  const stream = await resolveStream(track.videoId, { hls: Platform.OS === 'ios' || androidHls });

  if (androidHls && stream.hlsAudioUrl) {
    return {
      url: stream.hlsAudioUrl,
      mimeType: 'application/vnd.apple.mpegurl',
      local: false,
      type: TrackType.HLS,
    };
  }

  // iOS prefers YouTube's own HLS audio playlist when there is one: the file
  // URL is cut off about a megabyte in on some phones (see resolveStream).
  if (Platform.OS === 'ios' && stream.hlsAudioUrl) {
    return { url: stream.hlsAudioUrl, mimeType: 'application/vnd.apple.mpegurl', local: false };
  }

  // YouTube's audio-only formats are all fragmented/DASH-style MP4 (moov with
  // no sample table, then sidx/moof/mdat - confirmed by inspecting the bytes).
  //  - Android: ExoPlayer plays fragmented MP4 natively from the on-device URL.
  //  - iOS: AVPlayer won't play it from a raw URL, but plays it natively as
  //    HLS, so we synthesize a byte-range HLS playlist from the stream's sidx
  //    and point AVPlayer at that. Segments are still fetched by the phone
  //    directly from googlevideo - no server, no remux.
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
  return { url, mimeType: stream.mimeType, local: false };
}

/** The cover, off the disk when the song is, so the lock screen works offline. */
function playerArtwork(track: TrackSummary): string | undefined {
  return localArtworkUrl(track.videoId) ?? artworkUrl(track.thumbnailUrl, FULL_ART_PX);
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
      // A song that just failed while playing from disk is not asked to play
      // from disk again; the next resolve will reach for the network instead.
      if (playingLocal) noteLocalPlaybackFailed(track.videoId);
      // Android's first try is the file URL, so the first retry takes YouTube's
      // HLS audio instead: asking for the same kind of URL again is refused
      // again. Later retries alternate between the two.
      const { url, mimeType, local, type } = await resolvePlayableUrl(
        track,
        recoveryAttempts % 2 === 1
      );
      playingLocal = local;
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
        ...(type ? { type } : null),
        contentType: mimeType,
        // Extra fields survive on the Track and come back from
        // useActiveTrack(); the now playing screen needs this to fetch lyrics.
        videoId: track.videoId,
        title: track.title,
        artist: track.artist,
        album: track.album,
        artwork: playerArtwork(track),
        duration: track.durationSeconds,
      });
      if (resumeAt > 1) await TrackPlayer.seekTo(resumeAt);
      await TrackPlayer.play();
      // This load clears the Now Playing item too.
      republishNowPlayingIsrc();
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
  // Covers the lock screen and the remote as well as the in-app buttons: after
  // a cold start there is nothing loaded to play, only a queue to pick back up.
  if (await resumePending()) return;
  const { state } = await TrackPlayer.getPlaybackState();
  if (state === State.Error && (await recoverFromPlaybackError())) return;
  // A fade that was stopped short - by a sleep timer, say - must not leave the
  // next press of play silent. One still running carries on from where it is.
  if (!fadeTimer) await TrackPlayer.setVolume(1).catch(() => {});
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
  /** Where to start, for picking a track back up where it was left. */
  startAtSec?: number;
  onDiagnostic?: (message: string) => void;
}

export async function playTrack(track: TrackSummary, options: PlayOptions = {}): Promise<void> {
  // Playing is reachable from screens that never mount the tabs which kick off
  // setup - a cold start straight into a playlist, or a remote command - and
  // the native player has to exist before it will take a track.
  await setupPlayer();
  const { onDiagnostic } = options;
  // Refused before anything moves, so the queue and the bar still show the
  // song that was playing rather than one that never could.
  if (isOffline() && !localTrackUrl(track.videoId)) throw new Error(OFFLINE_MESSAGE);
  if (options.queue) {
    queue = options.queue;
    queueIndex = options.index ?? options.queue.indexOf(track);
  } else if (queue[queueIndex]?.videoId !== track.videoId) {
    queue = [track];
    queueIndex = 0;
  }
  // Anything reaching here is a deliberate choice of track, which supersedes
  // whatever the last session left waiting.
  pendingResume = null;
  const startAtSec = options.startAtSec ?? 0;
  resolving = true;
  publishQueue();
  currentTrack = track;
  lastKnownPosition = startAtSec;
  lastRecoveryPosition = startAtSec;
  recoveryAttempts = 0;
  // The queue or the position in it has moved, so the shuffled order that was
  // laid over the old one no longer describes anything.
  if (options.queue) {
    rebuildPlayOrder();
    // A queue chosen by hand is a fresh start for the station too.
    radioExhausted = false;
  }
  saveQueue();
  savePosition(startAtSec);
  // Neither is awaited and neither can fail: a record of what was played, and
  // the code the recording is known by elsewhere, are both worth less than a
  // moment of the wait before a song starts.
  notePlayed(track);
  noteCurrentTrack(track);
  // A song arriving while the last one was fading out fades in to match. Any
  // other start is at full volume, whatever a fade had left it at.
  const fadeIn = fadingOut && crossfadeSeconds() > 0;
  clearFadeTimer();
  fadingOut = false;
  if (!fadeIn) TrackPlayer.setVolume(1).catch(() => {});
  try {
    await loadAndPlay(track, onDiagnostic, startAtSec, fadeIn);
    if (fadeIn) fadeInCurrentTrack();
    // After the load, never before it: loading resets the player and the reset
    // clears the Now Playing item, which would take the code with it.
    republishNowPlayingIsrc();
    // Once the song is under way, so it never competes with the audio, and
    // before anyone opens the player to look for them.
    warmLyrics(track);
  } finally {
    resolving = false;
    publishQueue();
  }
}

/** Starts looking up a song's lyrics, so the panel and karaoke open with them. */
function warmLyrics(track: TrackSummary): void {
  if (isOffline()) return;
  fetchLyrics({
    videoId: track.videoId,
    title: track.title,
    artist: track.artist,
    album: track.album,
    durationSeconds: track.durationSeconds,
  }).catch(() => {});
}

async function loadAndPlay(
  track: TrackSummary,
  onDiagnostic: PlayOptions['onDiagnostic'],
  startAtSec = 0,
  fadeIn = false
): Promise<void> {
  const { url, mimeType, local } = await resolvePlayableUrl(track);
  playingLocal = local;
  endedEarly = false;

  // data: playlists are tens of KB of base64 - don't dump that into the UI.
  onDiagnostic?.(
    `playing via: ${url.startsWith('data:') ? `${url.slice(0, 60)}… (${url.length} chars)` : url}`
  );

  await TrackPlayer.reset();
  await TrackPlayer.add({
    url,
    contentType: mimeType,
    videoId: track.videoId,
    title: track.title,
    artist: track.artist,
    album: track.album,
    artwork: playerArtwork(track),
    duration: track.durationSeconds,
  });
  // Seeking before play, while the item is still paused, for the same reason
  // the recovery path does: seeking a freshly loaded item that is already
  // playing reads to SwiftAudioEx as an external pause and stops it.
  if (startAtSec > 1) await TrackPlayer.seekTo(startAtSec);
  // Silent before the first sample, so the fade in starts from nothing rather
  // than from a blip of whatever the volume was left at.
  if (fadeIn) await TrackPlayer.setVolume(0).catch(() => {});
  await TrackPlayer.play();
}

export { Event };

// First press restarts the track and only a second one steps back, which is
// what every music player does and what a remote double-press expects.
const RESTART_THRESHOLD_SECONDS = 3;

/** Off unless a single track is on loop, which the player can do by itself. */
function applyNativeRepeat(): void {
  TrackPlayer.setRepeatMode(
    repeatSetting === 'one' ? RepeatMode.Track : RepeatMode.Off
  ).catch(() => {});
}

export function setRepeat(mode: RepeatSetting): void {
  repeatSetting = mode;
  try {
    localStore.set(REPEAT_KEY, mode);
  } catch {
    // Forgetting the setting is not a reason to refuse to change it.
  }
  applyNativeRepeat();
  publishQueue();
}

/**
 * Turns shuffle on or off.
 *
 * Turning it on reshuffles from whatever is playing, so the song in the ear
 * stays there and everything after it is new. Turning it off drops back to the
 * queue's own order, carrying on from the same song.
 */
export function setShuffle(on: boolean): void {
  shuffleOn = on;
  try {
    localStore.set(SHUFFLE_KEY, on ? 'on' : 'off');
  } catch {
    // Forgetting the setting is not a reason to refuse to change it.
  }
  rebuildPlayOrder();
  publishQueue();
}

export function toggleShuffle(): void {
  setShuffle(!shuffleOn);
}

/**
 * A sleep timer, as a moment to stop at rather than a countdown to run down.
 *
 * Deliberately not persisted: a timer is about this evening, and an app opened
 * the next morning that stops playing after twenty minutes for reasons nobody
 * remembers setting is a bug as far as anyone using it is concerned.
 */
let sleepAt: number | null = null;
let sleepAfterTrack = false;
let sleepHandle: ReturnType<typeof setTimeout> | null = null;

function clearSleepHandle(): void {
  if (sleepHandle) clearTimeout(sleepHandle);
  sleepHandle = null;
}

/** Minutes from now, or null to cancel. */
export function setSleepTimer(minutes: number | null): void {
  clearSleepHandle();
  sleepAfterTrack = false;
  if (minutes == null) {
    sleepAt = null;
    publishQueue();
    return;
  }
  sleepAt = Date.now() + minutes * 60_000;
  sleepHandle = setTimeout(() => {
    sleepHandle = null;
    sleepAt = null;
    publishQueue();
    TrackPlayer.pause().catch(() => {});
  }, minutes * 60_000);
  publishQueue();
}

/**
 * Stop once this song finishes, which is what someone half asleep usually
 * means - a timer that cuts off mid-song is the thing that wakes them up.
 */
export function setSleepAfterTrack(on: boolean): void {
  clearSleepHandle();
  sleepAt = null;
  sleepAfterTrack = on;
  publishQueue();
}

export function clearSleepTimer(): void {
  clearSleepHandle();
  sleepAt = null;
  sleepAfterTrack = false;
  publishQueue();
}

/** Off, then the whole queue, then the one track, the way a player's does. */
export function cycleRepeat(): void {
  setRepeat(repeatSetting === 'off' ? 'queue' : repeatSetting === 'queue' ? 'one' : 'off');
}

/**
 * Asked for the next track. A press of the button, so a track on loop is
 * skipped past rather than started again - the loop is for when a track ends
 * on its own, and someone pressing next wants to move.
 */
/**
 * Fills the queue with the station YouTube Music would play on from here.
 *
 * Asked at the end rather than topped up in advance, because a queue someone
 * is looking at should be the songs they chose until the moment it actually
 * runs out. Songs already in the queue are dropped from the answer: a station
 * seeded from a song tends to open with that song's neighbours, which on a
 * playlist of one artist is most of the playlist.
 */
async function extendWithRadio(): Promise<boolean> {
  if (!radioOn || radioExhausted) return false;
  if (extending) return extending;
  const seed = queue[queueIndex];
  if (!seed) return false;

  extending = (async () => {
    const from = queue.length;
    try {
      const known = new Set(queue.map((track) => track.videoId));
      const more = (await getRadioTracks(seed.videoId))
        .filter((track) => !known.has(track.videoId))
        .slice(0, RADIO_BATCH);
      if (!more.length) {
        radioExhausted = true;
        console.log('The station had nothing new to add');
        return false;
      }
      queue = [...queue, ...more];
      extendPlayOrder(from);
      saveQueue();
      publishQueue();
      console.log(`Station added ${more.length} song(s) after ${seed.title}`);
      return true;
    } catch (err) {
      // Not fatal and not remembered: the next song's end asks again, and by
      // then the connection may be back.
      console.warn('Could not reach for a station', err);
      return false;
    } finally {
      extending = null;
    }
  })();
  return extending;
}

/** Whether the queue keeps itself going, for the menu that toggles it. */
export function setAutoplayRadio(on: boolean): void {
  radioOn = on;
  radioExhausted = false;
  localStore.set(RADIO_KEY, on ? '1' : '0');
  publishQueue();
}

export function toggleAutoplayRadio(): void {
  setAutoplayRadio(!radioOn);
}

/**
 * The closest song in one direction that is on the phone, for moving through
 * the queue without a connection. Follows the shuffled order when there is
 * one, and wraps round only when a loop is on.
 */
function nearestDownloaded(direction: 1 | -1): number | null {
  const order = shuffleOn && playOrder.length ? playOrder : queue.map((_track, index) => index);
  const at = order.indexOf(queueIndex);
  if (at < 0) return null;
  const loops = repeatSetting !== 'off';
  for (let step = 1; step < order.length; step += 1) {
    let position = at + direction * step;
    if (position < 0 || position >= order.length) {
      if (!loops) return null;
      position = (position + order.length) % order.length;
    }
    const index = order[position];
    if (queue[index] && localTrackUrl(queue[index].videoId)) return index;
  }
  return null;
}

export async function skipToNextTrack(): Promise<void> {
  if (queueIndex < 0 || !queue.length) return;
  // Offline, the songs that cannot play are stepped over rather than stopped
  // at, and a station cannot be asked for more.
  if (isOffline()) {
    const next = nearestDownloaded(1);
    if (next != null) await playTrack(queue[next], { queue, index: next });
    return;
  }
  if (shuffleOn) {
    const next = playOrder[orderPosition() + 1];
    if (next != null) {
      await playTrack(queue[next], { queue, index: next });
      return;
    }
    // The end of the shuffled order. Before looping, see whether the station
    // has more - songs added there join the order rather than restarting it.
    if (repeatSetting === 'off') {
      if (await extendWithRadio()) {
        const added = playOrder[orderPosition() + 1];
        if (added != null) await playTrack(queue[added], { queue, index: added });
      }
      return;
    }
    const first = shuffled(queue.map((_track, index) => index))[0] ?? 0;
    await playTrack(queue[first], { queue, index: first });
    return;
  }
  const next = queueIndex + 1;
  if (next < queue.length) {
    await playTrack(queue[next], { queue, index: next });
    return;
  }
  // Off the end. The station is asked before the loop, so a playlist left
  // running opens out into more music rather than starting over.
  if (repeatSetting === 'off') {
    if (await extendWithRadio() && next < queue.length) {
      await playTrack(queue[next], { queue, index: next });
    }
    return;
  }
  await playTrack(queue[0], { queue, index: 0 });
}

/**
 * A track finished by itself. Normally the player loops a single track without
 * ever reporting an end, so the check here is what covers it if that setting
 * did not take.
 */
export async function advanceToNextTrack(): Promise<void> {
  // Checked before the repeat setting, which would otherwise start the same
  // song again and never let the timer fire.
  if (sleepAfterTrack) {
    sleepAfterTrack = false;
    publishQueue();
    await TrackPlayer.pause().catch(() => {});
    return;
  }
  if (repeatSetting === 'one' && queue[queueIndex]) {
    await playTrack(queue[queueIndex], { queue, index: queueIndex });
    return;
  }
  await skipToNextTrack();
}

export async function skipToPreviousTrack(): Promise<void> {
  const { position } = await TrackPlayer.getProgress().catch(() => ({ position: 0 }) as any);
  if (isOffline() && position <= RESTART_THRESHOLD_SECONDS) {
    const back = nearestDownloaded(-1);
    if (back != null) {
      await playTrack(queue[back], { queue, index: back });
      return;
    }
    await seekTo(0);
    return;
  }
  // Shuffled, "back" means back through what was actually played, which is not
  // the row above in the list.
  const previous = shuffleOn ? playOrder[orderPosition() - 1] : queueIndex - 1;
  if (position > RESTART_THRESHOLD_SECONDS || previous == null || previous < 0) {
    await seekTo(0);
    return;
  }
  await playTrack(queue[previous], { queue, index: previous });
}

/** Plays a specific entry of the current queue, for tapping a row in it. */
/**
 * Puts a song at the end of the queue.
 *
 * With nothing playing there is no queue to add to, so it starts instead -
 * which is what "add to queue" means when the queue is empty.
 */
export async function addToQueue(track: TrackSummary): Promise<void> {
  if (queueIndex < 0 || !queue.length) {
    await playTrack(track, { queue: [track], index: 0 });
    return;
  }
  queue = [...queue, track];
  // Appended to the shuffled order too, rather than reshuffling: a song added
  // by hand is one someone wants next-ish, not one to scatter.
  if (shuffleOn && playOrder.length) playOrder = [...playOrder, queue.length - 1];
  saveQueue();
  publishQueue();
}

/**
 * Puts a song straight after the one playing.
 *
 * Shuffled, it goes straight after in the play order as well: "next" is a
 * promise about what is heard, not about where the row sits in the list.
 */
export async function playNext(track: TrackSummary): Promise<void> {
  if (queueIndex < 0 || !queue.length) {
    await playTrack(track, { queue: [track], index: 0 });
    return;
  }
  const at = queueIndex + 1;
  queue = [...queue.slice(0, at), track, ...queue.slice(at)];
  if (shuffleOn && playOrder.length) {
    // Every index from the insertion point up slides along by one first.
    const shifted = playOrder.map((index) => (index >= at ? index + 1 : index));
    const playing = shifted.indexOf(queueIndex);
    playOrder = [...shifted.slice(0, playing + 1), at, ...shifted.slice(playing + 1)];
  }
  saveQueue();
  publishQueue();
}

/**
 * Reorders the queue around whatever is playing.
 *
 * The new index of the playing track is worked out from the move rather than
 * looked up by id, because a queue may legitimately hold the same song twice
 * and a search would find the wrong one of them.
 */
export function reorderQueue(tracks: TrackSummary[], from: number, to: number): void {
  if (from === to || from < 0 || to < 0) return;
  queue = tracks;
  queueIndex = indexAfterMove(queueIndex, from, to);
  // Every index in the shuffled order pointed into the old arrangement.
  rebuildPlayOrder();
  saveQueue();
  publishQueue();
}

/** Where an index ends up once the item at `from` is dropped in at `to`. */
export function indexAfterMove(index: number, from: number, to: number): number {
  if (index < 0) return index;
  if (index === from) return to;
  if (from < index && index <= to) return index - 1;
  if (to <= index && index < from) return index + 1;
  return index;
}

/**
 * Takes one song out of the queue.
 *
 * Not the one playing: removing that would mean deciding whether to stop, skip
 * or carry on playing something no longer in the list, and none of those is
 * what "remove" means. The row for it offers no such action.
 */
export function removeFromQueue(index: number): void {
  if (index < 0 || index >= queue.length || index === queueIndex) return;
  queue = queue.filter((_track, at) => at !== index);
  if (index < queueIndex) queueIndex -= 1;
  // Mended rather than reshuffled: every index above the gap slides down by
  // one, and what was coming next stays coming next.
  if (shuffleOn && playOrder.length) {
    playOrder = playOrder.filter((at) => at !== index).map((at) => (at > index ? at - 1 : at));
  }
  saveQueue();
  publishQueue();
}

/**
 * Stops everything and forgets the queue, for signing out.
 *
 * Without this the audio carried on behind the sign in form, with nothing on
 * screen to pause it - and the next account to sign in on this device would
 * have inherited the last one's queue and resume point, which are nobody's
 * business but the listener who built them.
 */
export async function stopAndForgetQueue(): Promise<void> {
  queue = [];
  queueIndex = -1;
  playOrder = [];
  currentTrack = null;
  pendingResume = null;
  lastKnownPosition = 0;
  lastSavedPosition = 0;
  // So the next sign in reads nothing rather than the last session's queue.
  restored = false;
  saveQueue();
  clearSleepTimer();
  prepared = null;
  publishQueue();
  await TrackPlayer.reset().catch(() => {});
  cancelFade();
}

export async function playQueueIndex(index: number): Promise<void> {
  if (index < 0 || index >= queue.length || index === queueIndex) return;
  await playTrack(queue[index], { queue, index });
}
