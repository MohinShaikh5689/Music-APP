import { Platform } from 'react-native';
import TrackPlayer from 'react-native-track-player';

import { localStore } from './local-store';
import type { TrackSummary } from './music';

/**
 * The ISRC for a recording: the code the industry identifies one specific
 * recording by, the same on every service that carries it.
 *
 * YouTube does not publish it, so it is looked up by matching the song against
 * MusicBrainz - which is the public register of exactly this, needs no key,
 * and returns the codes in its search results. The match is made on title,
 * artist and length together: a single title can cover the album cut, a radio
 * edit and a sped-up version, and those are different recordings with
 * different codes, so length is what tells them apart.
 */
const ENDPOINT = 'https://musicbrainz.org/ws/2/recording';
/**
 * MusicBrainz asks that applications identify themselves and keep to one
 * request a second. Both are conditions of use rather than suggestions, and an
 * anonymous flood is what gets an address blocked.
 */
const USER_AGENT = 'Tactus/1.0 ( https://github.com/mohin-shaikh-5689 )';
const MIN_REQUEST_GAP_MS = 1100;
/**
 * The server sheds load with a 503 and a "currently busy" message rather than
 * a rate-limit status, and it does so often enough that one attempt is not a
 * real answer.
 */
const RETRY_DELAYS_MS = [1500, 4000, 9000];
/** Enough results to reach past the duplicate recordings with no codes on them. */
const SEARCH_LIMIT = 25;
/** How far a candidate's length may sit from the song's, in seconds. */
const DURATION_TOLERANCE_SEC = 4;

const CACHE_PREFIX = 'isrc.v1.';
/** Written for misses too, so a song with no entry is not looked up forever. */
const MISS = '-';

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One request at a time, spaced out. Playing an album would otherwise fire a
 * lookup per track as fast as the songs change.
 */
let queueTail: Promise<unknown> = Promise.resolve();
let lastRequestAt = 0;

function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const result = queueTail.then(async () => {
    const wait = lastRequestAt + MIN_REQUEST_GAP_MS - Date.now();
    if (wait > 0) await delay(wait);
    lastRequestAt = Date.now();
    return work();
  });
  // The queue must not stop at the first failure, so it follows the settled
  // promise rather than the one handed back to the caller.
  queueTail = result.catch(() => {});
  return result;
}

/**
 * The song's title as something to search for: the bracketed asides YouTube
 * carries - "(Official Video)", "(feat. …)", "[Remastered]" - are not part of
 * the recording's title and only narrow the search to nothing.
 */
function searchTitle(title: string): string {
  return title
    .replace(/\s*[([][^)\]]*[)\]]/g, '')
    .replace(/\s*-\s*(official|lyric|audio|video|remaster).*$/i, '')
    .replace(/["\\]/g, ' ')
    .trim();
}

/** The first credited name. A featured artist is not who the work is filed under. */
function searchArtist(artist: string): string {
  return artist
    .split(/,|&|\bfeat\.?\b|\bft\.?\b|\bwith\b/i)[0]
    .replace(/["\\]/g, ' ')
    .trim();
}

interface Recording {
  id: string;
  score?: number;
  /** Milliseconds, and absent on plenty of entries. */
  length?: number;
  isrcs?: string[];
}

async function search(query: string): Promise<Recording[]> {
  const url = `${ENDPOINT}?query=${encodeURIComponent(query)}&fmt=json&limit=${SEARCH_LIMIT}`;
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    });
    if (response.ok) {
      const body = (await response.json()) as { recordings?: Recording[] };
      return body.recordings ?? [];
    }
    // Thrown rather than answered with nothing: a server too busy to look is
    // not the same as a song with no entry, and the difference decides whether
    // the answer is worth remembering.
    if (response.status !== 503 || attempt >= RETRY_DELAYS_MS.length) {
      throw new Error(`MusicBrainz answered ${response.status}`);
    }
    await delay(RETRY_DELAYS_MS[attempt]);
  }
}

/**
 * The recording the song actually is.
 *
 * Length first, because a title and artist match is satisfied just as well by
 * a remix as by the record. Only entries that carry a code are considered -
 * the register holds many duplicate recordings and the codes sit on one of
 * them - and results come back ordered by the server's own confidence, so the
 * first that fits is the answer.
 */
