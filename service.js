import { AppState } from 'react-native';
import TrackPlayer, { Event, State } from 'react-native-track-player';
import {
  notePlaybackProgress,
  playOrRecover,
  recoverFromPlaybackError,
  skipToNextTrack,
  skipToPreviousTrack,
} from './src/lib/player';

module.exports = async function playbackService() {
  TrackPlayer.addEventListener(Event.RemotePlay, () => {
    console.log('RemotePlay received');
    playOrRecover().catch((err) => console.error('RemotePlay failed', err));
  });
  TrackPlayer.addEventListener(Event.RemotePause, () => {
    console.log('RemotePause received');
    TrackPlayer.pause().catch((err) => console.error('RemotePause -> pause() failed', err));
  });
  TrackPlayer.addEventListener(Event.PlaybackProgressUpdated, (e) => {
    notePlaybackProgress(e.position);
  });
  // Diagnostics: the native side maps every AVPlayer failure to a fixed
  // string, so the *context* is the only clue we get from JS - which state
  // transition, at what position, foreground or background.
  TrackPlayer.addEventListener(Event.PlaybackState, async (e) => {
    const { position, buffered, duration } = await TrackPlayer.getProgress().catch(() => ({
      position: -1, buffered: -1, duration: -1,
    }));
    console.log(
      `PlaybackState ${e.state} pos=${position.toFixed(1)} buffered=${buffered.toFixed(1)} dur=${duration.toFixed(1)} app=${AppState.currentState}` +
        (e.error ? ` error=${JSON.stringify(e.error)}` : '')
    );
    if (e.state === State.Error) {
      // googlevideo stops serving a URL after a few requests; a fresh URL
      // has a fresh budget. Re-resolve and resume from the last position.
      const recovered = await recoverFromPlaybackError();
      console.log(recovered ? 'Playback recovered with a fresh stream URL' : 'Playback not recovered');
    }
  });
  TrackPlayer.addEventListener(Event.PlaybackError, (e) => {
    console.error('PlaybackError detail:', JSON.stringify(e));
  });
  // Not TrackPlayer.skipToNext/Previous: the native queue holds one track, so
  // those did nothing. These resolve the neighbouring track and play it.
  TrackPlayer.addEventListener(Event.RemoteNext, () => {
    skipToNextTrack().catch((err) => console.error('RemoteNext failed', err));
  });
  TrackPlayer.addEventListener(Event.RemotePrevious, () => {
    skipToPreviousTrack().catch((err) => console.error('RemotePrevious failed', err));
  });
  // Roll on to the next track instead of stopping at the end of each one.
  TrackPlayer.addEventListener(Event.PlaybackQueueEnded, () => {
    skipToNextTrack().catch((err) => console.error('Auto-advance failed', err));
  });
  TrackPlayer.addEventListener(Event.RemoteStop, () => TrackPlayer.stop());
};
