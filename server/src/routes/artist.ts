import { Router } from 'express';
import { getClient } from '../innertube.js';
import { artistAlbums, artistTracks, largestThumbnail } from '../mapping.js';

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
    const [tracks] = await Promise.all([artistTracks(yt, artistId)]);

    res.json({
      id: artistId,
      name: artist.header?.title?.text ?? '',
      heroUrl: largestThumbnail(artist.header),
      description: (artist.header as any)?.description?.text,
      tracks,
      albums: artistAlbums(artist),
    });
  } catch (err) {
    console.error('artist lookup failed', artistId, err);
    res.status(502).json({ error: 'Artist lookup failed' });
  }
});
