import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useTheme } from '@/hooks/use-theme';
import { mixHex } from '@/lib/player-palette';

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

/**
 * A see-through colour laid onto the page's own, as one solid colour.
 *
 * The player and the coloured pages use translucent white for their surfaces,
 * which is right over glass - it picks up the colour beneath - and wrong as a
 * plain fill: the menu in the player and the mini player over a busy page
 * became see-through panels with whatever was behind showing through. Laid
 * onto the page colour once, it is the same tone as a solid Material surface.
 */
function opaque(colour: string, under: string): string {
  if (!/^#[0-9a-fA-F]{8}$/.test(colour) || !/^#[0-9a-fA-F]{6}/.test(under)) return colour;
  return mixHex(under.slice(0, 7), colour.slice(0, 7), parseInt(colour.slice(7, 9), 16) / 255);
}

export function GlassSurface({ style, tintColor, children }: GlassSurfaceProps) {
  const theme = useTheme();

  if (!supportsGlass) {
    return (
      <View
        style={[
          style,
          { backgroundColor: opaque(tintColor ?? theme.backgroundElement, theme.background) },
        ]}>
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
