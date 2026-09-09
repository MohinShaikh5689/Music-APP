import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useTheme } from '@/hooks/use-theme';

interface GlassSurfaceProps {
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}

// Liquid glass needs iOS 26; everywhere else (older iOS, Android, web) falls
// back to a solid themed surface rather than a transparent one, which would
// otherwise leave the content unreadable over whatever is behind it.
const supportsGlass = isLiquidGlassAvailable();

export function GlassSurface({ style, children }: GlassSurfaceProps) {
  const theme = useTheme();

  if (!supportsGlass) {
    return <View style={[style, { backgroundColor: theme.backgroundElement }]}>{children}</View>;
  }
  return (
    <GlassView style={[style, styles.glass]} glassEffectStyle="regular">
      {children}
    </GlassView>
  );
}

const styles = StyleSheet.create({
  glass: {
    // The effect provides its own material; a background colour would hide it.
    backgroundColor: 'transparent',
  },
});
