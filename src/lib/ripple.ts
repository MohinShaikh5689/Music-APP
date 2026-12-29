import { Platform, type PressableAndroidRippleConfig } from 'react-native';

/** Android, where touch feedback is Material's ripple rather than dimming. */
export const MATERIAL = Platform.OS === 'android';

/**
 * Material's ink ripple for a Pressable, or nothing on iOS.
 *
 * Foreground by default, so it washes over a cover image too rather than
 * hiding behind it. Borderless for a bare glyph, where it spreads past the
 * icon because there is no edge for it to respect.
 */
export function ripple(color: string, borderless = false): PressableAndroidRippleConfig | undefined {
  if (!MATERIAL) return undefined;
  return borderless ? { color, borderless: true } : { color, foreground: true };
}
