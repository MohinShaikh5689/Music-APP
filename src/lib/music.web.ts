// Web: no Hermes/eval problem (the browser already has a real JS engine),
// but browser CORS rules apply, so search/stream-resolution goes through
// the backend server, which also proxies the audio bytes (see server/).
export {
  searchTracks,
  searchArtists,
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
export type { Lyrics, SyncedLine } from './lyrics';
