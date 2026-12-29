import type { ArtistSummary, HomeItem, TrackSummary } from './music';

/**
 * Readers for YouTube Music's raw browse responses, for the Explore page.
 *
 * Raw rather than youtubei.js's parsed pages: its Explore class reads only the
 * shape YouTube used when it was written, and the categories page has no class
 * at all. These walk the renderers by name and skip anything they do not know,
 * so a shelf YouTube adds later is left out rather than breaking the page.
 * Pure functions over JSON, so they can be tested away from the phone.
 */

/** A mood or genre, as a coloured card on the Explore page. */
export interface MoodCategory {
  title: string;
  browseId: string;
  params?: string;
  /** YouTube's own colour for it, as #rrggbb. */
  colour?: string;
}

export interface MoodSection {
  title: string;
  items: MoodCategory[];
}

/** A shelf on Explore or a category page: cards, songs, or artists. */
export type ExploreShelf =
  | { kind: 'cards'; title: string; items: HomeItem[] }
  | { kind: 'songs'; title: string; items: TrackSummary[] }
  | { kind: 'artists'; title: string; items: ArtistSummary[] };

/** Everything on the Explore tab. */
export interface ExplorePage {
  shelves: ExploreShelf[];
  moods: MoodSection[];
}

const text = (node: any): string =>
  (node?.runs ?? []).map((run: any) => run?.text ?? '').join('') || (node?.simpleText ?? '');

function thumbnailOf(node: any): string | undefined {
  const list =
    node?.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails ??
    node?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails ??
    [];
  if (!Array.isArray(list) || !list.length) return undefined;
  return [...list].sort((a, b) => (b?.width ?? 0) - (a?.width ?? 0))[0]?.url;
}

const pageTypeOf = (endpoint: any): string | undefined =>
  endpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig
    ?.pageType;

function sectionsOf(raw: any): any[] {
  return (
    raw?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
      ?.sectionListRenderer?.contents ?? []
  );
}

function shelfTitle(shelf: any): string {
  return (
    text(shelf?.header?.musicCarouselShelfBasicHeaderRenderer?.title) ||
    text(shelf?.header?.gridHeaderRenderer?.title) ||
    text(shelf?.title) ||
    ''
  );
}

/** ARGB as YouTube sends it (a decimal string or number) to #rrggbb. */
function colourOf(value: unknown): string | undefined {
  if (value == null) return undefined;
  const n = Number(value);
  if (!Number.isFinite(n)) return undefined;
  return `#${(n & 0xffffff).toString(16).padStart(6, '0')}`;
}

export function parseMoodCategories(raw: any): MoodSection[] {
  const sections: MoodSection[] = [];
  for (const section of sectionsOf(raw)) {
    const grid = section?.gridRenderer;
    if (!grid) continue;
    const title = shelfTitle(grid);
    const items: MoodCategory[] = [];
    for (const item of grid.items ?? []) {
      const button = item?.musicNavigationButtonRenderer;
      const endpoint =
        button?.clickCommand?.browseEndpoint ?? button?.navigationEndpoint?.browseEndpoint;
      const label = text(button?.buttonText);
      if (!endpoint?.browseId || !label) continue;
      items.push({
        title: label,
        browseId: endpoint.browseId,
        params: endpoint.params,
        colour: colourOf(button?.solid?.leftStripeColor),
      });
    }
    // "For you" is a personal shortcut list, empty without an account.
    if (items.length && title.toLowerCase() !== 'for you') sections.push({ title, items });
  }
  return sections;
}

function twoRowToCard(node: any): HomeItem | ArtistSummary | null {
  const endpoint = node?.navigationEndpoint;
  const browseId: string | undefined = endpoint?.browseEndpoint?.browseId;
  const title = text(node?.title);
  if (!browseId || !title) return null;
  const subtitle = text(node?.subtitle) || undefined;
  const thumbnailUrl = thumbnailOf(node);
  const pageType = pageTypeOf(endpoint);
  if (pageType === 'MUSIC_PAGE_TYPE_ARTIST' || browseId.startsWith('UC')) {
    return { id: browseId, name: title, subtitle, thumbnailUrl } satisfies ArtistSummary;
  }
  if (pageType === 'MUSIC_PAGE_TYPE_ALBUM' || browseId.startsWith('MPRE')) {
    return { id: browseId, kind: 'album', title, subtitle, thumbnailUrl } satisfies HomeItem;
  }
  if (pageType === 'MUSIC_PAGE_TYPE_PLAYLIST' || browseId.startsWith('VL')) {
    return {
      id: browseId.startsWith('VL') ? browseId.slice(2) : browseId,
      kind: 'playlist',
      title,
      subtitle,
      thumbnailUrl,
    } satisfies HomeItem;
  }
  return null;
}

