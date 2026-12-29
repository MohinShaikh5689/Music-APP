// Native: InnerTube runs directly on-device (see src/lib/innertube), so
// every user's requests go out from their own IP - same model as InnerTune.
// See src/lib/music.web.ts for the web build, which has no Hermes-eval
// problem to solve but does have browser CORS to deal with, so it goes
// through the backend server instead.
export {
  searchTracks,
  searchSongs,
  searchArtists,
  getSearchSuggestions,
  getArtist,
  getHomeFeed,
  getYouTubePlaylist,
  getYouTubePlaylistTracks,
  getAlbumTracks,
  getRadioTracks,
  getTrackArtist,
  resolveStream,
  fetchLyrics,
} from './innertube/music';
export type {
  TrackSummary,
  ArtistSummary,
  AlbumSummary,
  ArtistDetail,
  HomeItem,
  HomeShelf,
  StreamResolution,
} from './innertube/music';
export type { Lyrics, SyncedLine } from './lyrics';
export { cachedExplore, getExplore, getMoodPage } from './innertube/explore';
export type { ExplorePage, ExploreShelf, MoodCategory, MoodSection } from './innertube/explore';
