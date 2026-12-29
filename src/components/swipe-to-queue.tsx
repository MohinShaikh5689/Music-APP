import { SymbolView } from 'expo-symbols';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { selectionFeedback, tapFeedback } from '@/lib/haptics';
import type { TrackSummary } from '@/lib/music';
import { addToQueue, playNext } from '@/lib/player';
import { showToast } from '@/lib/toast';

/** How far a row has to travel before letting go does something. */
const TRIGGER = 84;
/** Past this the row follows the finger at a fraction, so it never runs off. */
const STRETCH = 150;
const BACK = { damping: 22, stiffness: 260 } as const;
/** Apple Music's colour for "Play Last". */
const PLAY_LAST = '#FF9500';

/**
 * A song row that can be swiped, as in Apple Music: right to play it next,
 * left to add it to the end of the queue.
 *
 * The actions are drawn in the space the row leaves behind as it slides,
 * rather than under it, so the row needs no background of its own and the
 * page's colour shows through it as before. The swipe only claims a drag that
 * is clearly sideways, so the list still scrolls and a tap still plays.
 */
export function SwipeToQueue({
  track,
  children,
  enabled = true,
}: {
  track: TrackSummary;
  children: ReactNode;
  enabled?: boolean;
}) {
  const theme = useTheme();
  const x = useSharedValue(0);
  const armed = useSharedValue(0);

  const queueNext = () => {
    tapFeedback();
    playNext(track).catch(() => {});
    showToast(`Playing next: ${track.title}`, {
      ios: 'text.insert',
      android: 'playlist_play',
      web: 'playlist_play',
    });
  };
  const queueLast = () => {
    tapFeedback();
    addToQueue(track).catch(() => {});
    showToast(`Added to the queue: ${track.title}`, {
      ios: 'text.append',
      android: 'queue_music',
      web: 'queue_music',
    });
  };

  const pan = Gesture.Pan()
    .enabled(enabled)
    .activeOffsetX([-16, 16])
    .failOffsetY([-12, 12])
    .onUpdate((event) => {
      const t = event.translationX;
      const reach = Math.abs(t);
      const eased = reach <= STRETCH ? reach : STRETCH + (reach - STRETCH) * 0.25;
      x.set(Math.sign(t) * eased);
      // A tick as the row crosses the point of no return, either way.
      const nowArmed = reach >= TRIGGER ? Math.sign(t) : 0;
      if (nowArmed !== armed.get()) {
        armed.set(nowArmed);
        if (nowArmed !== 0) runOnJS(selectionFeedback)();
      }
    })
    .onEnd(() => {
      const side = armed.get();
      if (side > 0) runOnJS(queueNext)();
      else if (side < 0) runOnJS(queueLast)();
    })
    .onFinalize(() => {
      armed.set(0);
      x.set(withSpring(0, BACK));
    });

  const rowStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  const leftStyle = useAnimatedStyle(() => ({
    width: Math.max(x.value, 0),
    opacity: Math.min(Math.max(x.value, 0) / TRIGGER, 1),
  }));
  const rightStyle = useAnimatedStyle(() => ({
    width: Math.max(-x.value, 0),
    opacity: Math.min(Math.max(-x.value, 0) / TRIGGER, 1),
  }));

  return (
    // Stretched across, whatever the parent's alignment: on a page that
    // centres its content, a wrapper the width of nothing collapsed the row
    // inside it and its title with it.
    <View style={styles.wrap}>
      <Animated.View
        pointerEvents="none"
        style={[styles.action, styles.left, { backgroundColor: theme.accent }, leftStyle]}>
        <SymbolView
          name={{ ios: 'text.insert', android: 'playlist_play', web: 'playlist_play' }}
          size={20}
          tintColor={theme.accentText}
          fallback={<ThemedText style={{ color: theme.accentText }}>↱</ThemedText>}
        />
      </Animated.View>
      <Animated.View
        pointerEvents="none"
        style={[styles.action, styles.right, { backgroundColor: PLAY_LAST }, rightStyle]}>
        <SymbolView
          name={{ ios: 'text.append', android: 'queue_music', web: 'queue_music' }}
          size={20}
          tintColor="#FFFFFF"
          fallback={<ThemedText style={{ color: '#FFFFFF' }}>↧</ThemedText>}
        />
      </Animated.View>
      <GestureDetector gesture={pan}>
        <Animated.View style={rowStyle}>{children}</Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignSelf: 'stretch',
  },
  action: {
    position: 'absolute',
    top: Spacing.one,
    bottom: Spacing.one,
    borderRadius: Spacing.two,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  left: {
    left: 0,
  },
  right: {
    right: 0,
  },
});
