import { Router } from 'express';
import { getClient } from '../innertube.js';
import type { StreamResolution } from '../types.js';

export const streamRouter = Router();

const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

streamRouter.get('/:videoId', async (req, res) => {
  const { videoId } = req.params;
  if (!VIDEO_ID_PATTERN.test(videoId)) {
    res.status(400).json({ error: 'Invalid videoId' });
    return;
  }

  try {
    const yt = await getClient();
    const info = await yt.music.getInfo(videoId);
    const format = info.chooseFormat({ type: 'audio', quality: 'best' });
    const url = await format.decipher(yt.session.player);

    const resolution: StreamResolution = {
      videoId,
      url,
      mimeType: format.mime_type,
      bitrate: format.bitrate,
      audioSampleRate: format.audio_sample_rate,
      approxDurationMs: format.approx_duration_ms,
    };

    res.json(resolution);
  } catch (err) {
    console.error('stream resolve failed', err);
    res.status(502).json({ error: 'Could not resolve stream' });
  }
});
