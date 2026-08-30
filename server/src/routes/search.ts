import { Router } from 'express';
import { getClient } from '../innertube.js';
import type { TrackSummary } from '../types.js';

export const searchRouter = Router();

searchRouter.get('/', async (req, res) => {
  const query = String(req.query.q ?? '').trim();
  if (!query) {
    res.status(400).json({ error: 'Missing required query param "q"' });
    return;
  }

  try {
    const yt = await getClient();
    const results = await yt.music.search(query, { type: 'song' });

    const tracks: TrackSummary[] = (results.songs?.contents ?? [])
      .filter((item) => item.id && item.title)
      .map((item) => ({
        videoId: item.id!,
        title: item.title!,
        artist: item.artists?.map((a) => a.name).join(', ') ?? 'Unknown artist',
        album: item.album?.name,
        durationSeconds: item.duration?.seconds,
        thumbnailUrl: item.thumbnails?.at(-1)?.url,
      }));

    res.json({ tracks });
  } catch (err) {
    console.error('search failed', err);
    res.status(502).json({ error: 'Search failed' });
  }
});
