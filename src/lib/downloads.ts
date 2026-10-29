import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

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
  /**
   * The audio file's extension. Absent on everything saved before iOS began
   * saving YouTube's HLS audio, which is raw AAC rather than MP4.
   */
  ext?: AudioExtension;
}

type AudioExtension = 'm4a' | 'aac';
const AUDIO_EXTENSIONS: AudioExtension[] = ['m4a', 'aac'];

interface StoredIndex {
  /**
   * What is on disk.
   *
   * Replaced rather than edited on every change, along with the playlists
   * below. Both are handed straight to the screens, which decide what to
   * redraw by whether the object is the same one as last time - and an object
   * edited in place is always the same one, so a song finishing its download
   * would never have reached the list it was downloaded for.
   */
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
  /** Waiting for a free download slot, in the order they will start. */
  pending: readonly string[];
  /** Downloading right now - several at once, so a screen can name them all. */
  active: readonly { videoId: string; title: string }[];
  /** How far each active song has got, 0 to 1, keyed by video id. */
  progress: Readonly<Record<string, number>>;
  /** What went wrong, for the songs that did not make it. */
  failed: Readonly<Record<string, string>>;
  /** Seconds until the queue is empty, or null before there is anything to judge by. */
  etaSeconds: number | null;
}

/**
 * When the last few downloads finished, oldest first.
 *
 * The estimate is built from how fast songs are actually completing rather
 * than from bytes, which means it needs to know nothing about how many lanes
 * are running or how big the next song is - both are already in the rate. A
 * window rather than an all-time average so that it follows the connection
 * rather than remembering a fast minute an hour ago.
 */
const recentCompletions: number[] = [];
const COMPLETION_WINDOW = 12;

/**
 * Only successes are recorded. A song that fails fails in milliseconds, and
 * counting those would read as a queue racing to a finish it never reaches.
 */
function noteCompleted(): void {
  recentCompletions.push(Date.now());
  if (recentCompletions.length > COMPLETION_WINDOW) recentCompletions.shift();
}

function estimateSeconds(remaining: number): number | null {
  if (remaining <= 0 || recentCompletions.length < 2) return null;
  const elapsed = (recentCompletions[recentCompletions.length - 1] - recentCompletions[0]) / 1000;
  if (elapsed <= 0) return null;
  const perSecond = (recentCompletions.length - 1) / elapsed;
  return perSecond > 0 ? Math.round(remaining / perSecond) : null;
}

/**
 * Songs downloading at once.
 *
 * Higher than one so that backgrounding the app - which freezes this very
 * loop within seconds, since it is ordinary JS and not the native transfer -
 * leaves more than a single song's transfer already past the point of no
 * return and still moving on the OS's own background session. Higher than a
 * handful risks reading as abuse to whatever is serving the stream URLs.
 */
const CONCURRENCY = 2;

let index: StoredIndex | null = null;
let pending: string[] = [];
let failed: Record<string, string> = {};
let running = false;
/** One entry per song currently downloading, in the order it started. */
const activeTasks = new Map<string, { cancel: () => void }>();
const trackProgress = new Map<string, number>();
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

function audioFile(videoId: string, ext: AudioExtension = 'm4a'): File {
  // The extension is not decoration on iOS: AVFoundation picks a demuxer from
  // it, and a file with none is rejected before it is read.
  return new File(directory(), `${videoId}.${ext}`);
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
  const progressMap: Record<string, number> = {};
  let partial = 0;
  for (const [videoId, fraction] of trackProgress) {
    progressMap[videoId] = fraction;
    partial += fraction;
  }
  // Songs still to go, counting the ones in flight by what is left of them.
  const remaining = pending.length + activeTasks.size - partial;
  snapshot = {
    tracks: current.saved,
    playlists: current.playlists,
    pending: [...pending],
    active: Array.from(activeTasks.keys()).map((videoId) => ({
      videoId,
      title: current.wanted[videoId]?.title ?? 'a song',
    })),
    progress: progressMap,
    failed,
    etaSeconds: estimateSeconds(remaining),
  };
  listeners.forEach((listener) => listener());
}

