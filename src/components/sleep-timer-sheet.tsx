import { SymbolView } from 'expo-symbols';
import { useSyncExternalStore } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeOut, Keyframe } from 'react-native-reanimated';

import { GlassSurface } from '@/components/glass-surface';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import {
  clearSleepTimer,
  getQueueSnapshot,
  setSleepAfterTrack,
  setSleepTimer,
  subscribeToQueue,
} from '@/lib/player';

interface SleepTimerSheetProps {
  visible: boolean;
  onClose: () => void;
}

const OPEN_MS = 170;
const CLOSE_MS = 120;
const CARD_WIDTH = 320;

const OPEN = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 0.92 }] },
  100: { opacity: 1, transform: [{ scale: 1 }] },
}).duration(OPEN_MS);

/**
 * The lengths worth offering. Anything finer is fiddling at the point someone
 * is trying to fall asleep, and anything longer is just leaving it playing.
 */
const MINUTES = [15, 30, 45, 60];

/** Rounded up, so a timer set for 15 reads as 15 minutes rather than 14. */
function minutesLeft(sleepAt: number): number {
  return Math.max(1, Math.ceil((sleepAt - Date.now()) / 60_000));
}

export function SleepTimerSheet({ visible, onClose }: SleepTimerSheetProps) {
  const theme = useTheme();
  const queue = useSyncExternalStore(subscribeToQueue, getQueueSnapshot, getQueueSnapshot);
  const armed = queue.sleepAt != null || queue.sleepAfterTrack;

  const choose = (action: () => void) => {
    action();
    onClose();
  };

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel="Close" />
      <View style={styles.centre} pointerEvents="box-none">
        <Animated.View entering={OPEN} exiting={FadeOut.duration(CLOSE_MS)} style={styles.cardWrap}>
          <GlassSurface style={styles.card}>
            <ThemedText style={styles.title}>Sleep timer</ThemedText>
            {/* Says what is set rather than only offering to set something: the
                usual reason for opening this twice is to check. */}
            <ThemedText type="small" themeColor="textSecondary">
              {queue.sleepAfterTrack
                ? 'Stopping at the end of this song'
                : queue.sleepAt != null
                  ? `Stopping in about ${minutesLeft(queue.sleepAt)} min`
                  : 'Music keeps playing until you stop it'}
            </ThemedText>

            <View style={[styles.rule, { backgroundColor: theme.text + '1F' }]} />

            <View style={styles.minutes}>
              {MINUTES.map((minutes) => (
                <Pressable
                  key={minutes}
                  onPress={() => choose(() => setSleepTimer(minutes))}
                  style={({ pressed }) => [
                    styles.chip,
                    { backgroundColor: theme.backgroundElement },
                    pressed && styles.pressed,
                  ]}>
                  <ThemedText type="smallBold">{minutes} min</ThemedText>
                </Pressable>
              ))}
            </View>

            <Pressable
              onPress={() => choose(() => setSleepAfterTrack(true))}
              style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
              <SymbolView
                name={{ ios: 'music.note', android: 'music_note', web: 'music_note' }}
                size={22}
                tintColor={theme.text}
                fallback={<ThemedText>♪</ThemedText>}
              />
              <ThemedText>End of this song</ThemedText>
            </Pressable>

            {armed ? (
              <Pressable
                onPress={() => choose(clearSleepTimer)}
                style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
                <SymbolView
                  name={{ ios: 'xmark', android: 'close', web: 'close' }}
                  size={22}
                  tintColor={theme.danger}
                  fallback={<ThemedText style={{ color: theme.danger }}>×</ThemedText>}
                />
                <ThemedText style={{ color: theme.danger }}>Turn the timer off</ThemedText>
              </Pressable>
            ) : null}
          </GlassSurface>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    // Light, so the glass above still has something to take its look from.
    backgroundColor: '#00000059',
  },
  centre: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.four,
  },
  cardWrap: {
    width: '100%',
    maxWidth: CARD_WIDTH,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 12 },
    elevation: 12,
  },
  card: {
    borderRadius: Spacing.four,
    overflow: 'hidden',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.three,
    gap: Spacing.two,
  },
  title: {
    fontSize: 18,
    lineHeight: 23,
    fontWeight: '700',
  },
  rule: {
    height: StyleSheet.hairlineWidth,
  },
  minutes: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  chip: {
    flexGrow: 1,
    alignItems: 'center',
    borderRadius: Spacing.two,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three,
  },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    minHeight: 48,
  },
  pressed: {
    opacity: 0.6,
  },
});
