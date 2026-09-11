import { Platform } from 'react-native';
import TrackPlayer from 'react-native-track-player';

import { hasHapticTrackWithin, MusicHaptics } from '../../modules/music-haptics';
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
 * a rate-limit status. Measured against it: seven requests in ten come back
 * busy, at one request a second, which is its own published limit. So the
 * retries are the feature, not the edge case - and they are patient, because
 * a song plays for minutes and nothing is waiting on the answer.
 */
const RETRY_DELAYS_MS = [800, 2000, 4500, 9000];
/** How long one request may take before it is abandoned. */
const SEARCH_TIMEOUT_MS = 8000;
/** The most one song's search may take across all its attempts. */
const SEARCH_BUDGET_MS = 22_000;
/** Enough results to reach past the duplicate recordings with no codes on them. */
const SEARCH_LIMIT = 25;
/** How far a candidate's length may sit from the song's, in seconds. */
const DURATION_TOLERANCE_SEC = 4;
/**
 * How many pressings to ask iOS about. Generous, because they are asked
 * together and one of them is the point: a song can carry a dozen codes across
 * its releases, and only the one Apple's catalogue uses has haptics attached.
 */
const MAX_HAPTIC_PROBES = 16;
/** How long to wait for one of those answers before taking silence as a no. */
const HAPTIC_PROBE_TIMEOUT_MS = 4000;

/**
 * Bumped whenever the matching changes, which throws away every answer the old
 * rules produced. Misses are remembered as firmly as hits, so a song that came
 * back empty under a query that could not have worked would otherwise never be
 * looked up again.
 */
const CACHE_PREFIX = 'isrc.v4.';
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

/**
 * The titles worth searching for, in order.
 *
 * YouTube Music pairs a title with its romanised or translated form and joins
 * them with a dash - "新時代 - New Genesis", "唱 - Show". The register files the
 * recording under one or the other, never the pair, so searching the whole
 * string finds nothing at all. Measured: the pair returns no results, while
 * the Japanese half alone returns fifteen and matches the duration exactly.
 */
function titleCandidates(title: string): string[] {
  const base = searchTitle(title);
  if (!base) return [];
  const halves = base.split(/\s+[-\u2013\u2014]\s+/).map((half) => half.trim());
  // Only a clean two-part split: a title that genuinely contains dashes is not
  // two names for one song.
  const parts = halves.length === 2 && halves.every(Boolean) ? halves : [];
  return [...new Set([base, ...parts])];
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

/** Thrown when the song moved on, so the caller can leave quietly. */
class StaleLookup extends Error {}

async function search(query: string, isStale: () => boolean): Promise<Recording[]> {
  const url = `${ENDPOINT}?query=${encodeURIComponent(query)}&fmt=json&limit=${SEARCH_LIMIT}`;
  // A ceiling on the whole attempt, not just each request. Retries and their
  // waits could otherwise add up to most of a minute, by which point the song
  // is half over and an answer has stopped being useful.
  const deadline = Date.now() + SEARCH_BUDGET_MS;
  for (let attempt = 0; ; attempt += 1) {
    if (isStale()) throw new StaleLookup();
    const response = await fetchWithin(url, SEARCH_TIMEOUT_MS);
    if (response?.ok) {
      const body = (await response.json()) as { recordings?: Recording[] };
      return body.recordings ?? [];
    }
    // A server too busy to look, or too slow to answer, is not the same as a
    // song with no entry - and the difference decides whether the answer is
    // worth remembering. So these are thrown, not answered with nothing.
    const retryable = !response || response.status === 503;
    if (!retryable) throw new Error(`MusicBrainz answered ${response.status}`);
    if (attempt >= RETRY_DELAYS_MS.length || Date.now() > deadline) {
      throw new Error(response ? 'MusicBrainz stayed busy' : 'MusicBrainz did not answer in time');
    }
    await delay(RETRY_DELAYS_MS[attempt]);
    // Waiting out a busy server is worth it for the song playing, and worth
    // nothing for one skipped past thirty seconds ago - which used to hold the
    // queue behind it and leave the current song stuck on "identifying".
    if (isStale()) throw new StaleLookup();
  }
}

/**
 * A request that gives up.
 *
 * `fetch` waits forever by default, and both of these services are ones this
 * app merely hopes to hear from. A hung request used to hold the whole queue
 * behind it, which is how a song could reach its second verse before the
 * phone knew what it was.
 */
async function fetchWithin(url: string, timeoutMs: number): Promise<Response | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: controller.signal,
    });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The recording the song actually is, split by how sure we are.
 *
 * Length first, because a title and artist match is satisfied just as well by
 * a remix as by the record. Only entries carrying a code are considered - the
 * register holds many duplicate recordings and the codes sit on one of them.
 */
