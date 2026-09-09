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

export interface Lyrics {
  text: string;
  source?: string;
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

export async function resolveStream(videoId: string): Promise<StreamResolution> {
  const res = await fetch(`${API_BASE_URL}/stream/${videoId}`);
  if (!res.ok) throw new Error(`Stream resolve failed with status ${res.status}`);
  return (await res.json()) as StreamResolution;
}

/**
 * Not available on web: lyrics come from InnerTube, which only runs on-device
 * (the backend deliberately isn't in the audio path - see src/lib/music.ts).
 * Returning null keeps the player screen working without them.
 */
export async function fetchLyrics(_videoId: string): Promise<Lyrics | null> {
  return null;
}
