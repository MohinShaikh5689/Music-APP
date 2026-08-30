// On web, playback goes through the backend server instead (see
// src/lib/music.web.ts) - a browser already has a real JS engine and its
// own CORS rules, so there's no WebView bridge to mount.
export function InnertubeBridge() {
  return null;
}
