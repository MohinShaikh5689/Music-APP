import { Router } from 'express';
import { Readable } from 'node:stream';
import { resolveAudioFormat } from '../innertube.js';
import { VIDEO_ID_PATTERN } from './stream.js';

export const audioRouter = Router();

// Proxies the actual audio bytes through this server instead of redirecting
// the client to the googlevideo.com URL directly. Browsers enforce CORS on
// the range/DASH-style fetches media players issue, and googlevideo.com
// doesn't send CORS headers for arbitrary origins - so web playback has to
// go through an origin we control. Native playback doesn't need this (no
// browser CORS enforcement) but works fine through the proxy too.
audioRouter.get('/:videoId', async (req, res) => {
  const { videoId } = req.params;
  if (!VIDEO_ID_PATTERN.test(videoId)) {
    res.status(400).json({ error: 'Invalid videoId' });
    return;
  }

  try {
    const { url, format } = await resolveAudioFormat(videoId);

    const upstream = await fetch(url, {
      headers: req.headers.range ? { range: req.headers.range } : undefined,
    });

    if (!upstream.ok || !upstream.body) {
      const body = await upstream.text().catch(() => '<no body>');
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

    Readable.fromWeb(upstream.body as any).pipe(res);
  } catch (err) {
    console.error('audio proxy failed', err);
    res.status(502).json({ error: 'Could not proxy audio' });
  }
});
