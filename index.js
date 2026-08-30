import 'expo-router/entry';
import { Platform } from 'react-native';
import { registerWidgetTaskHandler } from 'react-native-android-widget';
import TrackPlayer from 'react-native-track-player';
import { widgetTaskHandler } from './widgets/widget-task-handler';

if (Platform.OS === 'android') {
  registerWidgetTaskHandler(widgetTaskHandler);
}
TrackPlayer.registerPlaybackService(() => require('./service'));

if (Platform.OS === 'web') {
  // react-native-track-player's web backend logs a benign AbortError via
  // console.error whenever the underlying <audio> element is torn down
  // mid-play() (e.g. Fast Refresh) - it never actually throws. Silence just
  // that message so it doesn't trigger Expo's web error overlay.
  const originalConsoleError = console.error;
  console.error = (...args) => {
    if (typeof args[0]?.message === 'string' && args[0].message.includes('play() request was interrupted')) {
      return;
    }
    originalConsoleError(...args);
  };
}
