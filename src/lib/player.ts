import { Platform } from 'react-native';
import TrackPlayer, { Capability, Event } from 'react-native-track-player';
import { API_BASE_URL } from './api';
import { resolveStream, type TrackSummary } from './music';

let setupPromise: Promise<void> | null = null;

export function setupPlayer(): Promise<void> {
  if (!setupPromise) {
    setupPromise = (async () => {
      await TrackPlayer.setupPlayer();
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

export async function playTrack(track: TrackSummary): Promise<void> {
  const stream = await resolveStream(track.videoId);

  await TrackPlayer.reset();
  await TrackPlayer.add({
    // Native plays the deciphered googlevideo.com URL directly - no browser,
    // no CORS to work around. Web still proxies through the backend, since
    // browsers enforce CORS on the range fetches media players issue and
    // googlevideo.com doesn't send CORS headers for arbitrary origins.
    url: Platform.OS === 'web' ? `${API_BASE_URL}/audio/${track.videoId}` : stream.url,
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
