import type { ExplorePage, ExploreShelf } from './innertube/explore-parse';
// Web: no Hermes/eval problem (the browser already has a real JS engine),
// but browser CORS rules apply, so search/stream-resolution goes through
// the backend server, which also proxies the audio bytes (see server/).
export {
  searchTracks,
  searchTracks as searchSongs,
  searchArtists,
  getSearchSuggestions,
  getArtist,
  getHomeFeed,
  getYouTubePlaylist,
  getYouTubePlaylistTracks,
  getAlbumTracks,
  getTrackArtist,
  resolveStream,
  fetchLyrics,
} from './api';
export type {
  TrackSummary,
  ArtistSummary,
  AlbumSummary,
  ArtistDetail,
  HomeItem,
  HomeShelf,
  StreamResolution,
} from './api';
/**
 * The web build's backend has no radio endpoint, so a queue there simply ends.
 * Declared rather than left out so the player can be written once.
 */
export async function getRadioTracks(_videoId: string) {
  return [];
}
export type { Lyrics, SyncedLine } from './lyrics';

export type {
  ExplorePage,
  ExploreShelf,
  MoodCategory,
  MoodSection,
} from './innertube/explore-parse';

/** The web build's backend has no Explore; the tab says so rather than failing. */
export async function getExplore(): Promise<ExplorePage> {
  return { shelves: [], moods: [] };
}

export function cachedExplore(): ExplorePage | null {
  return null;
}

export async function getMoodPage(_browseId: string, _params?: string): Promise<ExploreShelf[]> {
  return [];
}
