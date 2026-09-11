import { memo, useCallback, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { useTheme } from '@/hooks/use-theme';

interface SliderProps {
  /** Current position, 0..1. Ignored while the user is dragging or settling. */
  value: number;
  /** Secondary fill drawn behind the main one (buffered range), 0..1. */
  buffered?: number;
  /**
   * Fires with the finger's ratio while dragging, keeps firing the released
   * ratio until `value` catches up to it, then fires once with null.
   */
  onDrag?: (ratio: number | null) => void;
  /** Fires once on release, with the ratio the finger was let go at. */
  onComplete: (ratio: number) => void;
  disabled?: boolean;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

const BAR_HEIGHT = 6;
const BAR_HEIGHT_ACTIVE = 10;

/**
 * How long the fill takes to reach a new `value`. Deliberately a little longer
 * than the quarter second the player reports progress on, so each reading
 * retargets the one before it mid-flight and the fill creeps along continuously
 * instead of stepping four times a second. Linear for the same reason: an eased
 * tween would visibly slow down into every tick.
 */
const GLIDE_MS = 280;

/** How long the bar takes to thicken under a finger, and thin again after. */
const GRAB_MS = 180;

/**
 * How close the incoming value has to get to where the finger was let go before
 * the fill starts following it again. A seek is not instant - the player reports
 * the old position for a tick or two afterwards - and without the wait the fill
 * snapped back to where the track was before jumping forwards, which read as
 * the drag having been ignored.
 */
const SETTLE_TOLERANCE = 0.01;

/**
 * How many readings it will wait for before following along regardless. The
 * escape hatch for a seek that never lands at all, such as one interrupted by
 * the track changing, which would otherwise pin the fill for good.
 */
const SETTLE_READINGS = 8;

/**
 * A plain capsule slider with no knob, matching the progress and volume bars
 * in Apple Music: the bar itself thickens while dragging instead. Built on a
 * pan gesture rather than a slider dependency - it's one axis, and this keeps
 * the touch target at 44pt while the bar renders at 6pt.
 *
 * The fill lives entirely on the UI thread, so this never re-renders during a
 * drag. Under a finger it is pinned to the touch with no smoothing at all,
 * because anything else reads as the bar lagging behind. Everywhere else it
 * glides, which is what turns the player's four readings a second into a fill
 * that simply moves.
 */
function SliderComponent({ value, buffered = 0, onDrag, onComplete, disabled }: SliderProps) {
  const theme = useTheme();
  const initial = clamp(value, 0, 1);
  /** Where the fill is drawn, 0..1. */
  const fillRatio = useSharedValue(initial);
  /** The latest `value`, mirrored so the UI thread can follow it. */
  const live = useSharedValue(initial);
  /** Bar width in points, for turning a touch into a ratio. */
  const barWidth = useSharedValue(0);
  /** 1 while a finger is down, which is what thickens the bar. */
  const grabbed = useSharedValue(0);
  /**
   * The ratio the fill is pinned to, or -1 when it is free to follow `live`.
   * Set the moment a touch lands and held past the release until the incoming
   * value agrees with it, so nothing arriving in between can pull the fill out
   * from under the finger.
   */
  const held = useSharedValue(-1);
  /** Readings seen since the release, against SETTLE_READINGS. */
  const heldReadings = useSharedValue(0);

  useEffect(() => {
    live.set(clamp(value, 0, 1));
  }, [value, live]);

  const endHold = useCallback(() => onDrag?.(null), [onDrag]);

  // Follow the incoming value, unless the fill is pinned to a touch. Both the
  // following and the decision to stop pinning happen here on the UI thread,
  // because a round trip through React would let a stale reading paint first.
  useAnimatedReaction(
    () => live.value,
    (next) => {
      if (held.value >= 0) {
        if (grabbed.value === 1) return;
        heldReadings.value += 1;
        const settled =
          Math.abs(next - held.value) < SETTLE_TOLERANCE ||
          heldReadings.value >= SETTLE_READINGS;
        if (!settled) return;
        held.value = -1;
        runOnJS(endHold)();
      }
      fillRatio.value = withTiming(next, { duration: GLIDE_MS, easing: Easing.linear });
    }
  );

  const glideToLive = useCallback(() => {
    fillRatio.set(withTiming(live.get(), { duration: GLIDE_MS, easing: Easing.linear }));
  }, [fillRatio, live]);

  const notify = useCallback((ratio: number) => onDrag?.(ratio), [onDrag]);

  const commit = useCallback(
    (ratio: number) => {
      onDrag?.(ratio);
      onComplete(ratio);
    },
    [onDrag, onComplete]
  );

  const abandon = useCallback(() => {
    held.set(-1);
    glideToLive();
    endHold();
  }, [held, glideToLive, endHold]);

  // Rebuilt each render so it closes over the current callbacks, which is how
  // the draggable track list does it too.
  const pan = Gesture.Pan()
    .enabled(!disabled)
    // No dead zone: a tap is a seek, and the fill should be under the finger
    // from the first pixel of a drag rather than after a threshold.
    .minDistance(0)
    // A 6pt bar is easy to stray off vertically halfway through a drag, and
    // losing the seek at that point would be maddening.
    .shouldCancelWhenOutside(false)
    .onBegin((event) => {
      const ratio = ratioAt(event.x, barWidth.get());
      grabbed.set(1);
      held.set(ratio);
      heldReadings.set(0);
      fillRatio.set(ratio);
      runOnJS(notify)(ratio);
    })
    .onUpdate((event) => {
      const ratio = ratioAt(event.x, barWidth.get());
      held.set(ratio);
      fillRatio.set(ratio);
      runOnJS(notify)(ratio);
    })
    .onEnd((_event, success) => {
      if (!success) return;
      runOnJS(commit)(held.get());
    })
    .onFinalize((_event, success) => {
      grabbed.set(0);
      if (!success) runOnJS(abandon)();
    });

  const trackStyle = useAnimatedStyle(() => ({
    height: withTiming(grabbed.value ? BAR_HEIGHT_ACTIVE : BAR_HEIGHT, {
      duration: GRAB_MS,
      easing: Easing.out(Easing.cubic),
    }),
  }));

  const fillStyle = useAnimatedStyle(() => ({
    width: barWidth.value * fillRatio.value,
  }));

  return (
    <GestureDetector gesture={pan}>
      <View
        style={styles.touchTarget}
        onLayout={(event) => barWidth.set(event.nativeEvent.layout.width)}>
        <Animated.View
          style={[styles.track, trackStyle, { backgroundColor: theme.backgroundSelected }]}>
          {buffered > 0 && (
            <View
              style={[
                styles.fill,
                { width: `${clamp(buffered, 0, 1) * 100}%`, backgroundColor: theme.textSecondary },
              ]}
            />
          )}
          <Animated.View style={[styles.fill, fillStyle, { backgroundColor: theme.text }]} />
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

/** Inlined maths rather than clamp(): the UI thread cannot reach module scope. */
function ratioAt(x: number, width: number) {
  'worklet';
  if (width <= 0) return 0;
  return Math.min(Math.max(x / width, 0), 1);
}

const styles = StyleSheet.create({
  touchTarget: {
    height: 44,
    justifyContent: 'center',
  },
  track: {
    width: '100%',
    borderRadius: BAR_HEIGHT_ACTIVE / 2,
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
