import { Router, type Request, type Response } from 'express';
import { Readable } from 'node:stream';
import { resolveAudioFormat } from '../innertube.js';
import { VIDEO_ID_PATTERN } from './stream.js';

export const audioRouter = Router();

// Web only. Browsers enforce CORS on the range fetches media players issue and
// googlevideo.com sends no CORS headers for arbitrary origins, so web playback
// goes through an origin we control. Native never uses this: Android plays
// the on-device URL directly and iOS plays a synthesized HLS playlist whose
// segments the phone fetches from googlevideo itself.
async function handleAudioRequest(req: Request, res: Response) {
  const rawVideoId = req.params.videoId;
  const videoId = Array.isArray(rawVideoId) ? rawVideoId[0] : rawVideoId;
  if (!VIDEO_ID_PATTERN.test(videoId)) {
    res.status(400).json({ error: 'Invalid videoId' });
    return;
  }

  try {
    const { url, format } = await resolveAudioFormat(videoId);

    // Forward HEAD as HEAD: running the GET path for it would fetch and pipe
    // a multi-MB body into a response that must have none, which hangs.
    const upstream = await fetch(url, {
      method: req.method === 'HEAD' ? 'HEAD' : 'GET',
      headers: req.headers.range ? { range: req.headers.range } : undefined,
    });

    if (!upstream.ok || (req.method !== 'HEAD' && !upstream.body)) {
      const body = req.method === 'HEAD' ? '' : await upstream.text().catch(() => '<no body>');
      console.error('upstream fetch failed', videoId, upstream.status, upstream.statusText, body.slice(0, 500));
      res.status(502).json({ error: 'Upstream fetch failed', status: upstream.status });
      return;
    }

    res.status(upstream.status);
    res.setHeader('Content-Type', format.mime_type);
    res.setHeader('Accept-Ranges', 'bytes');
    for (const header of ['content-length', 'content-range']) {
      const value = upstream.headers.get(header);
      if (value) res.setHeader(header, value);
    }

    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    Readable.fromWeb(upstream.body as any).pipe(res);
  } catch (err) {
    console.error('audio proxy failed', videoId, err);
    res.status(502).json({ error: 'Could not proxy audio' });
  }
}

audioRouter.head('/:videoId', handleAudioRequest);
audioRouter.get('/:videoId', handleAudioRequest);
