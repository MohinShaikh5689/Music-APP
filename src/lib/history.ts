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
/** Long enough to scroll back through an evening, short enough to reread cheaply. */
const MAX_HISTORY = 60;
/** What the home page shows without turning into a history page. */
export const RECENT_SHELF_SIZE = 12;

let history: TrackSummary[] | null = null;
const listeners = new Set<() => void>();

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
  // Already at the front, which is the common case while one song plays out.
  if (current[0]?.videoId === track.videoId) return;
  write([track, ...current.filter((item) => item.videoId !== track.videoId)].slice(0, MAX_HISTORY));
}

export function clearHistory(): void {
  write([]);
}
