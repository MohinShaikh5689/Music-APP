import 'expo-router/entry';
import { registerWidgetTaskHandler } from 'react-native-android-widget';
import TrackPlayer from 'react-native-track-player';
import { widgetTaskHandler } from './widgets/widget-task-handler';

registerWidgetTaskHandler(widgetTaskHandler);
TrackPlayer.registerPlaybackService(() => require('./service'));
