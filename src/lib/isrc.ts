import { Platform } from 'react-native';
import TrackPlayer from 'react-native-track-player';

import { MusicHaptics } from '../../modules/music-haptics';
import { localStore } from './local-store';
import type { TrackSummary } from './music';
import { searchRecordings as searchSpotify, spotifySearchStatus } from './spotify';

/**
 * The ISRC for a recording: the code the industry identifies one specific
 * recording by, the same on every service that carries it.
 *
 * YouTube does not publish it, so it is looked up by matching the song against
 * someone who does. The match is made on title, artist and length together: a
 * single title can cover the album cut, a radio edit and a sped-up version,
 * and those are different recordings with different codes, so length is what
 * tells them apart.
 *
 * Two registers, asked in that order:
 *
 *  - Spotify, when its keys have been set for the playlist import. It puts the
 *    code on every track it has, answers in one round trip with no per-second
 *    limit to queue behind, and its codes come from the same label delivery
 *    Apple's do - which is the one that matters, since it is Apple deciding
 *    whether it holds haptics for a code.
 *  - MusicBrainz, which needs no key at all and so is the one that is always
 *    there. It asks to be called once a second and sheds load with a 503 when
 *    it is busy, which is what makes it the second question rather than the
 *    first. It is also the broader of the two for old and obscure pressings.
 *
 * Neither is trusted over the other about *which* pressing this is: both go
 * through the same length check, and whatever neither could settle is offered
 * to iOS to choose between.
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
/**
 * How many pressings to ask the register for. The server's maximum, and the
 * request costs the same at either end of it. It only bites on the widened
 * search below, which is the one that returns dozens of rows.
 */
const SEARCH_LIMIT = 100;
/**
 * Below this many codes, the search is tried again without the artist.
 *
 * Naming the artist is what keeps a search honest, and it is also what starves
 * it. Measured against the register: "Bling-Bang-Bang-Born" credited to Creepy
 * Nuts matches six recordings carrying two codes between them, both of which
 * Apple answered "no" to. The same title with no artist named matches
 * forty-three recordings carrying eleven codes - the soundtrack pressings, the
 * regional releases and the compilations, all of them the same performance,
 * none of them credited in a way the artist filter would accept.
 */
const WIDEN_BELOW_CANDIDATES = 4;
/** How far a candidate's length may sit from the song's, in seconds. */
const DURATION_TOLERANCE_SEC = 4;
/** How long to wait for one of those answers before taking silence as a no. */

/**
 * Bumped whenever the matching changes, which throws away every answer the old
 * rules produced. Misses are remembered as firmly as hits, so a song that came
 * back empty under a query that could not have worked would otherwise never be
 * looked up again.
 */
const CACHE_PREFIX = 'isrc.v7.';
/**
 * What is remembered about one song.
 *
 * The whole answer, not just the code that was published. The candidates are
 * the point: the published code is only the closest pressing by length, and it
 * is routinely one Apple holds no haptics for, in which case the right code is
 * one of the others. Storing the winner alone meant a song looked up once
 * could never be probed again - it came back from the cache with a single
 * candidate, which was the one already known not to work. Measured on a
 * device: Ado's 踊 found its haptic code on the first play and lost it on
 * every play after.
 */
interface CacheEntry {
  /** The code to publish. Null is a remembered miss. */
  b: string | null;
  /** Every coded pressing found, closest first. */
  c: string[];
  /** Whether Spotify was among the registers asked. */
  s: boolean;
  /**
   * Whether the phone was felt to tap along to this code.
   *
   * The strongest thing that can be known about a recording here, and the only
   * one that does not come from asking. Once it is set the code is settled and
   * nothing asks again - see the note on the availability check.
   */
  v?: boolean;
}

/**
 * How long to give iOS to start tapping before trying the next code.
 *
 * Long enough that a haptic track has time to be fetched and begin, short
 * enough that a walk through a handful of codes finishes inside a song.
 */
const HAPTIC_SETTLE_MS = 9000;
/** How many codes to walk through before accepting that a song has none. */
const MAX_HAPTIC_WALK = 6;

/**
 * How many of the other pressings to keep.
 *
 * Nothing reads them today - see the note on the availability check - but they
 * are what a "try the next code" control would need, and they are the only
 * record of what the search actually turned up.
 */
const MAX_CACHED_CANDIDATES = 32;

function readCache(key: string): CacheEntry | null {
  const raw = localStore.get(key);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      b: typeof parsed.b === 'string' ? parsed.b : null,
      c: Array.isArray(parsed.c) ? parsed.c.filter((x: unknown) => typeof x === 'string') : [],
      s: !!parsed.s,
      v: !!parsed.v,
    };
  } catch {
    // Anything unreadable is treated as never having been asked.
    return null;
  }
}

