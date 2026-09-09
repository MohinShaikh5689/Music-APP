import { Router } from 'express';
import { getClient } from '../innertube.js';
import { largestThumbnail, toTrackSummary } from '../mapping.js';
import type { ArtistSummary, TrackSummary } from '../types.js';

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
      .map(toTrackSummary);

    res.json({ tracks });
  } catch (err) {
    console.error('search failed', err);
    res.status(502).json({ error: 'Search failed' });
  }
});

// Artist search, and an artist's top songs, for the web client. Native does
// all of this on-device (see src/lib/innertube/music.ts); these exist because
// browsers can't reach InnerTube directly.
searchRouter.get('/artists', async (req, res) => {
  const query = String(req.query.q ?? '').trim();
  if (!query) {
    res.status(400).json({ error: 'Missing required query param "q"' });
    return;
  }

  try {
    const yt = await getClient();
    const results = await yt.music.search(query, { type: 'artist' });
    const artists: ArtistSummary[] = (results.artists?.contents ?? [])
      .filter((item) => item.id && item.name)
      .map((item) => ({
        id: item.id!,
        name: item.name!,
        subtitle: item.subtitle?.text,
        thumbnailUrl: largestThumbnail(item),
      }));
    res.json({ artists });
  } catch (err) {
    console.error('artist search failed', err);
    res.status(502).json({ error: 'Artist search failed' });
  }
});
