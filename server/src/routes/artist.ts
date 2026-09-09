import { Router } from 'express';
import { getClient } from '../innertube.js';
import { toTrackSummary } from '../mapping.js';
import type { TrackSummary } from '../types.js';

export const artistRouter = Router();

// Channel ids, which is what YouTube Music uses to identify an artist.
const ARTIST_ID_PATTERN = /^[A-Za-z0-9_-]{10,40}$/;

artistRouter.get('/:artistId', async (req, res) => {
  const artistId = req.params.artistId;
  if (!ARTIST_ID_PATTERN.test(artistId)) {
    res.status(400).json({ error: 'Invalid artistId' });
    return;
  }

  try {
    const yt = await getClient();
    const artist = await yt.music.getArtist(artistId);
    // The page is a list of shelves; the plain MusicShelf is "Top songs",
    // while the carousels hold albums, videos and playlists.
    const shelf = artist.sections?.find((section) => section.type === 'MusicShelf') as
      | { contents?: any[] }
      | undefined;
    const tracks: TrackSummary[] = (shelf?.contents ?? [])
      .filter((item) => item.id && item.title)
      .map(toTrackSummary);

    res.json({
      id: artistId,
      name: artist.header?.title?.text ?? '',
      tracks,
    });
  } catch (err) {
    console.error('artist lookup failed', artistId, err);
    res.status(502).json({ error: 'Artist lookup failed' });
  }
});
