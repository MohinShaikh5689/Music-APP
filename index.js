import 'expo-router/entry';
import { Platform } from 'react-native';
import { registerWidgetTaskHandler } from 'react-native-android-widget';
import TrackPlayer from 'react-native-track-player';
import { widgetTaskHandler } from './widgets/widget-task-handler';

if (Platform.OS === 'android') {
  registerWidgetTaskHandler(widgetTaskHandler);
}
TrackPlayer.registerPlaybackService(() => require('./service'));
