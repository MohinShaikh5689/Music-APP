import { artworkUrl, FULL_ART_PX } from './artwork';
import type { TrackSummary } from './music';

/**
 * Covers to choose from for a playlist, for someone without a link to hand.
 *
 * Deezer's public playlist search needs no key and no account - which matters
 * here, because the app has no server of its own and no storage bucket, so a
 * cover can only ever be a URL it saves. What comes back are covers made for
 * playlists of the same name, at an address that stays put.
 *
 * LoremFlickr did this before and now answers 401 to everything. Tried and not
 * used: Pollinations draws a picture to order but allows one every 45 seconds
 * and draws it again on every load, and Openverse's photos rarely had anything
 * to do with the name.
 */
const SEARCH = 'https://api.deezer.com/search/playlist';
const TIMEOUT_MS = 8000;
const PAGE = 50;
/** More than this is a long way to scroll for a cover. */
const MAX_COVERS = 24;
/** Fewer than this and a looser search is tried as well. */
const ENOUGH = 8;
/** Covers of the playlist's own songs, offered ahead of the search. */
const MAX_FROM_SONGS = 4;

/** Words that say nothing about what a playlist sounds like. */
const STOP_WORDS = new Set([
  'a', 'an', 'and', 'for', 'from', 'in', 'my', 'of', 'on', 'the', 'to', 'with',
  'mix', 'playlist', 'songs', 'song', 'music', 'vol', 'part',
]);

/**
 * The searches to make, the most specific first: the name as written, then
 * what is left without the filler, then something any playlist could wear.
 * Letters of every script are kept, so a name in Hindi is still a search.
 */
function queries(name: string): string[] {
  const words = name
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const telling = words.filter((word) => !STOP_WORDS.has(word) && !/^\d+$/.test(word));
  return [...new Set([words.join(' '), telling.join(' '), telling[0] ?? '', 'good vibes'])].filter(
    Boolean
  );
}

/** What one search returned, best first, leaving out playlists with no picture. */
async function search(query: string): Promise<string[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${SEARCH}?q=${encodeURIComponent(query)}&limit=${PAGE}`, {
      signal: controller.signal,
    });
    if (!response.ok) return [];
    const found: any[] = (await response.json())?.data ?? [];
    const usable = found.filter(
      (item) =>
        typeof item?.picture_xl === 'string' &&
        // No picture leaves the hash out of the address, giving "/playlist//".
        !/\/(playlist|cover)\/\//.test(item.picture_xl)
    );
    // Chosen by someone ahead of the four-up collage Deezer makes by itself.
    const chosen = usable.filter((item) => item.picture_type === 'playlist');
    const collages = usable.filter((item) => item.picture_type !== 'playlist');
    return [...chosen, ...collages].map((item) => item.picture_xl);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/** Covers to pick from, as image links ready to be saved. */
export async function suggestCovers(
  name: string,
  songs: readonly TrackSummary[] = []
): Promise<string[]> {
  const fromSongs = [
    ...new Set(
      songs
        .map((song) => artworkUrl(song.thumbnailUrl, FULL_ART_PX))
        .filter((url): url is string => !!url)
    ),
  ].slice(0, MAX_FROM_SONGS);

  const found = new Set<string>();
  for (const query of queries(name)) {
    for (const url of await search(query)) found.add(url);
    if (found.size >= ENOUGH) break;
  }
  const covers = [...fromSongs, ...found].slice(0, MAX_COVERS);
  if (!covers.length) throw new Error('Could not find a cover for that name');
  return covers;
}
