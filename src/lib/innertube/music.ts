import { getClient } from './client';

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
  const yt = await getClient();
  const results = await yt.music.search(query, { type: 'song' });

  return (results.songs?.contents ?? [])
    .filter((item) => item.id && item.title)
    .map((item) => ({
      videoId: item.id!,
      title: item.title!,
      artist: item.artists?.map((a) => a.name).join(', ') ?? 'Unknown artist',
      album: item.album?.name,
      durationSeconds: item.duration?.seconds,
      thumbnailUrl: item.thumbnails?.at(-1)?.url,
    }));
}

export async function resolveStream(videoId: string): Promise<StreamResolution> {
  const yt = await getClient();
  const info = await yt.music.getInfo(videoId);
  const format = info.chooseFormat({ type: 'audio', quality: 'best' });
  const url = await format.decipher(yt.session.player);

  return {
    videoId,
    url,
    mimeType: format.mime_type,
    bitrate: format.bitrate,
    audioSampleRate: format.audio_sample_rate,
    approxDurationMs: format.approx_duration_ms,
  };
}
