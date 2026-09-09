import { File, Paths } from 'expo-file-system';
import { buildHlsPlaylistForStream } from './hls-playlist';

// iOS only. AVPlayer won't play YouTube's fragmented MP4 from a raw URL but
// plays it natively as HLS, so synthesize a byte-range HLS playlist for the
// stream (see hls-playlist.ts) and hand AVPlayer a local file:// URL to it.
// Segment URIs inside the playlist are the real googlevideo URL, fetched by
// the phone itself - no server, no remux, phone's own IP.
export async function createHlsSourceUrl(videoId: string, mediaUrl: string): Promise<string> {
  const { playlist } = await buildHlsPlaylistForStream(mediaUrl);
  const file = new File(Paths.cache, `hls-${videoId}.m3u8`);
  if (file.exists) file.delete();
  file.create();
  file.write(playlist);
  return file.uri;
}
