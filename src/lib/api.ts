import { fetchLrclibLyrics, type Lyrics, type LyricsQuery } from './lyrics';

// Hardcoded per request instead of reading EXPO_PUBLIC_MUSIC_API_URL from
// env. Heads up: this is a free Cloudflare "quick tunnel" URL - it's random
// and dies/changes if the cloudflared process restarts or the dev machine
// sleeps/reboots. When that happens this needs to be updated by hand to
// whatever new URL replaces it.
export const API_BASE_URL = 'https://grip-guidelines-metadata-void.trycloudflare.com';

export interface TrackSummary {
  videoId: string;
  title: string;
  artist: string;
  album?: string;
  durationSeconds?: number;
  thumbnailUrl?: string;
}

export interface ArtistSummary {
  id: string;
  name: string;
  subtitle?: string;
  thumbnailUrl?: string;
}

export interface AlbumSummary {
  id: string;
  title: string;
  subtitle?: string;
  thumbnailUrl?: string;
}

export interface ArtistDetail {
  name: string;
  heroUrl?: string;
  description?: string;
  tracks: TrackSummary[];
  albums: AlbumSummary[];
}

export interface HomeItem {
  id: string;
  kind: 'album' | 'playlist';
  title: string;
  subtitle?: string;
  thumbnailUrl?: string;
}

export interface HomeShelf {
  title: string;
  items: HomeItem[];
}

export interface StreamResolution {
  videoId: string;
  url: string;
  mimeType: string;
  bitrate: number;
  audioSampleRate?: number;
  approxDurationMs?: number;
}

export async function searchTracks(query: string): Promise<TrackSummary[]> {
  const res = await fetch(`${API_BASE_URL}/search?q=${encodeURIComponent(query)}`);
  if (!res.ok) throw new Error(`Search failed with status ${res.status}`);
  const data = (await res.json()) as { tracks: TrackSummary[] };
  return data.tracks;
}

export async function searchArtists(query: string): Promise<ArtistSummary[]> {
  const res = await fetch(`${API_BASE_URL}/search/artists?q=${encodeURIComponent(query)}`);
  if (!res.ok) throw new Error(`Artist search failed with status ${res.status}`);
  const data = (await res.json()) as { artists: ArtistSummary[] };
  return data.artists;
}

export async function getArtist(artistId: string): Promise<ArtistDetail> {
  const res = await fetch(`${API_BASE_URL}/artist/${encodeURIComponent(artistId)}`);
  if (!res.ok) throw new Error(`Artist lookup failed with status ${res.status}`);
  return (await res.json()) as ArtistDetail;
}

export async function getAlbumTracks(
  albumId: string,
  context: { artist?: string; thumbnailUrl?: string } = {}
): Promise<TrackSummary[]> {
  const params = new URLSearchParams();
  if (context.artist) params.set('artist', context.artist);
  if (context.thumbnailUrl) params.set('thumb', context.thumbnailUrl);
  const res = await fetch(
    `${API_BASE_URL}/album/${encodeURIComponent(albumId)}?${params.toString()}`
  );
  if (!res.ok) throw new Error(`Album lookup failed with status ${res.status}`);
  const data = (await res.json()) as { tracks: TrackSummary[] };
  return data.tracks;
}

export async function getHomeFeed(): Promise<HomeShelf[]> {
  const res = await fetch(`${API_BASE_URL}/home`);
  if (!res.ok) throw new Error(`Home feed failed with status ${res.status}`);
  const data = (await res.json()) as { shelves: HomeShelf[] };
  return data.shelves;
}

export async function getYouTubePlaylist(
  playlistId: string,
  _onProgress?: (loaded: number) => void
): Promise<{ name: string; imageUrl?: string; tracks: TrackSummary[] }> {
  const res = await fetch(`${API_BASE_URL}/playlist/${encodeURIComponent(playlistId)}`);
  if (!res.ok) throw new Error(`Playlist lookup failed with status ${res.status}`);
  return (await res.json()) as { name: string; imageUrl?: string; tracks: TrackSummary[] };
}

export async function getYouTubePlaylistTracks(playlistId: string): Promise<TrackSummary[]> {
  return (await getYouTubePlaylist(playlistId)).tracks;
}

export async function resolveStream(videoId: string): Promise<StreamResolution> {
  const res = await fetch(`${API_BASE_URL}/stream/${videoId}`);
  if (!res.ok) throw new Error(`Stream resolve failed with status ${res.status}`);
  return (await res.json()) as StreamResolution;
}

/**
 * Web has no on-device InnerTube, so there is no YouTube fallback here - but
 * LRCLIB is a plain public API the browser can call itself.
 */
export async function fetchLyrics(
  query: LyricsQuery & { videoId: string }
): Promise<Lyrics | null> {
  return fetchLrclibLyrics(query);
}