function writeCache(key: string, entry: CacheEntry): void {
  try {
    localStore.set(key, JSON.stringify({ ...entry, c: entry.c.slice(0, MAX_CACHED_CANDIDATES) }));
  } catch {
    // Remembering is an optimisation, not the result.
  }
}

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
  /** True when this code has been felt to work, so there is nothing left to ask. */
  confirmed?: boolean;
  /**
   * True when a search that was meant to run could not be made.
   *
   * The difference between "this song has no code" and "we did not manage to
   * ask", which decides whether the answer is worth remembering. A busy server
   * had a song with four codes in the register remembered as unidentifiable.
   */
  partial?: boolean;
}

/** So the "no keys" note is a line in the log, not a line per song. */
let skipReported = false;

/**
 * Spotify's answer, or nothing at all.
 *
 * Nothing is what a missing key, a refused app, an unreachable service or an
 * unknown song all look like from here, and that is deliberate: this source is
 * an optimisation over the one that is always available, so there is no
 * failure of it worth interrupting a lookup for. The reason is logged and the
 * other register is asked.
 */
async function fromSpotify(
  track: TrackSummary,
  titles: string[],
  artist: string,
  isStale: () => boolean
): Promise<IsrcLookup> {
  const nothing: IsrcLookup = { best: null, candidates: [] };
  const status = spotifySearchStatus();
  if (status !== 'ready') {
    // Said once, not once a song. A source that is not there is a standing
    // condition rather than news, but it has to be said at all: without this
    // the fast register being skipped entirely looks exactly like it having
    // nothing to say about the song.
    if (!skipReported) {
      skipReported = true;
      console.log(
        status === 'no-keys'
          ? 'ISRC spotify skipped: no Spotify keys set (Library > Import > Spotify keys)'
          : 'ISRC spotify skipped: Spotify refused this app'
      );
    }
    return nothing;
  }

  let found = nothing;
  for (const title of titles) {
    if (isStale()) throw new StaleLookup();
    let results;
    try {
      results = await searchSpotify(title, artist);
    } catch (err) {
      console.warn('Spotify could not be asked for an ISRC:', err);
      return found;
    }
    if (!results.length) {
      console.log(`ISRC spotify "${title}" ${artist ? `by "${artist}" ` : ''}-> 0 results`);
      continue;
    }
    // Folded into the shape the length check already works in. Popularity
    // stands in for the server's confidence: between two pressings of exactly
    // the same length it is the better guess at which one this actually is.
    const recordings: Recording[] = results.map((result) => ({
      id: result.isrc,
      score: result.popularity,
      length: result.durationMs,
      isrcs: [result.isrc],
    }));
    const { fitting, rest } = bestMatch(recordings, track.durationSeconds);
    console.log(
      `ISRC spotify "${title}" ${artist ? `by "${artist}" ` : ''}(${track.durationSeconds ?? '?'}s)` +
        ` -> ${results.length} results, ${fitting.length} fitting, ${rest.length} other coded`
    );
    if (!fitting.length && !rest.length) continue;
    found = { best: fitting[0] ?? null, candidates: [...fitting, ...rest] };
    if (found.best) break;
  }
  return found;
}

/** The register that is always there, asked one title at a time. */
async function fromMusicBrainz(
  track: TrackSummary,
  titles: string[],
  artist: string,
  isStale: () => boolean
): Promise<IsrcLookup> {
  let found: IsrcLookup = { best: null, candidates: [] };
  /** The wording the register actually recognised, for the widened search. */
  let matched: string | null = null;
  for (const title of titles) {
    const query = artist ? `recording:"${title}" AND artist:"${artist}"` : `recording:"${title}"`;
    const { fitting, rest } = await ask(query, track, isStale);
    if (!fitting.length && !rest.length) continue;
    matched = title;
    found = { best: fitting[0] ?? null, candidates: [...fitting, ...rest] };
    if (found.best) break;
  }

  // Too few codes to have really asked the question. One more search, with the
  // artist dropped, purely to give iOS more to be asked about.
  if (artist && found.candidates.length < WIDEN_BELOW_CANDIDATES) {
    // The title that already matched, not the first one written down. Searching
    // the pair again is a request spent on a wording the register has just said
    // it does not hold - which is precisely why the artist search fell through
    // to the second wording in the first place.
    await widen(matched ? [matched] : titles, track, isStale)
      .then((extra) => {
        if (!extra.length) return;
        // Never promoted to the published code, however well it fits. With no
        // artist named, a length match is a much weaker claim - it can as
        // easily be a different song of the same length - and a wrong code has
        // the phone tapping out a record nobody is playing. These are offered
        // to iOS and published only if iOS says it holds haptics for one,
        // which is a statement about this exact recording that no length check
        // can make.
        found = { best: found.best, candidates: [...new Set([...found.candidates, ...extra])] };
      })
      .catch((err) => {
        // Never at the cost of the answer it was trying to improve on. A busy
        // server threw here and took a perfectly good pair of codes down with
        // it, which left a song that had been identified reported as unknown.
        if (err instanceof StaleLookup) throw err;
        console.warn('Widened ISRC search could not be made:', err);
        found = { ...found, partial: true };
      });
  }
  return found;
}

