import TrackPlayer, { Capability, Event } from 'react-native-track-player';
import { resolveStream, type TrackSummary } from './api';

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
    url: stream.url,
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
