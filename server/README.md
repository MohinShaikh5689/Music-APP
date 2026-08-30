# Music-app server

InnerTube backend for Music-app. Talks to YouTube Music's private API (via
`youtubei.js`) to search for tracks and resolve playable audio-stream URLs.
Deciphering requires executing YouTube's obfuscated player JS, which only
works in a real JS engine with `Function`/`vm` (i.e. Node) — this is why it
runs as a separate backend instead of inside the React Native app (Hermes).

**Note:** this extracts YouTube stream URLs outside YouTube's official Data
API, which violates YouTube's Terms of Service. Use at your own risk.

## Endpoints

- `GET /search?q=<query>` — returns matching tracks (title, artist, album,
  duration, thumbnail, videoId).
- `GET /stream/:videoId` — resolves a direct, playable audio-stream URL for a
  video ID.

## Running

```sh
npm install
npm run dev    # tsx watch, for local development
# or
npm run build && npm run start
```

Defaults to port 4000 (override with `PORT`).

Point the Expo app at this server via `EXPO_PUBLIC_MUSIC_API_URL` (see the
app's `.env.example`). On a physical device, `localhost` won't reach your
dev machine — use your machine's LAN IP or a tunnel (e.g. `ngrok`) instead.
