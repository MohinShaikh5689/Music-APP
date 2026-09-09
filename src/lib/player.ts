import { Platform } from 'react-native';
import TrackPlayer, { Capability, Event, IOSCategory } from 'react-native-track-player';
import { API_BASE_URL } from './api';
import { createHlsSourceUrl } from './hls-source';
import { resolveStream, type TrackSummary } from './music';

let setupPromise: Promise<void> | null = null;

export function setupPlayer(): Promise<void> {
  if (!setupPromise) {
    setupPromise = (async () => {
      await TrackPlayer.setupPlayer({
        // Explicit rather than relying on the native default: `.playback`
        // is what actually lets audio play through the iOS silent/mute
        // switch and continue in the background - the default `ambient`-
        // like categories would otherwise produce total, error-free silence
        // exactly when the switch is flipped, which is easy to mistake for
        // a broken stream.
        iosCategory: IOSCategory.Playback,
      });
      await TrackPlayer.updateOptions({
        capabilities: [
          Capability.Play,
          Capability.Pause,
          Capability.SkipToNext,
          Capability.SkipToPrevious,
        ],
        compactCapabilities: [Capability.Play, Capability.Pause],
      });
    })();
  }
  return setupPromise;
}

export async function playTrack(
  track: TrackSummary,
  onDiagnostic?: (message: string) => void
): Promise<void> {
  const stream = await resolveStream(track.videoId);

  // YouTube's audio-only formats are all fragmented/DASH-style MP4 (moov with
  // no sample table, then sidx/moof/mdat - confirmed by inspecting the bytes).
  //  - Android: ExoPlayer plays fragmented MP4 natively from the on-device URL.
  //  - iOS: AVPlayer won't play it from a raw URL, but plays it natively as
  //    HLS, so we synthesize a byte-range HLS playlist from the stream's sidx
  //    and point AVPlayer at that local .m3u8. Segments are still fetched by
  //    the phone directly from googlevideo - no server, no remux.
  //  - Web: browsers enforce CORS on media range requests and googlevideo
  //    sends no CORS headers, so web goes through the backend proxy.
  let url: string;
  if (Platform.OS === 'ios') {
    url = await createHlsSourceUrl(track.videoId, stream.url);
  } else if (Platform.OS === 'web') {
    url = `${API_BASE_URL}/audio/${track.videoId}`;
  } else {
    url = stream.url;
  }

  // data: playlists are tens of KB of base64 - don't dump that into the UI.
  onDiagnostic?.(
    `playing via: ${url.startsWith('data:') ? `${url.slice(0, 60)}… (${url.length} chars)` : url}`
  );

  await TrackPlayer.reset();
  await TrackPlayer.add({
    url,
    contentType: stream.mimeType,
    title: track.title,
    artist: track.artist,
    album: track.album,
    artwork: track.thumbnailUrl,
    duration: track.durationSeconds,
  });
  await TrackPlayer.play();
}

export { Event };
