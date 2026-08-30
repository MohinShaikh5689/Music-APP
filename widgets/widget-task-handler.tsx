import React from 'react';
import type { WidgetTaskHandlerProps } from 'react-native-android-widget';
import { NowPlayingWidget } from './NowPlayingWidget';

const nameToWidget = {
  NowPlaying: NowPlayingWidget,
};

export async function widgetTaskHandler(props: WidgetTaskHandlerProps) {
  const Widget = nameToWidget[props.widgetInfo.widgetName as keyof typeof nameToWidget];
  if (!Widget) return;

  switch (props.widgetAction) {
    case 'WIDGET_ADDED':
    case 'WIDGET_UPDATE':
    case 'WIDGET_RESIZED':
      props.renderWidget(<Widget />);
      break;

    case 'WIDGET_DELETED':
    case 'WIDGET_CLICK':
      break;

    default:
      break;
  }
}