let publishScheduled = false;

/**
 * A publish for the progress ticks, which arrive per chunk and per lane.
 *
 * Throttling each download on its own was not enough: every screen in the app
 * subscribes to this, so two lanes at five ticks a second each was ten full
 * re-renders a second of whatever was on screen, for a ring moving a pixel.
 * Collapsing them means the cost of a download no longer rises with the
 * number of them running at once.
 */
function schedulePublish(): void {
  if (publishScheduled) return;
  publishScheduled = true;
  setTimeout(() => {
    publishScheduled = false;
    publish();
  }, PROGRESS_INTERVAL_MS);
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

/**
 * A downloaded playlist's songs, as they were when it was saved, or null for a
 * playlist that is not downloaded.
 *
 * For opening the playlist with no connection: its song list normally comes
 * from the server, and offline that request fails - which left a playlist that
 * was saved precisely to play offline refusing to open at all. The full record
 * of each song is kept here for as long as a playlist wants it, so the list can
 * be rebuilt with nothing to ask.
 */
export function savedPlaylistTracks(playlistId: string): TrackSummary[] | null {
  const current = read();
  const ids = current.playlists[playlistId];
  if (!ids) return null;
  return ids.map((videoId) => current.wanted[videoId]).filter((track): track is TrackSummary => !!track);
}

/**
 * Every song on the phone, most recently saved first, as full records ready
 * to queue - what the home page offers when there is no connection.
 */
export function savedTracks(): TrackSummary[] {
  const current = read();
  return Object.entries(current.saved)
    .sort(([, a], [, b]) => b.at - a.at)
    .map(([videoId]) => current.wanted[videoId])
    .filter((track): track is TrackSummary => !!track);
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
  const saved = read().saved[videoId];
  if (!saved || unplayable.has(videoId)) return null;
  const file = audioFile(videoId, saved.ext);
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
  const { [videoId]: _gone, ...rest } = current.saved;
  current.saved = rest;
  write();
}

function isWanted(videoId: string): boolean {
  const current = read();
  if (current.singles.includes(videoId)) return true;
  return Object.values(current.playlists).some((ids) => ids.includes(videoId));
}

/** Removes the files for a song nothing refers to any more. */
function removeFiles(videoId: string): void {
  for (const file of [...AUDIO_EXTENSIONS.map((ext) => audioFile(videoId, ext)), artFile(videoId)]) {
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
  const unwanted = Object.keys(current.wanted).filter((videoId) => !isWanted(videoId));
  if (unwanted.length) {
    const saved = { ...current.saved };
    for (const videoId of unwanted) {
      removeFiles(videoId);
      delete current.wanted[videoId];
      delete saved[videoId];
      delete failed[videoId];
    }
    current.saved = saved;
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
  // iOS saves YouTube's HLS audio for the same reason it streams it: the file
  // URL is refused about a megabyte in on some phones, which failed every
  // download there with a 403 (see resolveStream).
  const stream = await resolveStream(track.videoId, { hls: Platform.OS === 'ios' });
  const hlsAudioUrl = Platform.OS === 'ios' ? stream.hlsAudioUrl : undefined;
  const ext: AudioExtension = hlsAudioUrl ? 'aac' : 'm4a';
  const destination = audioFile(track.videoId, ext);
  if (destination.exists) destination.delete();

  // Worked out before the download rather than after it, because it is also
  // the fallback denominator for the progress: a response with no length on
  // it would otherwise leave the ring sitting at nothing for the whole song,
  // which reads as a download that has died.
  const expected = expectedBytes(track, stream);

  const task = hlsAudioUrl
    ? createHlsAudioDownload(hlsAudioUrl, destination, (share) => {
        trackProgress.set(track.videoId, share);
        schedulePublish();
      })
    : File.createDownloadTask(stream.url, destination, {
    // Explicit, though it is also the library's default: the whole point of
    // running several of these at once is that each is a real native
    // transfer the OS can keep moving after this JS loop is suspended, not
    // just a promise this app happens to be waiting on.
    sessionType: 'background',
    onProgress: ({ bytesWritten, totalBytes }) => {
      const total = totalBytes || expected;
      if (!total) return;
      // Capped just short of full on a guessed total, so it never sits at a
      // finished-looking ring while bytes are still arriving.
      trackProgress.set(track.videoId, Math.min(totalBytes ? 1 : 0.99, bytesWritten / total));
      schedulePublish();
    },
  });
  activeTasks.set(track.videoId, task);
  try {
    await task.downloadAsync();
  } finally {
    activeTasks.delete(track.videoId);
  }

  const bytes = destination.size ?? 0;
  const durationSec = knownDuration(track, stream);
  // Both halves of the duration question in one line. A file about the size
  // the bitrate predicts, playing back at twice its length, is something
  // AVFoundation is doing to a perfectly good file. A file twice the size is
  // one where the stream arrived twice, and that is ours to fix.
  console.log(
    `Saved ${track.title}: ${Math.round(bytes / 1024)}KB` +
      `${expected ? ` of about ${Math.round(expected / 1024)}KB (${(bytes / expected).toFixed(2)}x)` : ''}` +
      `, ${durationSec ? Math.round(durationSec) : '?'}s ${hlsAudioUrl ? 'HLS AAC' : stream.mimeType}`
  );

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

  const current = read();
  current.saved = { ...current.saved, [track.videoId]: { bytes, at: Date.now(), art, ext } };
  write();
}

/** Pieces fetched at once: enough to hide each request's round trip. */
const HLS_PIECES_AT_ONCE = 4;
/** Tries per piece before the whole song is given up on. */
const HLS_PIECE_TRIES = 3;

/**
 * Saves YouTube's HLS audio as one raw AAC file.
 *
 * Every piece is an ID3 tag (the timestamp HLS needs) followed by plain ADTS
 * AAC frames, and ADTS frames simply follow one another - so dropping each tag
 * and writing the rest end to end makes a file AVFoundation plays like any
 * other .aac. Done in JS rather than as one native transfer, so unlike the
 * file download it only moves while the app is running.
 */
function createHlsAudioDownload(
  playlistUrl: string,
  destination: File,
  onProgress: (share: number) => void
): { downloadAsync: () => Promise<void>; cancel: () => void } {
  let cancelled = false;
  const downloadAsync = async () => {
    const res = await fetch(playlistUrl);
    if (!res.ok) throw new Error(`HLS playlist request failed with status ${res.status}`);
    const pieces = (await res.text())
      .split('\n')
      .map((line) => line.trim())
      // YouTube lists every piece by its full URL.
      .filter((line) => line.startsWith('http'));
    if (!pieces.length) throw new Error('the HLS playlist lists no audio');

    for (let start = 0; start < pieces.length; start += HLS_PIECES_AT_ONCE) {
      const batch = await Promise.all(
        pieces.slice(start, start + HLS_PIECES_AT_ONCE).map(fetchHlsPiece)
      );
      if (cancelled) throw new Error('cancelled');
      batch.forEach((bytes, i) => {
        destination.write(withoutId3(bytes), { append: start + i > 0 });
      });
      onProgress(Math.min(0.99, (start + batch.length) / pieces.length));
    }
  };
  return { downloadAsync, cancel: () => (cancelled = true) };
}

async function fetchHlsPiece(url: string): Promise<Uint8Array> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`audio piece request failed with status ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    } catch (err) {
      if (attempt >= HLS_PIECE_TRIES) throw err;
    }
  }
}

/** The bytes after a leading ID3v2 tag, or all of them when there is none. */
export function withoutId3(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 10 || bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return bytes;
  // The tag's size is "syncsafe": four bytes of seven bits each, after a
  // 10-byte header, plus a 10-byte footer when flag bit 4 says there is one.
  const size = (bytes[6] << 21) | (bytes[7] << 14) | (bytes[8] << 7) | bytes[9];
  const footer = bytes[5] & 0x10 ? 10 : 0;
  // A copy rather than a view, so the native write sees exactly these bytes.
  return bytes.slice(Math.min(bytes.length, 10 + size + footer));
}

/**
 * Roughly how big the file should be, from the bitrate and the running time.
 * Zero when either is unknown, which every caller reads as "cannot tell".
 */
function expectedBytes(track: TrackSummary, stream: { bitrate?: number; approxDurationMs?: number }): number {
  const durationSec = knownDuration(track, stream);
  return durationSec && stream.bitrate ? (stream.bitrate / 8) * durationSec : 0;
}

/** Either figure can be missing or arrive as a string; zero means unknown. */
function knownDuration(track: TrackSummary, stream: { approxDurationMs?: number }): number {
  const fromStream = Number(stream.approxDurationMs) / 1000;
  if (Number.isFinite(fromStream) && fromStream > 0) return fromStream;
  return track.durationSeconds ?? 0;
}

/** One lane of the download pool: takes the next waiting song until none are left. */
async function runLane(): Promise<void> {
  while (pending.length) {
    const videoId = pending.shift();
    if (videoId === undefined) return;
    const track = read().wanted[videoId];
    if (!track || !isWanted(videoId)) continue;
    trackProgress.set(videoId, 0);
    publish();
    try {
      await fetchTrack(track);
      delete failed[videoId];
      noteCompleted();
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
    trackProgress.delete(videoId);
    publish();
  }
}

async function drain(): Promise<void> {
  if (running) return;
  running = true;
  // A run that starts now is not the run that stopped an hour ago, and the
  // gap between them is not a slow download.
  recentCompletions.length = 0;
  await Promise.all(Array.from({ length: CONCURRENCY }, () => runLane()));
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
  const current = read();
  current.playlists = { ...current.playlists, [playlistId]: tracks.map((t) => t.videoId) };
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
  const current = read();
  const { [playlistId]: _gone, ...rest } = current.playlists;
  current.playlists = rest;
  for (const [videoId, task] of activeTasks) {
    if (!isWanted(videoId)) task.cancel();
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
  current.playlists = Object.fromEntries(
    Object.entries(current.playlists).map(([id, ids]) => [id, ids.filter((x) => x !== videoId)])
  );
  activeTasks.get(videoId)?.cancel();
  collect();
}

export interface PlaylistDownloadState {
  /** The song of this playlist being fetched right now, if any. */
  activeTitle: string | null;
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
  /** Seconds until this playlist is done, or null before there is a rate to judge by. */
  etaSeconds: number | null;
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
  // Sets rather than a scan per song: this runs on every progress tick, and
  // a few hundred songs against a few hundred queued is a lot of work to do
  // five times a second for a number on a dial.
  const waiting = new Set(current.pending);
  const activeTitles = new Map(current.active.map((a) => [a.videoId, a.title]));
  const queued = ids.filter((id) => waiting.has(id) || activeTitles.has(id));
  const broken = ids.filter((id) => id in current.failed).length;
  // Every song of this playlist that is downloading right now counts as the
  // fraction of itself that has arrived, so several running at once - or one
  // long song on a short playlist - never look stuck.
  const partial = ids.reduce((sum, id) => sum + (current.progress[id] ?? 0), 0);
  const activeTitle = ids.map((id) => activeTitles.get(id)).find((title) => title) ?? null;
  return {
    activeTitle,
    wanted,
    have,
    total: ids.length,
    working: queued.length > 0,
    fraction: ids.length ? Math.min(1, (have + partial) / ids.length) : 0,
    failed: broken,
    // This playlist's own share of the queue, at the rate the queue as a whole
    // is going. Songs of another playlist ahead of these are not counted, so
    // the figure is a floor rather than a promise.
    etaSeconds: estimateSeconds(queued.length - partial),
  };
}
