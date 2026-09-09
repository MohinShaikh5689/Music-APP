import type { TrackSummary } from './types.js';

/** Shared by song search and an artist's top songs, which return the same node. */
export function toTrackSummary(item: any): TrackSummary {
  return {
    videoId: item.id!,
    title: item.title!,
    artist: item.artists?.map((a: { name: string }) => a.name).join(', ') ?? 'Unknown artist',
    album: item.album?.name,
    durationSeconds: item.duration?.seconds,
    thumbnailUrl: item.thumbnails?.at(-1)?.url,
  };
}
