// Web: no Hermes/eval problem (the browser already has a real JS engine),
// but browser CORS rules apply, so search/stream-resolution goes through
// the backend server, which also proxies the audio bytes (see server/).
export { searchTracks, resolveStream, fetchLyrics } from './api';
export type { TrackSummary, StreamResolution, Lyrics } from './api';
