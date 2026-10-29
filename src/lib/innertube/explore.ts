import { YTNodes } from 'youtubei.js';

import { localStore } from '../local-store';
import { getClient } from './client';
import {
  parseMoodCategories,
  parseShelves,
  type ExplorePage,
  type ExploreShelf,
} from './explore-parse';

export type { ExplorePage, ExploreShelf, MoodCategory, MoodSection } from './explore-parse';

/** A YouTube Music browse page, raw. */
async function browse(browseId: string, params?: string): Promise<any> {
  const yt = await getClient();
  const endpoint = new YTNodes.NavigationEndpoint({ browseEndpoint: { browseId, params } });
  const response = await endpoint.call(yt.actions, { client: 'YTMUSIC' });
  return (response as { data?: unknown }).data;
}

const CACHE_KEY = 'explore.page.v1';

function cached(): ExplorePage | null {
  try {
    const raw = localStore.get(CACHE_KEY);
    return raw ? (JSON.parse(raw) as ExplorePage) : null;
  } catch {
    return null;
  }
}

/**
 * The Explore tab: what is trending, the charts, and YouTube Music's moods
 * and genres, the same sources BitChord's Explore reads.
 *
 * Each part is asked for on its own, and any that fails is left out: the
 * moods page is not served everywhere, and a missing one should cost its own
 * grid rather than the whole tab. The last answer is kept, so the tab opens
 * with something on it offline.
 */
export async function getExplore(): Promise<ExplorePage> {
  const [explore, charts, moods] = await Promise.allSettled([
    browse('FEmusic_explore').then(parseShelves),
    browse('FEmusic_charts').then(parseShelves),
    browse('FEmusic_moods_and_genres').then(parseMoodCategories),
  ]);
  const shelves = [
    ...(explore.status === 'fulfilled' ? explore.value : []),
    ...(charts.status === 'fulfilled' ? charts.value : []),
  ];
  const page: ExplorePage = {
    shelves,
    moods: moods.status === 'fulfilled' ? moods.value : [],
  };
  if (!shelves.length && !page.moods.length) {
    const last = cached();
    if (last) return last;
    const reason = explore.status === 'rejected' ? explore.reason : null;
    throw reason instanceof Error ? reason : new Error('Explore is not available right now');
  }
  try {
    localStore.set(CACHE_KEY, JSON.stringify(page));
  } catch {
    // Only the offline copy is lost.
  }
  return page;
}

/** The last Explore page, for drawing something before the network answers. */
export function cachedExplore(): ExplorePage | null {
  return cached();
}

/** One mood or genre's page: its playlists, grouped as YouTube groups them. */
export async function getMoodPage(browseId: string, params?: string): Promise<ExploreShelf[]> {
  return parseShelves(await browse(browseId, params));
}
