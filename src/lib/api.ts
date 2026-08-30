export const API_BASE_URL =
  process.env.EXPO_PUBLIC_MUSIC_API_URL ?? 'http://localhost:4000';

export interface TrackSummary {
  videoId: string;
  title: string;
  artist: string;
  album?: string;
  durationSeconds?: number;
  thumbnailUrl?: string;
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
