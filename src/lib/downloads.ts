import { Directory, File, Paths } from 'expo-file-system';

import { artworkUrl, FULL_ART_PX } from './artwork';
import { localStore } from './local-store';
import { resolveStream, type TrackSummary } from './music';

/**
 * Songs kept on the phone, so a playlist plays with the radio off.
 *
 * What is saved is the same audio the player would have streamed: YouTube's
 * audio-only fragmented MP4, fetched once in full instead of in byte ranges.
 * Nothing is transcoded and nothing goes through a server, which is the whole
 * reason this is possible at all - the download is one GET of the very URL
 * playback already uses.
 *
 * The catch is that the URL is only good for a few hours and only serves the
 * whole file when it carries a proof-of-origin token (see innertube/po-token),
 * so a download is resolved fresh at the moment it runs rather than from
 * anything stored, and the result is measured against the bitrate the format
 * declared before it is accepted. A truncated file is worse than no file: it
 * plays, sounds right, and stops in the middle of the song.
 */
const DIR_NAME = 'downloads';
const INDEX_KEY = 'downloads.v1';

/**
 * How much of the expected size has to arrive for a download to count.
 *
 * The formats are variable bitrate, so the declared figure is an average and
 * the real file lands either side of it. Well below it means the media server
 * cut the stream off - which is what happens without a token - rather than a
 * quiet passage.
 */
const MIN_SIZE_RATIO = 0.6;

/** Progress is redrawn at most this often; the native callback is far chattier. */
const PROGRESS_INTERVAL_MS = 200;

interface SavedTrack {
  bytes: number;
  /** When it landed, so a stale file could be found later if that ever matters. */
  at: number;
  /** Whether the cover was saved next to it. */
  art: boolean;
}

interface StoredIndex {
  /** What is on disk. */
  saved: Record<string, SavedTrack>;
  /**
   * Every song asked for, whether or not it arrived.
   *
   * This is what makes a download survive the app being killed: the queue is
   * in memory and goes with it, but the request does not, and on the next
   * launch anything wanted and still missing is simply asked for again.
   */
  wanted: Record<string, TrackSummary>;
  /** Playlists asked for offline, each remembering which songs it wanted. */
  playlists: Record<string, string[]>;
  /** Songs saved on their own, which no playlist keeps alive. */
  singles: string[];
}

export interface DownloadsSnapshot {
  /** Every song on disk, by video id. */
  tracks: Readonly<Record<string, SavedTrack>>;
  /** Which playlists are marked for offline, and the songs each asked for. */
  playlists: Readonly<Record<string, readonly string[]>>;
  /** Waiting or in flight, in the order they will run. The first is the active one. */
  pending: readonly string[];
  /** How far the song at the head of the queue has got, 0 to 1. */
  progress: number;
  /** What went wrong, for the songs that did not make it. */
  failed: Readonly<Record<string, string>>;
}

let index: StoredIndex | null = null;
let pending: string[] = [];
let failed: Record<string, string> = {};
let progress = 0;
let running = false;
let activeTask: { cancel: () => void } | null = null;
let snapshot: DownloadsSnapshot | null = null;
const listeners = new Set<() => void>();

/**
 * Songs whose saved file the player could not open, ignored until restart.
 *
 * Not written to the index: this is a guess about a file, made from a playback
 * error that could have had another cause, and the cost of being wrong is a
 * download thrown away. Streaming instead is always available, so the safe
 * move is to stop trusting the file for now and keep it.
 */
const unplayable = new Set<string>();

