import React from 'react';
import { FlexWidget, TextWidget } from 'react-native-android-widget';

interface NowPlayingWidgetProps {
  title?: string;
  artist?: string;
}

export function NowPlayingWidget({
  title = 'Nothing playing',
  artist = 'Open Music-app to start',
}: NowPlayingWidgetProps) {
  return (
    <FlexWidget
      style={{
        height: 'match_parent',
        width: 'match_parent',
        backgroundColor: '#121212',
        borderRadius: 16,
        padding: 16,
        flexDirection: 'column',
        justifyContent: 'center',
      }}
    >
      <TextWidget
        text={title}
        style={{ fontSize: 16, fontWeight: 'bold', color: '#FFFFFF' }}
        maxLines={1}
      />
      <TextWidget
        text={artist}
        style={{ fontSize: 13, color: '#B3B3B3', marginTop: 4 }}
        maxLines={1}
      />
    </FlexWidget>
  );
}