/** The same titles with the artist dropped, stopping at the first that answers. */
async function widen(
  titles: string[],
  track: TrackSummary,
  isStale: () => boolean
): Promise<string[]> {
  for (const title of titles) {
    const { fitting, rest } = await ask(`recording:"${title}"`, track, isStale);
    if (fitting.length || rest.length) return [...fitting, ...rest];
  }
  return [];
}

/** One search, and the line in the log that explains whatever it did. */
async function ask(
  query: string,
  track: TrackSummary,
  isStale: () => boolean
): Promise<{ fitting: string[]; rest: string[] }> {
  const recordings = await enqueue(() => search(query, isStale));
  const split = bestMatch(recordings, track.durationSeconds);
  // The numbers that explain a miss: whether the register knew the song at
  // all, and how many of its entries survived the length check.
  console.log(
    `ISRC ${query} (${track.durationSeconds ?? '?'}s) -> ${recordings.length} results,` +
      ` ${split.fitting.length} fitting, ${split.rest.length} other coded`
  );
  return split;
}

export async function getIsrc(
  track: TrackSummary,
  /** True once this lookup's song is no longer the one playing. */
  isStale: () => boolean = () => false
): Promise<IsrcLookup> {
  const nothing: IsrcLookup = { best: null, candidates: [] };
  if (!track?.videoId) return nothing;
  const key = `${CACHE_PREFIX}${track.videoId}`;
  const cached = readCache(key);
  // A miss recorded before the Spotify keys were set is worth one more look:
  // the song was not unidentifiable, it was only asked of one register.
  const worthRetrying = cached && !cached.b && !cached.s && spotifySearchStatus() === 'ready';
  if (cached && !worthRetrying) {
    // Said out loud so that every song accounts for itself with one line. A
    // lookup that answers from memory used to print nothing at all, which is
    // indistinguishable in a log from one that never ran.
    console.log(
      `ISRC remembered for ${track.title}: ${cached.b ?? 'nothing'}` +
        `${cached.v ? ' (felt)' : ''}, ${cached.c.length} candidate(s)`
    );
    return { best: cached.b, candidates: cached.c, confirmed: cached.v };
  }

  const artist = searchArtist(track.artist ?? '');
  const titles = titleCandidates(track.title ?? '');
  if (!titles.length) return nothing;

  let found: IsrcLookup = nothing;
  try {
    found = await fromSpotify(track, titles, artist, isStale);
    if (!found.best) {
      // Spotify either had nothing or had nothing of the right length. Either
      // way the slower register gets its turn, and whatever Spotify did find
      // is kept: a code it holds that does not fit the length is still a code
      // iOS can be asked about, once something has been published.
      const spare = found.candidates;
      const fallback = await fromMusicBrainz(track, titles, artist, isStale);
      found = {
        best: fallback.best,
        candidates: [...new Set([...fallback.candidates, ...spare])],
      };
    }
  } catch (err) {
    // A song skipped past is not a failure, but it is worth a word: silence
    // here reads as a lookup that never happened, and the two want telling
    // apart when a song ends up with no code.
    if (err instanceof StaleLookup) {
      console.log(`ISRC lookup for ${track.title} abandoned; the song changed`);
      return nothing;
    }
    // A lookup that could not be made is not a miss either: leave it uncached
    // so the next play tries again rather than remembering a network problem
    // forever. Logged, because this path used to say nothing at all, and "no
    // code" for a reachable reason looks identical to one for an unreachable.
    console.warn('ISRC lookup could not be made:', err);
    return nothing;
  }
  // A miss is only worth remembering if the question was actually put. This
  // song may well be in the register under a search that never got made.
  if (found.best || !found.partial) {
    writeCache(key, {
      b: found.best,
      c: found.candidates,
      s: spotifySearchStatus() === 'ready',
    });
  } else {
    console.log(`ISRC for ${track.title} left unremembered; a search could not be made`);
  }
  return found;
}

