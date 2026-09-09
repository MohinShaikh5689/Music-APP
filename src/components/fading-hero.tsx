import { Image } from 'expo-image';
import { useState } from 'react';
import { Platform, StyleSheet, View, type LayoutChangeEvent } from 'react-native';

import { FULL_FADE_GRADIENT_URI } from '@/components/backdrop-gradient';
import { useTheme } from '@/hooks/use-theme';

/** The share of the picture's height that dissolves into blur. */
const SOFT_BAND = '46%';
/** Blend modes are a native-only feature; see the note on the cross-fade. */
const canBlend = Platform.OS !== 'web';

interface FadingHeroProps {
  uri?: string;
  /** Used until the file loads: the header art is 1557x648, covers are square. */
  fallbackAspect: number;
  onHeightChange?: (height: number) => void;
}

/**
 * The artist page header: the whole picture at its own proportions, softening
 * into blur towards its bottom edge so it melts into the page instead of
 * ending on a line.
 *
 * There is no mask primitive in React Native - MaskedView and SVG are both
 * native modules - so the softening is a weighted sum rather than a cut-out.
 * A blurred copy is faded out towards the top by a gradient in `multiply`,
 * the sharp copy is faded out towards the bottom by the opposite gradient,
 * and the two are added with `plus-lighter`. The weights sum to one at every
 * row, so it reads as a straight cross-fade with no shift in brightness.
 *
 * Both overlays cover only the bottom band, where the gradients actually do
 * something. That also limits the damage if a platform ignores blend modes:
 * the top of the picture is untouched either way.
 */
export function FadingHero({ uri, fallbackAspect, onHeightChange }: FadingHeroProps) {
  // The picture is shown at its own aspect ratio, which is not known until it
  // loads - `cover` would crop the image the caller asked to see whole.
  const [aspect, setAspect] = useState(fallbackAspect);

  if (!uri) return null;

  const source = { uri };
  const onLoad = ({ source: loaded }: { source?: { width: number; height: number } | null }) => {
    if (loaded?.width && loaded?.height) setAspect(loaded.width / loaded.height);
  };
  const onLayout = (event: LayoutChangeEvent) => onHeightChange?.(event.nativeEvent.layout.height);

  return (
    <View style={[styles.frame, { aspectRatio: aspect }]} onLayout={onLayout}>
      <Image source={source} onLoad={onLoad} contentFit="contain" style={StyleSheet.absoluteFill} />

      {canBlend && (
        <>
          <View
            style={[
              styles.band,
              styles.multiply,
              { experimental_backgroundImage: 'linear-gradient(to bottom, #fff, #000)' },
            ]}
          />
          <View style={[styles.band, styles.blurLayer]}>
            <Image
              source={source}
              contentFit="contain"
              blurRadius={18}
              style={[StyleSheet.absoluteFill, { top: `-${100 / 0.46 - 100}%` }]}
            />
            <View
              style={[
                StyleSheet.absoluteFill,
                styles.multiply,
                { experimental_backgroundImage: 'linear-gradient(to bottom, #000, #fff)' },
              ]}
            />
          </View>
        </>
      )}
    </View>
  );
}

/**
 * The page's background below the header: the picture's own colours carried
 * on down and faded into the app background, so the artwork does not stop
 * dead against flat black.
 *
 * It is the picture itself, stretched far past its own height and blurred
 * into a wash - so the colour at the top of the wash is the colour at the
 * bottom of the picture, and the two meet without a seam. Sampling a dominant
 * colour instead would need pixel access, which is a native module.
 */
export function HeroColorWash({ uri, top, height }: { uri?: string; top: number; height: number }) {
  const theme = useTheme();
  if (!uri || !top) return null;

  return (
    <View style={[styles.wash, { top, height }]} pointerEvents="none">
      <Image
        source={{ uri }}
        contentFit="fill"
        blurRadius={60}
        style={[styles.washArt, { height: height * 2.4 }]}
      />
      <Image
        source={{ uri: FULL_FADE_GRADIENT_URI }}
        contentFit="fill"
        tintColor={theme.background}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    width: '100%',
    // Keeps the cross-fade's `plus-lighter` inside the picture instead of
    // letting it add itself to the page behind.
    isolation: 'isolate',
  },
  band: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: SOFT_BAND,
    overflow: 'hidden',
  },
  multiply: {
    mixBlendMode: 'multiply',
  },
  blurLayer: {
    // Its own group, so its gradient multiplies only the blurred copy; the
    // group as a whole is then added to the sharp picture underneath.
    isolation: 'isolate',
    mixBlendMode: 'plus-lighter',
  },
  wash: {
    position: 'absolute',
    left: 0,
    right: 0,
    overflow: 'hidden',
  },
  washArt: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
});
