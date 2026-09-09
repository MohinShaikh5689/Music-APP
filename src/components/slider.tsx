import { memo, useState } from 'react';
import { StyleSheet, View, type GestureResponderEvent } from 'react-native';

import { useTheme } from '@/hooks/use-theme';

interface SliderProps {
  /** Current position, 0..1. Ignored while the user is dragging. */
  value: number;
  /** Secondary fill drawn behind the main one (buffered range), 0..1. */
  buffered?: number;
  /** Fires continuously while dragging, and with null when the drag ends. */
  onDrag?: (ratio: number | null) => void;
  onComplete: (ratio: number) => void;
  disabled?: boolean;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

const BAR_HEIGHT = 6;
const BAR_HEIGHT_ACTIVE = 10;

/**
 * A plain capsule slider with no knob, matching the progress and volume bars
 * in Apple Music: the bar itself thickens while dragging instead. Built on the
 * responder system rather than a slider dependency - it's one axis, and this
 * keeps the touch target at 44pt while the bar renders at 6pt.
 */
function SliderComponent({ value, buffered = 0, onDrag, onComplete, disabled }: SliderProps) {
  const theme = useTheme();
  const [width, setWidth] = useState(0);
  const [dragRatio, setDragRatio] = useState<number | null>(null);

  const shownRatio = dragRatio ?? clamp(value, 0, 1);
  const isDragging = dragRatio != null;

  const ratioFromEvent = (event: GestureResponderEvent) =>
    width > 0 ? clamp(event.nativeEvent.locationX / width, 0, 1) : 0;

  const endDrag = (ratio: number | null) => {
    setDragRatio(null);
    onDrag?.(null);
    if (ratio != null) onComplete(ratio);
  };

  return (
    <View
      style={styles.touchTarget}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      onStartShouldSetResponder={() => !disabled}
      onMoveShouldSetResponder={() => !disabled}
      onResponderGrant={(event) => {
        const ratio = ratioFromEvent(event);
        setDragRatio(ratio);
        onDrag?.(ratio);
      }}
      onResponderMove={(event) => {
        const ratio = ratioFromEvent(event);
        setDragRatio(ratio);
        onDrag?.(ratio);
      }}
      onResponderRelease={(event) => endDrag(ratioFromEvent(event))}
      onResponderTerminate={() => endDrag(null)}>
      <View
        style={[
          styles.track,
          {
            height: isDragging ? BAR_HEIGHT_ACTIVE : BAR_HEIGHT,
            borderRadius: BAR_HEIGHT_ACTIVE / 2,
            backgroundColor: theme.backgroundSelected,
          },
        ]}>
        {buffered > 0 && (
          <View
            style={[
              styles.fill,
              { width: `${clamp(buffered, 0, 1) * 100}%`, backgroundColor: theme.textSecondary },
            ]}
          />
        )}
        <View
          style={[styles.fill, { width: `${shownRatio * 100}%`, backgroundColor: theme.text }]}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  touchTarget: {
    height: 44,
    justifyContent: 'center',
  },
  track: {
    width: '100%',
    overflow: 'hidden',
  },
  fill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
  },
});

// Memoised because the player screen re-renders on every progress tick; without
// this the volume bar was being re-rendered four times a second underneath the
// finger, which is what made dragging it feel rough. Callers must pass stable
// callbacks (useCallback) for this to bite.
export const Slider = memo(SliderComponent);