function directory(): Directory {
  const dir = new Directory(Paths.document, DIR_NAME);
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

function audioFile(videoId: string): File {
  // The extension is not decoration on iOS: AVFoundation picks a demuxer from
  // it, and a file with none is rejected before it is read.
  return new File(directory(), `${videoId}.m4a`);
}

function artFile(videoId: string): File {
  return new File(directory(), `${videoId}.jpg`);
}

function read(): StoredIndex {
  if (index) return index;
  try {
    const raw = localStore.get(INDEX_KEY);
    const saved = raw ? JSON.parse(raw) : null;
    index = {
      saved: saved?.saved ?? {},
      wanted: saved?.wanted ?? {},
      playlists: saved?.playlists ?? {},
      singles: Array.isArray(saved?.singles) ? saved.singles : [],
    };
  } catch {
    index = { saved: {}, wanted: {}, playlists: {}, singles: [] };
  }
  return index;
}

function publish(): void {
  const current = read();
  snapshot = {
    tracks: current.saved,
    playlists: current.playlists,
    pending: [...pending],
    progress,
    failed,
  };
  listeners.forEach((listener) => listener());
}

function write(): void {
  try {
    localStore.set(INDEX_KEY, JSON.stringify(read()));
  } catch {
    // A library that cannot be written down is still playable this session.
  }
  publish();
}

export function subscribeToDownloads(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Identity changes only when something actually moves, so it is safe to subscribe to. */
export function getDownloadsSnapshot(): DownloadsSnapshot {
  if (!snapshot) publish();
  return snapshot!;
}

export function isDownloaded(videoId: string): boolean {
  return !!read().saved[videoId];
}

/**
 * The saved audio, if there is any the player should be using.
 *
 * The file is checked rather than trusted: the index is in one store and the
 * files are in another, and an app reinstall or a system purge can empty the
 * second without touching the first.
 */
export function localTrackUrl(videoId: string): string | null {
  if (!read().saved[videoId] || unplayable.has(videoId)) return null;
  const file = audioFile(videoId);
  if (file.exists) return file.uri;
  forget(videoId);
  return null;
}

/** The saved cover, so the lock screen has a picture with no network. */
export function localArtworkUrl(videoId: string): string | null {
  if (!read().saved[videoId]?.art) return null;
  const file = artFile(videoId);
  return file.exists ? file.uri : null;
}

/**
 * Called when the player failed on a song that was playing from disk. The file
 * is left alone and simply stops being offered until the app restarts.
 */
export function noteLocalPlaybackFailed(videoId: string): void {
  if (!read().saved[videoId]) return;
  console.warn(`Saved file for ${videoId} would not play; streaming it instead`);
  unplayable.add(videoId);
}

/** Drops a song from the index without touching anything that refers to it. */
function forget(videoId: string): void {
  const current = read();
  if (!current.saved[videoId]) return;
  delete current.saved[videoId];
  write();
}

function isWanted(videoId: string): boolean {
  const current = read();
  if (current.singles.includes(videoId)) return true;
  return Object.values(current.playlists).some((ids) => ids.includes(videoId));
}

/** Removes the files for a song nothing refers to any more. */
function removeFiles(videoId: string): void {
  for (const file of [audioFile(videoId), artFile(videoId)]) {
    try {
      if (file.exists) file.delete();
    } catch {
      // Disk left as it is; the index no longer claims the song either way.
    }
  }
}

function collect(): void {
  const current = read();
  let changed = false;
  for (const videoId of Object.keys(current.wanted)) {
    if (isWanted(videoId)) continue;
    removeFiles(videoId);
    delete current.wanted[videoId];
    delete current.saved[videoId];
    delete failed[videoId];
    changed = true;
  }
  // Anything queued for a playlist that has since been given up on.
  const stillQueued = pending.filter(isWanted);
  if (stillQueued.length !== pending.length) {
    pending = stillQueued;
    changed = true;
  }
  if (changed) write();
  else publish();
}

/**
 * Saves one song. Resolved at the moment it runs, because the URL it resolves
 * to expires and the token in it is minted per request.
 */
async function fetchTrack(track: TrackSummary): Promise<void> {
  const stream = await resolveStream(track.videoId);
  const destination = audioFile(track.videoId);
  if (destination.exists) destination.delete();

  let lastProgressAt = 0;
  const task = File.createDownloadTask(stream.url, destination, {
    onProgress: ({ bytesWritten, totalBytes }) => {
      if (!totalBytes) return;
      const now = Date.now();
      if (now - lastProgressAt < PROGRESS_INTERVAL_MS && bytesWritten < totalBytes) return;
      lastProgressAt = now;
      progress = Math.min(1, bytesWritten / totalBytes);
      publish();
    },
  });
  activeTask = task;
  try {
    await task.downloadAsync();
  } finally {
    activeTask = null;
  }

  const bytes = destination.size ?? 0;
  // Either figure can be missing or arrive as a string, in which case the
  // size check is simply skipped rather than guessed at.
  const fromStream = Number(stream.approxDurationMs) / 1000;
  const durationSec = Number.isFinite(fromStream) && fromStream > 0
    ? fromStream
    : (track.durationSeconds ?? 0);
  const expected = durationSec && stream.bitrate ? (stream.bitrate / 8) * durationSec : 0;
  if (!bytes || (expected && bytes < expected * MIN_SIZE_RATIO)) {
    destination.delete();
    throw new Error(
      expected
        ? `only ${Math.round(bytes / 1024)}KB of about ${Math.round(expected / 1024)}KB arrived`
        : 'the download was empty'
    );
  }

  // The cover, so the song looks like itself on the lock screen offline. Its
  // absence is not a failure - the audio is the point.
  let art = false;
  const cover = artworkUrl(track.thumbnailUrl, FULL_ART_PX);
  if (cover) {
    try {
      const target = artFile(track.videoId);
      if (target.exists) target.delete();
      await File.downloadFileAsync(cover, target);
      art = true;
    } catch {
      art = false;
    }
  }

  read().saved[track.videoId] = { bytes, at: Date.now(), art };
  write();
}

async function drain(): Promise<void> {
  if (running) return;
  running = true;
  while (pending.length) {
    const videoId = pending[0];
    const track = read().wanted[videoId];
    progress = 0;
    publish();
    if (!track || !isWanted(videoId)) {
      pending.shift();
      continue;
    }
    try {
      await fetchTrack(track);
      delete failed[videoId];
    } catch (err) {
      // A song given up on while it was downloading is cancelled, not failed:
      // the rejection arrives here after the index has already forgotten it,
      // and recording it would leave a complaint about something nobody asked
      // for any more.
      if (isWanted(videoId)) {
        const why = err instanceof Error ? err.message : 'the download failed';
        console.warn(`Could not save ${track.title}: ${why}`);
        failed = { ...failed, [videoId]: why };
      }
    }
    // Only now, so a cancellation that emptied the queue mid-download is not
    // undone by shifting an id that is no longer at the head.
    pending = pending.filter((id) => id !== videoId);
    progress = 0;
    publish();
  }
  running = false;
}

function enqueue(tracks: TrackSummary[]): void {
  const current = read();
  for (const track of tracks) {
    if (!track?.videoId) continue;
    // Remembered whether or not it is queued, so a later launch knows what
    // this id was the moment it finds the song missing.
    current.wanted[track.videoId] = track;
    if (current.saved[track.videoId] || pending.includes(track.videoId)) continue;
    pending.push(track.videoId);
  }
  write();
  drain().catch(() => {});
}

/**
 * Marks a playlist for offline and starts saving what is missing.
 *
 * The song list is stored with it rather than read back from the server later:
 * the point of the whole feature is that it works with nothing to ask.
 */
export function downloadPlaylist(playlistId: string, tracks: TrackSummary[]): void {
  read().playlists[playlistId] = tracks.map((track) => track.videoId);
  // Anything of this playlist's that failed before is worth trying again:
  // asking a second time is the one signal that the user still wants it.
  failed = { ...failed };
  for (const track of tracks) delete failed[track.videoId];
  enqueue(tracks);
}

/**
 * Picks up whatever the last run of the app did not finish.
 *
 * Called once at startup. A download is a request that lives in the index, not
 * a job that lives in memory, so this is only a matter of finding the songs
 * that are still wanted and still missing and asking for them again. A song
 * that failed for a reason that has not gone away fails again, cheaply, and
 * says so in the same place it did before.
 */
export function resumeDownloads(): void {
  const current = read();
  const missing = Object.keys(current.wanted).filter(
    (videoId) => isWanted(videoId) && !current.saved[videoId]
  );
  if (!missing.length) return;
  console.log(`Resuming ${missing.length} unfinished download(s)`);
  enqueue(missing.map((videoId) => current.wanted[videoId]));
}

/** Gives up on a playlist, and deletes any song no other playlist wants. */
export function removePlaylistDownload(playlistId: string): void {
  delete read().playlists[playlistId];
  if (activeTask && pending[0] && !isWanted(pending[0])) {
    activeTask.cancel();
  }
  collect();
}

export function downloadTrack(track: TrackSummary): void {
  const current = read();
  if (!current.singles.includes(track.videoId)) current.singles.push(track.videoId);
  delete failed[track.videoId];
  enqueue([track]);
}

export function removeTrackDownload(videoId: string): void {
  const current = read();
  current.singles = current.singles.filter((id) => id !== videoId);
  for (const ids of Object.values(current.playlists)) {
    const at = ids.indexOf(videoId);
    if (at >= 0) ids.splice(at, 1);
  }
  if (activeTask && pending[0] === videoId) activeTask.cancel();
  collect();
}

/** Bytes held on disk, for telling someone what their library costs. */
export function downloadedBytes(): number {
  return Object.values(read().saved).reduce((total, file) => total + file.bytes, 0);
}

export interface PlaylistDownloadState {
  /** Whether this playlist is marked for offline at all. */
  wanted: boolean;
  /** Songs of this playlist already on disk. */
  have: number;
  total: number;
  /** True while any of its songs are queued or downloading. */
  working: boolean;
  /** Progress over the whole playlist, 0 to 1. */
  fraction: number;
  /** Songs of this playlist that could not be saved. */
  failed: number;
}

/**
 * What to draw for one playlist, worked out from a snapshot rather than read
 * from the store, so a component re-renders exactly when this changes.
 */
export function playlistDownloadState(
  current: DownloadsSnapshot,
  playlistId: string,
  tracks: readonly TrackSummary[]
): PlaylistDownloadState {
  const wanted = playlistId in current.playlists;
  const ids = tracks.length
    ? tracks.map((track) => track.videoId)
    : [...(current.playlists[playlistId] ?? [])];
  const have = ids.filter((id) => id in current.tracks).length;
  const queued = ids.filter((id) => current.pending.includes(id));
  const broken = ids.filter((id) => id in current.failed).length;
  // The song in flight counts as the fraction of itself that has arrived, so a
  // long song on a short playlist does not look stuck.
  const partial = queued[0] === current.pending[0] ? current.progress : 0;
  return {
    wanted,
    have,
    total: ids.length,
    working: queued.length > 0,
    fraction: ids.length ? Math.min(1, (have + partial) / ids.length) : 0,
    failed: broken,
  };
}
