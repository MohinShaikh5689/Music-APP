/**
 * A cover picked from the playlist's name, for someone who does not have a
 * link to hand.
 *
 * LoremFlickr serves a Creative Commons photo matching a keyword, with no key
 * and no account - which matters here, because the app has no server of its
 * own and no storage bucket, so a cover can only ever be a URL it saves. The
 * redirect is followed once and the photo's own address is what gets stored,
 * so the cover does not depend on that service answering again later.
 *
 * Unsplash's keyword endpoint used to be the obvious choice for this and was
 * withdrawn; it answers 503 now. Picsum still works but ignores the keyword,
 * which makes it a random picture rather than one about anything.
 */
const SERVICE = 'https://loremflickr.com';
/** Square, and large enough for the cover on the playlist page. */
const SIZE = 600;

/** Stand-ins for a name that is not about anything, each checked to work. */
const GENERIC = ['concert', 'record', 'stage', 'sound'];

/**
 * Words that say nothing about a playlist and would drag the search towards
 * pictures of paperwork.
 */
const STOP_WORDS = new Set([
  'a', 'an', 'and', 'for', 'from', 'in', 'my', 'of', 'on', 'the', 'to', 'with',
  'mix', 'playlist', 'songs', 'music', 'vol', 'part',
]);

/** What is left of a name once it is something a photo can be about. */
function keywords(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 1 && !STOP_WORDS.has(word) && !/^\d+$/.test(word));
}

/**
 * The searches to try, narrowing as they go.
 *
 * Measured against the service: three words together answer 500 often enough
 * to matter, two usually work, and a tag with nothing behind it redirects to a
 * grey placeholder instead of failing. So ask for the most specific thing
 * first and give ground a word at a time, rather than asking once and calling
 * a placeholder a cover.
 */
function candidates(name: string, nonce: number): string[] {
  const words = keywords(name);
  const queries = [];
  if (words.length >= 2) queries.push(words.slice(0, 2).join(','));
  if (words.length >= 1) queries.push(words[0]);
  // A name that is all stop words, numbers or emoji still deserves a picture.
  // Several of them, rotated, because a tag can be broken on the service's
  // side for every lock - "music" itself answers 500 to everything, which is
  // why the obvious fallback is not the one here.
  const start = Math.abs(nonce) % GENERIC.length;
  queries.push(...GENERIC.map((_word, index) => GENERIC[(start + index) % GENERIC.length]));
  return queries;
}

/** What the service redirects to when the tag matched nothing at all. */
function isPlaceholder(url: string): boolean {
  return url.includes('defaultImage');
}

/**
 * Pins the photo. Without this the same address answers with a different
 * picture every time it is asked, so a saved cover would change on every load.
 */
function lock(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) % 100_000;
}

/**
 * Finds a cover for a playlist name, as the photo's own URL.
 *
 * `nonce` is what makes asking twice give two different pictures, so the
 * button can be pressed again until something fits.
 */
export async function suggestCoverUrl(name: string, nonce = 0): Promise<string> {
  const seed = lock(`${name}#${nonce}`);
  for (const query of candidates(name, nonce)) {
    let resolved: string;
    try {
      const response = await fetch(`${SERVICE}/${SIZE}/${SIZE}/${query}?lock=${seed}`);
      if (!response.ok) continue;
      resolved = response.url;
    } catch {
      // The service being unreachable is worth trying the next query for -
      // and worth failing on if none of them land.
      continue;
    }
    if (!/^https?:\/\//i.test(resolved) || isPlaceholder(resolved)) continue;
    return resolved;
  }
  throw new Error('Could not find a picture for that name');
}
