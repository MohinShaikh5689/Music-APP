import { useState } from 'react';
import { StyleSheet, View, type GestureResponderEvent } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { formatDuration } from '@/lib/format-duration';

interface SeekBarProps {
  position: number;
  duration: number;
  buffered?: number;
  onSeek: (seconds: number) => void;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

// Built on the responder system rather than a slider dependency: it is a
// single-axis drag, and this keeps the touch target (44pt) independent of the
// 4pt bar people actually see.
export function SeekBar({ position, duration, buffered = 0, onSeek }: SeekBarProps) {
  const theme = useTheme();
  const [width, setWidth] = useState(0);
  const [dragRatio, setDragRatio] = useState<number | null>(null);

  const playedRatio = duration > 0 ? clamp(position / duration, 0, 1) : 0;
  const bufferedRatio = duration > 0 ? clamp(buffered / duration, 0, 1) : 0;
  // While dragging, show where the finger is - not where playback still is.
  const shownRatio = dragRatio ?? playedRatio;
  const shownPosition = dragRatio != null ? dragRatio * duration : position;

  const ratioFromEvent = (event: GestureResponderEvent) =>
    width > 0 ? clamp(event.nativeEvent.locationX / width, 0, 1) : 0;

  return (
    <View style={styles.container}>
      <View
        style={styles.touchTarget}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => duration > 0}
        onMoveShouldSetResponder={() => duration > 0}
        onResponderGrant={(event) => setDragRatio(ratioFromEvent(event))}
        onResponderMove={(event) => setDragRatio(ratioFromEvent(event))}
        onResponderRelease={(event) => {
          const ratio = ratioFromEvent(event);
          setDragRatio(null);
          onSeek(ratio * duration);
        }}
        onResponderTerminate={() => setDragRatio(null)}>
        <View style={[styles.track, { backgroundColor: theme.backgroundSelected }]}>
          <View
            style={[
              styles.buffered,
              { backgroundColor: theme.textSecondary, width: `${bufferedRatio * 100}%` },
            ]}
          />
          <View
            style={[styles.played, { backgroundColor: theme.accent, width: `${shownRatio * 100}%` }]}
          />
        </View>
        {width > 0 && (
          <View
            style={[
              styles.thumb,
              {
                backgroundColor: theme.accent,
                left: shownRatio * width - THUMB_SIZE / 2,
                transform: [{ scale: dragRatio != null ? 1.3 : 1 }],
              },
            ]}
          />
        )}
      </View>
      <View style={styles.labels}>
        <ThemedText type="small" themeColor="textSecondary">
          {formatDuration(shownPosition) ?? '0:00'}
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          {formatDuration(duration) ?? '0:00'}
        </ThemedText>
      </View>
    </View>
  );
}

const THUMB_SIZE = 12;
const BAR_HEIGHT = 4;

const styles = StyleSheet.create({
  container: {
    gap: Spacing.one,
    width: '100%',
  },
  touchTarget: {
    height: 44,
    justifyContent: 'center',
  },
  track: {
    height: BAR_HEIGHT,
    borderRadius: BAR_HEIGHT / 2,
    overflow: 'hidden',
  },
  buffered: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    opacity: 0.35,
  },
  played: {
    height: BAR_HEIGHT,
    borderRadius: BAR_HEIGHT / 2,
  },
  thumb: {
    position: 'absolute',
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: THUMB_SIZE / 2,
  },
  labels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
});