function listItemToTrack(node: any): TrackSummary | null {
  const columns = node?.flexColumns ?? [];
  const titleRuns = columns[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? [];
  const metaRuns = columns[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? [];
  const videoId: string | undefined =
    node?.playlistItemData?.videoId ??
    titleRuns[0]?.navigationEndpoint?.watchEndpoint?.videoId ??
    node?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
      ?.playNavigationEndpoint?.watchEndpoint?.videoId;
  const title = titleRuns.map((run: any) => run.text).join('');
  if (!videoId || !title) return null;
  const artistRun = metaRuns.find(
    (run: any) => pageTypeOf(run?.navigationEndpoint) === 'MUSIC_PAGE_TYPE_ARTIST'
  );
  return {
    videoId,
    title,
    artist: artistRun?.text ?? metaRuns[0]?.text ?? 'Unknown artist',
    artistId: artistRun?.navigationEndpoint?.browseEndpoint?.browseId,
    thumbnailUrl: thumbnailOf(node),
  };
}

function twoRowToTrack(node: any): TrackSummary | null {
  const videoId: string | undefined = node?.navigationEndpoint?.watchEndpoint?.videoId;
  const title = text(node?.title);
  if (!videoId || !title) return null;
  const runs = node?.subtitle?.runs ?? [];
  const artistRun = runs.find(
    (run: any) => pageTypeOf(run?.navigationEndpoint) === 'MUSIC_PAGE_TYPE_ARTIST'
  );
  return {
    videoId,
    title,
    artist: artistRun?.text ?? runs[0]?.text ?? 'Unknown artist',
    artistId: artistRun?.navigationEndpoint?.browseEndpoint?.browseId,
    thumbnailUrl: thumbnailOf(node),
  };
}

/** A chart row for an artist, such as "Top artists". */
function listItemToArtist(node: any): ArtistSummary | null {
  const endpoint = node?.navigationEndpoint;
  const id: string | undefined = endpoint?.browseEndpoint?.browseId;
  if (!id || (pageTypeOf(endpoint) !== 'MUSIC_PAGE_TYPE_ARTIST' && !id.startsWith('UC'))) return null;
  const columns = node?.flexColumns ?? [];
  const name = text(columns[0]?.musicResponsiveListItemFlexColumnRenderer?.text);
  if (!name) return null;
  return {
    id,
    name,
    subtitle: text(columns[1]?.musicResponsiveListItemFlexColumnRenderer?.text) || undefined,
    thumbnailUrl: thumbnailOf(node),
  };
}

/** Every shelf on a browse page that holds something this app can open. */
export function parseShelves(raw: any): ExploreShelf[] {
  const shelves: ExploreShelf[] = [];
  for (const section of sectionsOf(raw)) {
    const shelf = section?.musicCarouselShelfRenderer ?? section?.gridRenderer ?? section?.musicShelfRenderer;
    if (!shelf) continue;
    const title = shelfTitle(shelf);
    const nodes: any[] = shelf.contents ?? shelf.items ?? [];
    const cards: HomeItem[] = [];
    const artists: ArtistSummary[] = [];
    const songs: TrackSummary[] = [];
    for (const node of nodes) {
      const twoRow = node?.musicTwoRowItemRenderer;
      const listItem = node?.musicResponsiveListItemRenderer;
      if (twoRow) {
        const song = twoRowToTrack(twoRow);
        if (song) {
          songs.push(song);
          continue;
        }
        const card = twoRowToCard(twoRow);
        if (!card) continue;
        if ('kind' in card) cards.push(card);
        else artists.push(card);
      } else if (listItem) {
        const song = listItemToTrack(listItem);
        if (song) {
          songs.push(song);
          continue;
        }
        const artist = listItemToArtist(listItem);
        if (artist) artists.push(artist);
      }
    }
    // A shelf is drawn as whichever kind it mostly is; mixed leftovers are
    // dropped rather than drawn as the wrong kind of card.
    const most = Math.max(cards.length, artists.length, songs.length);
    if (!most || !title) continue;
    if (most === cards.length) shelves.push({ kind: 'cards', title, items: cards });
    else if (most === songs.length) shelves.push({ kind: 'songs', title, items: songs });
    else shelves.push({ kind: 'artists', title, items: artists });
  }
  return shelves;
}
