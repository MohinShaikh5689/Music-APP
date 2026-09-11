import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useTheme } from '@/hooks/use-theme';

interface GlassSurfaceProps {
  style?: StyleProp<ViewStyle>;
  /**
   * Tints the glass, for a surface that is selected. It doubles as the fill
   * where liquid glass is unavailable, so a selected control still reads as
   * selected rather than flattening into the unselected ones.
   */
  tintColor?: string;
  children: ReactNode;
}

// Liquid glass needs iOS 26; everywhere else (older iOS, Android, web) falls
// back to a solid themed surface rather than a transparent one, which would
// otherwise leave the content unreadable over whatever is behind it.
const supportsGlass = isLiquidGlassAvailable();

/**
 * Whether the real material is in play, for the few places that have to dress
 * differently around it - a scrim behind glass has to stay light, because the
 * glass samples whatever is behind it and a heavy one turns it into flat grey.
 */
export const supportsLiquidGlass = supportsGlass;

export function GlassSurface({ style, tintColor, children }: GlassSurfaceProps) {
  const theme = useTheme();

  if (!supportsGlass) {
    return (
      <View style={[style, { backgroundColor: tintColor ?? theme.backgroundElement }]}>
        {children}
      </View>
    );
  }
  return (
    <GlassView style={[style, styles.glass]} glassEffectStyle="regular" tintColor={tintColor}>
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