function bestMatch(recordings: Recording[], durationSeconds?: number): string | null {
  const coded = recordings.filter((recording) => recording.isrcs?.length);
  if (!coded.length) return null;
  if (!durationSeconds) return coded[0].isrcs![0];

  const fits = coded
    .filter(
      (recording) =>
        recording.length != null &&
        Math.abs(recording.length / 1000 - durationSeconds) <= DURATION_TOLERANCE_SEC
    )
    // Closest length first, and the server's own confidence to break a tie.
    // Sorted rather than taking the first that fits: several pressings of one
    // song sit within the tolerance, and their order varies between identical
    // searches, which made the same song answer with a different code on a
    // second look.
    .sort((a, b) => {
      const byLength =
        Math.abs(a.length! / 1000 - durationSeconds) - Math.abs(b.length! / 1000 - durationSeconds);
      return byLength !== 0 ? byLength : (b.score ?? 0) - (a.score ?? 0);
    });
  // Nothing of the right length. A code for a different cut of the song is
  // worse than none: it identifies a recording this is not.
  return fits[0]?.isrcs![0] ?? null;
}

/**
 * The ISRC for a song, or null if it cannot be matched with confidence.
 *
 * Looked up once per song and then remembered on the device, misses included -
 * a recording's code never changes, and plenty of what is on YouTube has no
 * entry at all.
 */
export async function getIsrc(track: TrackSummary): Promise<string | null> {
  if (!track?.videoId) return null;
  const key = `${CACHE_PREFIX}${track.videoId}`;
  const cached = localStore.get(key);
  if (cached) return cached === MISS ? null : cached;

  const title = searchTitle(track.title ?? '');
  const artist = searchArtist(track.artist ?? '');
  if (!title) return null;

  const query = artist ? `recording:"${title}" AND artist:"${artist}"` : `recording:"${title}"`;
  let isrc: string | null = null;
  try {
    isrc = bestMatch(await enqueue(() => search(query)), track.durationSeconds);
  } catch {
    // A lookup that could not be made is not a miss: leave it uncached so the
    // next play tries again rather than remembering a network problem forever.
    return null;
  }
  try {
    localStore.set(key, isrc ?? MISS);
  } catch {
    // Remembering is an optimisation, not the result.
  }
  return isrc;
}

/** Forgets one song's answer, for when a bad match needs looking up again. */
export function forgetIsrc(videoId: string): void {
  try {
    localStore.remove(`${CACHE_PREFIX}${videoId}`);
  } catch {
    // Nothing to do about it, and nothing depends on it.
  }
}

/**
 * The code for whatever is playing, for anything that has to follow the song
 * rather than ask about one.
 *
 * Null both before the lookup lands and when there is no match, which are the
 * same thing to a caller: there is nothing to identify this recording by.
 */
let currentIsrc: string | null = null;
let currentVideoId: string | null = null;
const listeners = new Set<() => void>();

export function subscribeToIsrc(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getCurrentIsrc(): string | null {
  return currentIsrc;
}

/**
 * Called as a song starts. Resolves in the background - a lookup waits its
 * turn behind whatever else is queued, and nothing about playback should wait
 * for a register of recordings to answer.
 */
export function noteCurrentTrack(track: TrackSummary): void {
  if (track.videoId === currentVideoId) return;
  currentVideoId = track.videoId;
  if (currentIsrc !== null) {
    currentIsrc = null;
    listeners.forEach((listener) => listener());
  }
  // Cleared before the lookup rather than after it: what the system holds is
  // merged, so until this song's code lands the last song's is still there,
  // and iOS would go on tapping out music that stopped playing.
  publishToNowPlaying(null);
  getIsrc(track)
    .then((isrc) => {
      // The song may have moved on while the register was being asked.
      if (track.videoId !== currentVideoId || isrc === currentIsrc) return;
      currentIsrc = isrc;
      publishToNowPlaying(isrc);
      listeners.forEach((listener) => listener());
    })
    .catch(() => {});
}

/**
 * Hands the code to the system's Now Playing item, which is how iOS 18's Music
 * Haptics finds the haptic track for what is playing. There is nothing to play
 * on our side: the system does that, if the listener has the feature on and
 * Apple holds haptics for this recording.
 *
 * The field reaches the Now Playing item through a patch to the player library
 * (see patches/), which otherwise carries no ISRC. An empty string clears it.
 */
function publishToNowPlaying(isrc: string | null): void {
  if (Platform.OS !== 'ios') return;
  // Cast because the library's own type lists the fields it knew about before
  // this existed; the value is passed through to the native side untouched.
  TrackPlayer.updateNowPlayingMetadata({ isrc: isrc ?? '' } as unknown as Parameters<
    typeof TrackPlayer.updateNowPlayingMetadata
  >[0]).catch(() => {
    // Nothing is loaded yet, or this build predates the patch. Either way the
    // feature simply stays off.
  });
}