function bestMatch(
  recordings: Recording[],
  durationSeconds?: number
): { fitting: string[]; rest: string[] } {
  const coded = recordings.filter((recording) => recording.isrcs?.length);
  if (!coded.length) return { fitting: [], rest: [] };
  if (!durationSeconds) {
    return { fitting: coded.flatMap((recording) => recording.isrcs!), rest: [] };
  }

  const distance = (recording: Recording) =>
    recording.length == null ? Infinity : Math.abs(recording.length / 1000 - durationSeconds);
  // Closest length first, and the server's own confidence to break a tie.
  // Sorted rather than searched: several pressings sit within any tolerance and
  // come back in a different order between identical searches, which had the
  // same song answering with a different code on a second look.
  const ranked = [...coded].sort((a, b) => {
    const byLength = distance(a) - distance(b);
    return byLength !== 0 ? byLength : (b.score ?? 0) - (a.score ?? 0);
  });

  // Split rather than filtered. Within the tolerance is what we are willing to
  // publish on our own judgement - a code for a different cut of the song is
  // worse than none, and its haptics would drift against this audio. Outside
  // it is only worth publishing if iOS says it holds haptics for it.
  return {
    fitting: ranked.filter((r) => distance(r) <= DURATION_TOLERANCE_SEC).flatMap((r) => r.isrcs!),
    rest: ranked.filter((r) => distance(r) > DURATION_TOLERANCE_SEC).flatMap((r) => r.isrcs!),
  };
}

export interface IsrcLookup {
  /** The code to publish now: the closest pressing by length, or null. */
  best: string | null;
  /** Every coded pressing found, closest first, for probing afterwards. */
  candidates: string[];
}

export async function getIsrc(
  track: TrackSummary,
  /** True once this lookup's song is no longer the one playing. */
  isStale: () => boolean = () => false
): Promise<IsrcLookup> {
  const nothing: IsrcLookup = { best: null, candidates: [] };
  if (!track?.videoId) return nothing;
  const key = `${CACHE_PREFIX}${track.videoId}`;
  const cached = localStore.get(key);
  if (cached) return cached === MISS ? nothing : { best: cached, candidates: [cached] };

  const artist = searchArtist(track.artist ?? '');
  const titles = titleCandidates(track.title ?? '');
  if (!titles.length) return nothing;

  let found: IsrcLookup = nothing;
  try {
    for (const title of titles) {
      const query = artist ? `recording:"${title}" AND artist:"${artist}"` : `recording:"${title}"`;
      const recordings = await enqueue(() => search(query, isStale));
      const { fitting, rest } = bestMatch(recordings, track.durationSeconds);
      // The numbers that explain a miss: whether the register knew the song at
      // all, and how many of its entries survived the length check.
      console.log(
        `ISRC ${query} (${track.durationSeconds ?? '?'}s) -> ${recordings.length} results,` +
          ` ${fitting.length} fitting, ${rest.length} other coded`
      );
      if (!fitting.length && !rest.length) continue;
      found = { best: fitting[0] ?? null, candidates: [...fitting, ...rest] };
      if (found.best) break;
    }
  } catch (err) {
    // A song skipped past is not a failure and not worth a word.
    if (err instanceof StaleLookup) return nothing;
    // A lookup that could not be made is not a miss either: leave it uncached
    // so the next play tries again rather than remembering a network problem
    // forever. Logged, because this path used to say nothing at all, and "no
    // code" for a reachable reason looks identical to one for an unreachable.
    console.warn('ISRC lookup could not be made:', err);
    return nothing;
  }
  try {
    localStore.set(key, found.best ?? MISS);
  } catch {
    // Remembering is an optimisation, not the result.
  }
  return found;
}

