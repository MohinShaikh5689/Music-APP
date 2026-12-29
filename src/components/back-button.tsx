import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { Pressable, StyleSheet, View } from 'react-native';

import { GlassSurface } from '@/components/glass-surface';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { MATERIAL, ripple } from '@/lib/ripple';

const SIZE = 40;

/**
 * The back button that floats over a pushed page's top-left corner, in
 * Liquid Glass where there is glass - one component, so every page's matches.
 */
export function BackButton({ top }: { top: number }) {
  const theme = useTheme();
  return (
    <View style={[styles.wrap, { top }]}>
      <GlassSurface style={styles.circle}>
        <Pressable
          onPress={() => router.back()}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Back"
          android_ripple={ripple(theme.text + '1F')}
          style={({ pressed }) => [styles.fill, pressed && !MATERIAL && styles.pressed]}>
          <SymbolView
            name={{ ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' }}
            size={19}
            weight="semibold"
            tintColor={theme.text}
          />
        </Pressable>
      </GlassSurface>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: Spacing.three,
    zIndex: 10,
  },
  circle: {
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    overflow: 'hidden',
  },
  fill: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.6,
  },
});