/**
 * Records the code iOS said it holds haptics for, as this song's answer.
 *
 * What the probe finds is a firmer statement about which recording this is
 * than the length check that chose the published one, so the next play should
 * start from it rather than rediscovering it. The other candidates stay: they
 * are what made this findable, and a later iOS could hold haptics for a
 * different one.
 */
function rememberChoice(videoId: string, isrc: string, verified = false): void {
  const key = `${CACHE_PREFIX}${videoId}`;
  const entry = readCache(key);
  if (!entry) return;
  if (entry.b === isrc && entry.v === verified) return;
  writeCache(key, {
    ...entry,
    b: isrc,
    // Once felt, never unset by a later guess.
    v: entry.v || verified,
    c: [isrc, ...entry.c.filter((c) => c !== isrc)],
  });
}

/**
 * Records that the phone is tapping along to the code that is published.
 *
 * Called from the system's own status observer, which is the one report in
 * this whole module that is not a guess: iOS says it is playing haptics, and
 * what it is playing them for is the code on the Now Playing item, which is
 * this one. Measured on a device, the availability check has answered "yes"
 * and then "no" about the same code for the same song on different days, so
 * being told by the system that it actually happened outranks everything.
 */
export function noteHapticsPlaying(): void {
  if (!currentVideoId || !currentIsrc) return;
  console.log(`Haptics felt for ${currentIsrc}; settled as this song's code`);
  rememberChoice(currentVideoId, currentIsrc, true);
}

/**
 * Walks the other pressings until the phone taps along to one.
 *
 * A recording carries a code per release and only the one Apple's catalogue
 * uses has haptics attached, so the closest match by length is regularly the
 * wrong one. There is no way to ask which: the availability check answers "no"
 * about codes the phone then happily taps to. But the system does report when
 * it starts playing haptics, and it names the recording when it does, so the
 * working method is to publish a code, wait, and see whether anything happens.
 *
 * Nothing is written down along the way. Only a code that was felt is kept -
 * by the observer, not here - so a song that never settles starts from the
 * closest match again next time rather than from wherever this gave up.
 */
async function walkForHaptics(
  track: TrackSummary,
  candidates: string[],
  isStale: () => boolean
): Promise<void> {
  if (!MusicHaptics?.isSupported() || !MusicHaptics.isActive()) return;
  const walk = candidates.slice(0, MAX_HAPTIC_WALK);
  for (let index = 1; index < walk.length; index += 1) {
    await delay(HAPTIC_SETTLE_MS);
    if (isStale()) return;
    if (wasFelt(track.videoId)) return;
    console.log(`No haptics yet; trying ${walk[index]} (${index + 1} of ${walk.length})`);
    announce(walk[index]);
  }
}

/** Whether the phone has been felt to tap along to this song's published code. */
function wasFelt(videoId: string): boolean {
  return !!readCache(`${CACHE_PREFIX}${videoId}`)?.v;
}

/**
 * Publishes the next code found for the song that is playing.
 *
 * The only way left to reach the other pressings. iOS will not say which of
 * them it holds haptics for - it says no to all of them, including the ones it
 * then taps along to - so the one instrument that works is a hand on the
 * phone. Each press moves to the next code and remembers it, so a song settled
 * this way stays settled.
 *
 * Returns where it landed, or null when there is nothing to move to.
 */
export function tryNextIsrcCandidate(): { isrc: string; position: number; total: number } | null {
  if (!currentVideoId) return null;
  const entry = readCache(`${CACHE_PREFIX}${currentVideoId}`);
  const candidates = entry?.c ?? [];
  if (candidates.length < 2) return null;
  const at = currentIsrc ? candidates.indexOf(currentIsrc) : -1;
  const next = candidates[(at + 1) % candidates.length];
  rememberChoice(currentVideoId, next);
  announce(next);
  console.log(`ISRC moved by hand to ${next}`);
  return {
    isrc: next,
    position: ((at + 1) % candidates.length) + 1,
    total: candidates.length,
  };
}

/** How many codes this song has, so a control can say whether it is worth offering. */
export function countIsrcCandidates(): number {
  if (!currentVideoId) return 0;
  return readCache(`${CACHE_PREFIX}${currentVideoId}`)?.c.length ?? 0;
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
    .then(async ({ best, candidates, confirmed }) => {
      // The song may have moved on while the register was being asked.
      if (stale()) return;
      settled = true;
      announce(best);
      // Nothing to look for, or nothing left to try if it stays silent.
      if (confirmed || !best || candidates.length < 2) return;
      await walkForHaptics(track, candidates, stale);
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
