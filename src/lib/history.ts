import { localStore } from './local-store';
import type { TrackSummary } from './music';

/**
 * What has been played, kept on the device.
 *
 * Not a table: history is a by-product rather than something anyone curates,
 * it is written on every play, and it is only ever read back on the same phone
 * that wrote it. Keeping it local also means a play is recorded whether or not
 * anyone is signed in, and never costs the player a round trip.
 */
const HISTORY_KEY = 'playback.history';
const STATS_KEY = 'playback.stats';
/** Long enough to scroll back through an evening, short enough to reread cheaply. */
const MAX_HISTORY = 60;
/** What the home page shows without turning into a history page. */
export const RECENT_SHELF_SIZE = 12;

/**
 * How many songs to keep a tally for.
 *
 * Far more than the history, because this is what "most played" is counted
 * from and a song heard twice a year still belongs in that. The least
 * recently played go first when it fills, which is the only ordering that
 * cannot throw away something being listened to now.
 */
const MAX_STATS = 500;

/**
 * How long one song has been listened to, and how often.
 *
 * Seconds are accumulated from playback rather than assumed from the track's
 * length: a song skipped after twenty seconds was listened to for twenty
 * seconds, and counting it as three and a half minutes would make the whole
 * figure a fiction.
 */
export interface PlayStat {
  track: TrackSummary;
  plays: number;
  seconds: number;
  /** When it was last started, for deciding what to drop. */
  last: number;
}

let history: TrackSummary[] | null = null;
let stats: Record<string, PlayStat> | null = null;
/**
 * Seconds heard since the last write. Held here rather than written straight
 * through: the player reports once a second, and MMKV is not a thing to touch
 * sixty times a minute for a number nobody is looking at.
 */
const unsaved = new Map<string, number>();
const listeners = new Set<() => void>();
const statsListeners = new Set<() => void>();

function read(): TrackSummary[] {
  if (history) return history;
  try {
    const raw = localStore.get(HISTORY_KEY);
    const saved = raw ? JSON.parse(raw) : null;
    history = Array.isArray(saved) ? saved.filter((track) => track?.videoId) : [];
  } catch {
    // A record that cannot be read is worse than none.
    history = [];
  }
  return history;
}

function write(next: TrackSummary[]): void {
  history = next;
  try {
    localStore.set(HISTORY_KEY, JSON.stringify(next));
  } catch {
    // Losing the history is not a reason to fail a play.
  }
  listeners.forEach((listener) => listener());
}

export function subscribeToHistory(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Most recently played first. Identity changes only on a write. */
export function getHistorySnapshot(): TrackSummary[] {
  return read();
}

/**
 * Records a play.
 *
 * One entry per song rather than one per play: the shelf answers "what have
 * you been listening to", and the same song five times over is one answer to
 * that, not five. Playing it again moves it back to the front.
 */
export function notePlayed(track: TrackSummary): void {
  if (!track?.videoId) return;
  const current = read();
  const tally = readStats();
  const entry = tally[track.videoId];
  if (entry) {
    entry.plays += 1;
    entry.last = Date.now();
    // The song's details may have improved since it was last played.
    entry.track = track;
  } else {
    tally[track.videoId] = { track, plays: 1, seconds: 0, last: Date.now() };
  }
  writeStats();

  // Already at the front, which is the common case while one song plays out.
  if (current[0]?.videoId === track.videoId) return;
  write([track, ...current.filter((item) => item.videoId !== track.videoId)].slice(0, MAX_HISTORY));
}

export function clearHistory(): void {
  write([]);
}

function readStats(): Record<string, PlayStat> {
  if (stats) return stats;
  try {
    const raw = localStore.get(STATS_KEY);
    const saved = raw ? JSON.parse(raw) : null;
    stats = saved && typeof saved === 'object' ? saved : {};
  } catch {
    stats = {};
  }
  return stats ?? {};
}

function writeStats(): void {
  const current = readStats();
  // Flushed here rather than on every tick; see the note on `unsaved`.
  for (const [videoId, seconds] of unsaved) {
    const entry = current[videoId];
    if (entry) entry.seconds += seconds;
  }
  unsaved.clear();

  let next = current;
  const ids = Object.keys(current);
  if (ids.length > MAX_STATS) {
    const keep = ids.sort((a, b) => current[b].last - current[a].last).slice(0, MAX_STATS);
    next = {};
    for (const id of keep) next[id] = current[id];
  }
  // A fresh object every write, so a screen watching this redraws when the
  // numbers move rather than holding the same one and seeing nothing change.
  stats = { ...next };
  try {
    localStore.set(STATS_KEY, JSON.stringify(stats));
  } catch {
    // A tally that cannot be written down is not worth failing a play over.
  }
  statsListeners.forEach((listener) => listener());
}

export function subscribeToStats(listener: () => void): () => void {
  statsListeners.add(listener);
  return () => {
    statsListeners.delete(listener);
  };
}

/** Most listened first. Identity changes only on a write. */
export function getStatsSnapshot(): Record<string, PlayStat> {
  return readStats();
}

/**
 * Records a second of listening.
 *
 * Called from the player's progress reports, which arrive about once a second
 * while something is playing and not at all while it is paused - which is
 * exactly the definition wanted here.
 */
export function noteListened(videoId: string, seconds: number): void {
  if (!videoId || seconds <= 0) return;
  if (!readStats()[videoId]) return;
  unsaved.set(videoId, (unsaved.get(videoId) ?? 0) + seconds);
  // Every quarter minute or so, rather than every tick.
  if ((unsaved.get(videoId) ?? 0) >= 15) writeStats();
}

/** Everything the "You" page counts, worked out in one pass. */
export interface ListeningSummary {
  songs: number;
  plays: number;
  seconds: number;
  topSongs: PlayStat[];
  topArtists: { artist: string; seconds: number; plays: number }[];
}

export function summarise(
  current: Record<string, PlayStat>,
  limit = 5
): ListeningSummary {
  const entries = Object.values(current);
  const byArtist = new Map<string, { artist: string; seconds: number; plays: number }>();
  let plays = 0;
  let seconds = 0;
  for (const entry of entries) {
    plays += entry.plays;
    seconds += entry.seconds;
    // The first credited name, so "A, B" and "A" are one artist rather than two.
    const artist = (entry.track.artist ?? 'Unknown artist').split(',')[0].trim();
    const found = byArtist.get(artist) ?? { artist, seconds: 0, plays: 0 };
    found.seconds += entry.seconds;
    found.plays += entry.plays;
    byArtist.set(artist, found);
  }
  return {
    songs: entries.length,
    plays,
    seconds,
    // Time rather than play count: a song left on in the background says more
    // about a year of listening than one tapped and skipped ten times.
    topSongs: [...entries].sort((a, b) => b.seconds - a.seconds).slice(0, limit),
    topArtists: [...byArtist.values()].sort((a, b) => b.seconds - a.seconds).slice(0, limit),
  };
}

/** Forgets the tally as well as the recents; both are "what I have played". */
export function clearStats(): void {
  stats = {};
  unsaved.clear();
  writeStats();
}
