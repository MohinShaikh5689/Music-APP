import cors from 'cors';
import express from 'express';
import { albumRouter } from './routes/album.js';
import { artistRouter } from './routes/artist.js';
import { audioRouter } from './routes/audio.js';
import { searchRouter } from './routes/search.js';
import { streamRouter } from './routes/stream.js';

const app = express();
app.use(cors());

app.get('/health', (_req, res) => res.json({ ok: true }));
app.use('/search', searchRouter);
app.use('/album', albumRouter);
app.use('/artist', artistRouter);
app.use('/stream', streamRouter);
app.use('/audio', audioRouter);

const port = Number(process.env.PORT ?? 4000);
app.listen(port, () => {
  console.log(`Music-app InnerTube server listening on http://localhost:${port}`);
});
