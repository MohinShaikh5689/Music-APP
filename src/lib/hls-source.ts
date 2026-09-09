import { buildHlsPlaylistForStream } from './hls-playlist';

// iOS only. AVPlayer won't play YouTube's fragmented MP4 from a raw URL but
// plays it natively as HLS, so synthesize a byte-range HLS playlist for the
// stream (see hls-playlist.ts). Segment URIs inside the playlist are the real
// googlevideo URL, fetched by the phone itself - no server, no remux.
//
// The playlist is handed over as a data: URL, not a file. HLS in AVFoundation
// refuses playlists from the local filesystem outright (Apple media engineer,
// developer.apple.com/forums/thread/69357: "you can't get m3u8 from the local
// filesystem"), which is what produced ios_failed_to_load_resource with the
// earlier file:// approach. Base64 keeps the googlevideo URLs' '&', '%' etc.
// from being reinterpreted inside the outer URL.
export async function createHlsSourceUrl(_videoId: string, mediaUrl: string): Promise<string> {
  const { playlist } = await buildHlsPlaylistForStream(mediaUrl);
  return `data:application/vnd.apple.mpegurl;base64,${toBase64(playlist)}`;
}

// The playlist is pure ASCII, so btoa is safe (Hermes provides it globally).
function toBase64(text: string): string {
  return btoa(text);
}