/**
 * Asks iOS which of the pressings it holds haptics for, and returns that one.
 *
 * Run after a code has already been published, never before. A "yes" is worth
 * having - it is a firmer statement about which recording this is than a
 * length ever was - but a "no" has been observed on a device that then played
 * haptics anyway, so waiting on these answers before publishing anything only
 * delayed the phone starting to tap.
 */
async function probeForHaptics(candidates: string[]): Promise<string | null> {
  if (!MusicHaptics?.isSupported() || !MusicHaptics.isActive()) return null;
  const probes = candidates.slice(0, MAX_HAPTIC_PROBES);
  if (!probes.length) return null;
  // Asked all at once: the answers are independent, and a deadline each in
  // series is most of a minute.
  const answers = await Promise.all(
    probes.map((candidate) => hasHapticTrackWithin(candidate, HAPTIC_PROBE_TIMEOUT_MS))
  );
  const found = answers.findIndex(Boolean);
  if (found < 0) return null;
  console.log(`Haptic probe picked ${probes[found]} of ${probes.length}`);
  return probes[found];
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
 * Whether the lookup for the song playing has finished, however it finished.
 *
 * Null on its own cannot say: it is both "not looked up yet" and "looked up
 * and not found", and anything reporting to the listener has to tell those
 * apart.
 */
let settled = false;

export function isrcSettled(): boolean {
  return settled;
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
  settled = false;
  const stale = () => track.videoId !== currentVideoId;
  getIsrc(track, stale)
    .then(async ({ best, candidates }) => {
      // The song may have moved on while the register was being asked.
      if (stale()) return;
      settled = true;
      announce(best);
      // Only then, and only to improve on it. The phone can be tapping along
      // to the first answer while this one is still being asked.
      if (candidates.length < 2) return;
      const preferred = await probeForHaptics(candidates);
      if (!preferred || stale() || preferred === currentIsrc) return;
      announce(preferred);
    })
    .catch((err) => {
      if (stale()) return;
      settled = true;
      console.warn('ISRC lookup failed', err);
      listeners.forEach((listener) => listener());
    });
}

/**
 * Puts the code back on the Now Playing item after the player has loaded a
 * track.
 *
 * Loading resets the player, and the reset takes the Now Playing item with it.
 * A code written before that - which is what a cached lookup does, since it
 * answers before the track has even been fetched - lands on the song going out
 * and is gone by the time the new one plays, leaving the system nothing to
 * match on. So it is written again once there is something for it to describe.
 */
export function republishNowPlayingIsrc(): void {
  publishToNowPlaying(currentIsrc);
}

/** Publishes a code and tells everything watching. */
function announce(isrc: string | null): void {
  if (isrc !== currentIsrc) {
    currentIsrc = isrc;
    publishToNowPlaying(isrc);
  }
  // Said either way: a lookup that settled on nothing is a different thing to
  // one that has not answered yet, and the interface draws them differently.
  listeners.forEach((listener) => listener());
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
  >[0])
    .then(() => console.log(`Now Playing ISRC set to ${isrc ?? '(cleared)'}`))
    .catch((err) => {
      // Nothing loaded yet, or a build without the patch. Logged rather than
      // swallowed: silence here is indistinguishable from the feature simply
      // having nothing to say, which is what made this hard to place.
      console.warn('Could not set the Now Playing ISRC', err);
    });
}
