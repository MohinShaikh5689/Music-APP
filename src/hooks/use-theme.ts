/**
 * Learn more about light and dark modes:
 * https://docs.expo.dev/guides/color-schemes/
 */

import { createContext, use } from 'react';

import { Colors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';

export type Palette = { [K in keyof typeof Colors.light]: string };

/**
 * Replaces the light or dark palette for everything below it. The now playing
 * screen uses it to dress itself - text, sliders, buttons, the sheets it
 * opens - in the colours of the cover, the way Apple Music does, without each
 * of those components having to know.
 */
export const ThemeOverride = createContext<Palette | null>(null);

export function useTheme(): Palette {
  const override = use(ThemeOverride);
  const scheme = useColorScheme();
  if (override) return override;
  const theme = scheme === 'unspecified' ? 'light' : scheme;

  return Colors[theme];
}
