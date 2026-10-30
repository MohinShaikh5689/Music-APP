import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GlassSurface } from '@/components/glass-surface';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { getToast, subscribeToToast } from '@/lib/toast';

/** Clears the mini player and the tab bar under it. */
const ABOVE_BOTTOM = 150;

/** The confirmation showToast() raises, mounted once at the root. */
export function Toast() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const toast = useSyncExternalStore(subscribeToToast, getToast, getToast);
  if (!toast) return null;
  return (
    <Animated.View
      key={toast.id}
      entering={FadeInDown.duration(220)}
      exiting={FadeOutDown.duration(180)}
      pointerEvents="none"
      style={[styles.wrap, { bottom: insets.bottom + ABOVE_BOTTOM }]}>
      <GlassSurface style={styles.pill}>
        <View style={styles.inner}>
          {toast.icon ? (
            <SymbolView
              name={toast.icon as SymbolViewProps['name']}
              size={16}
              tintColor={theme.text}
            />
          ) : null}
          <ThemedText type="smallBold" numberOfLines={1} style={styles.text}>
            {toast.text}
          </ThemedText>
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
    alignItems: 'center',
    zIndex: 600,
  },
  pill: {
    borderRadius: 999,
    overflow: 'hidden',
    maxWidth: '86%',
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
  },
  inner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two + 2,
  },
  text: {
    flexShrink: 1,
  },
});
