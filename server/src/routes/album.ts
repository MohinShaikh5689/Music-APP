import { Router } from 'express';
import { getClient } from '../innertube.js';
import { albumTracks } from '../mapping.js';

export const albumRouter = Router();

const ALBUM_ID_PATTERN = /^[A-Za-z0-9_-]{10,40}$/;

// artist/thumb are passed through because album track nodes carry neither -
// they inherit both from the album, which the caller already knows.
albumRouter.get('/:albumId', async (req, res) => {
  const albumId = req.params.albumId;
  if (!ALBUM_ID_PATTERN.test(albumId)) {
    res.status(400).json({ error: 'Invalid albumId' });
    return;
  }

  try {
    const yt = await getClient();
    const album = await yt.music.getAlbum(albumId);
    res.json({
      tracks: albumTracks(album, {
        artist: req.query.artist ? String(req.query.artist) : undefined,
        thumbnailUrl: req.query.thumb ? String(req.query.thumb) : undefined,
      }),
    });
  } catch (err) {
    console.error('album lookup failed', albumId, err);
    res.status(502).json({ error: 'Album lookup failed' });
  }
});
