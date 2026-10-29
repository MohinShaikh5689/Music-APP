import { SymbolView } from 'expo-symbols';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GlassSurface } from '@/components/glass-surface';
import { ThemedText } from '@/components/themed-text';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { applyUpdate, useUpdates, watchForUpdates } from '@/lib/updates';

/**
 * Says a new version has been downloaded, and offers to restart into it.
 *
 * Offered rather than done: restarting stops the music, and whoever is
 * listening should choose when. Ignored, the update is used from the next
 * launch anyway, so closing this loses nothing.
 */
export function UpdateBanner() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { isUpdatePending } = useUpdates();
  const [dismissed, setDismissed] = useState(false);
  const [restarting, setRestarting] = useState(false);

  useEffect(() => watchForUpdates(), []);

  if (!isUpdatePending || dismissed) return null;

  return (
    <Animated.View
      entering={FadeInUp.duration(320)}
      exiting={FadeOutUp.duration(200)}
      pointerEvents="box-none"
      style={[styles.wrap, { top: insets.top + Spacing.two }]}>
      <GlassSurface style={styles.bar}>
        <View style={styles.inner}>
          <View style={[styles.badge, { backgroundColor: theme.accent }]}>
            <SymbolView
              name={{ ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' }}
              size={15}
              tintColor={theme.accentText}
              fallback={<ThemedText style={{ color: theme.accentText }}>✦</ThemedText>}
            />
          </View>
          <View style={styles.text}>
            <ThemedText type="smallBold">A new version is ready</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              Restart now, or it&apos;s used next time.
            </ThemedText>
          </View>
          <Pressable
            onPress={() => {
              setRestarting(true);
              applyUpdate().catch(() => setRestarting(false));
            }}
            disabled={restarting}
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.restart,
              { backgroundColor: theme.accent },
              (pressed || restarting) && styles.pressed,
            ]}>
            <ThemedText type="smallBold" style={{ color: theme.accentText }}>
              Restart
            </ThemedText>
          </Pressable>
          <Pressable
            onPress={() => setDismissed(true)}
            hitSlop={10}
            accessibilityLabel="Later"
            style={({ pressed }) => pressed && styles.pressed}>
            <SymbolView
              name={{ ios: 'xmark', android: 'close', web: 'close' }}
              size={14}
              tintColor={theme.textSecondary}
              fallback={<ThemedText themeColor="textSecondary">✕</ThemedText>}
            />
          </Pressable>
        </View>
      </GlassSurface>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    paddingHorizontal: Spacing.three,
    alignItems: 'center',
    zIndex: 500,
  },
  bar: {
    width: '100%',
    maxWidth: MaxContentWidth,
    borderRadius: 22,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 10,
  },
  inner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingVertical: Spacing.two + 2,
    paddingHorizontal: Spacing.three,
  },
  badge: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: {
    flex: 1,
  },
  restart: {
    borderRadius: 999,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one + 2,
  },
  pressed: {
    opacity: 0.6,
  },
});
