import { useEffect } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** One full breath of the placeholder, in and out. */
const PULSE_MS = 800;

/**
 * The shape of something still on its way.
 *
 * A spinner says only that something is happening. A placeholder in the
 * shape of what is coming says what, and where it will be - so the page does
 * not jump when it lands, and the wait reads as the page filling in rather
 * than as nothing being there yet.
 */
export function Skeleton({ style }: { style?: StyleProp<ViewStyle> }) {
  const theme = useTheme();
  const glow = useSharedValue(1);

  useEffect(() => {
    glow.set(withRepeat(withTiming(0.45, { duration: PULSE_MS / 2 }), -1, true));
    return () => cancelAnimation(glow);
  }, [glow]);

  const pulse = useAnimatedStyle(() => ({ opacity: glow.value }));
  return (
    <Animated.View style={[{ backgroundColor: theme.backgroundElement }, style, pulse]} />
  );
}

/** Rows of songs: a cover and two lines of text each. */
export function SkeletonTrackRows({ count = 8, art = 48 }: { count?: number; art?: number }) {
  return (
    <View accessibilityLabel="Loading" style={styles.rows}>
      {Array.from({ length: count }, (_unused, index) => (
        <View key={index} style={styles.row}>
          <Skeleton style={{ width: art, height: art, borderRadius: Spacing.one + 2 }} />
          <View style={styles.lines}>
            {/* Uneven widths, the way titles actually are, so it reads as a list. */}
            <Skeleton style={[styles.line, { width: `${55 + ((index * 17) % 35)}%` }]} />
            <Skeleton style={[styles.line, styles.lineShort]} />
          </View>
        </View>
      ))}
    </View>
  );
}

/** Home's shelves: a heading over a row of covers. */
export function SkeletonShelves({ count = 3, card = 148 }: { count?: number; card?: number }) {
  return (
    <View accessibilityLabel="Loading" style={styles.shelves}>
      {Array.from({ length: count }, (_unused, index) => (
        <View key={index} style={styles.shelf}>
          <Skeleton style={styles.heading} />
          <View style={styles.cards}>
            {Array.from({ length: 3 }, (_card, at) => (
              <View key={at} style={{ width: card, gap: Spacing.one }}>
                <Skeleton style={{ width: card, height: card, borderRadius: Spacing.two }} />
                <Skeleton style={[styles.line, { width: '80%' }]} />
              </View>
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  rows: {
    gap: Spacing.three,
    paddingVertical: Spacing.two,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
  },
  lines: {
    flex: 1,
    gap: Spacing.one + 2,
  },
  line: {
    height: 12,
    borderRadius: 6,
  },
  lineShort: {
    width: '35%',
  },
  shelves: {
    gap: Spacing.four,
    paddingVertical: Spacing.two,
  },
  shelf: {
    gap: Spacing.two,
  },
  heading: {
    width: 140,
    height: 18,
    borderRadius: 9,
  },
  cards: {
    flexDirection: 'row',
    gap: Spacing.three,
    overflow: 'hidden',
  },
});
