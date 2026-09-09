import { Image } from 'expo-image';
import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { BACKDROP_GRADIENT_URI } from '@/components/backdrop-gradient';
import { useTheme } from '@/hooks/use-theme';

/** Where the picture stops being sharp and starts dissolving into blur. */
const SHARP_UNTIL = '52%';

/**
 * The artist page header: the whole picture, uncropped, softening into blur
 * towards its bottom edge so it melts into the page instead of ending on a
 * line.
 *
 * There is no mask primitive in React Native - MaskedView and SVG are both
 * native modules - so the softening is a weighted sum instead of a cut-out.
 * A blurred copy is darkened towards the top by a gradient in `multiply`, the
 * sharp copy is darkened towards the bottom by the opposite gradient, and the
 * two are added with `plus-lighter`. The weights sum to one everywhere, so
 * the result is a straight cross-fade from sharp to blurred with no change in
 * brightness. `isolation` keeps the blurred copy's own multiply from reaching
 * the layer underneath it.
 */
export function FadingHero({ uri, fallbackAspect }: { uri?: string; fallbackAspect: number }) {
  const theme = useTheme();
  // The header image is 1557x648 and covers are square, so the aspect is not
  // known until the file loads. Showing it at its own ratio is the whole
  // point here - `cover` would crop the picture the caller asked to see.
  const [aspect, setAspect] = useState(fallbackAspect);

  if (!uri) return null;

  const source = { uri };
  const onLoad = ({ source: loaded }: { source?: { width: number; height: number } | null }) => {
    if (loaded?.width && loaded?.height) setAspect(loaded.width / loaded.height);
  };

  return (
    <View style={[styles.frame, { aspectRatio: aspect }]}>
      <Image source={source} onLoad={onLoad} contentFit="contain" style={StyleSheet.absoluteFill} />

      {/* react-native-web maps neither blend modes nor gradient backgrounds,
          so the web build keeps the plain picture. */}
      {Platform.OS !== 'web' && (
        <View style={styles.crossFade}>
          <View
            style={[
              StyleSheet.absoluteFill,
              {
                experimental_backgroundImage: `linear-gradient(to bottom, #fff ${SHARP_UNTIL}, #000 100%)`,
              },
              styles.multiply,
            ]}
          />
          <View style={styles.blurLayer}>
            <Image
              source={source}
              contentFit="contain"
              blurRadius={22}
              style={StyleSheet.absoluteFill}
            />
            <View
              style={[
                StyleSheet.absoluteFill,
                {
                  experimental_backgroundImage: `linear-gradient(to bottom, #000 ${SHARP_UNTIL}, #fff 100%)`,
                },
                styles.multiply,
              ]}
            />
          </View>
        </View>
      )}

      {/* Just enough of a wash at the very bottom edge to close the gap
          between the blurred picture and the page's own backdrop. */}
      <Image
        source={{ uri: BACKDROP_GRADIENT_URI }}
        contentFit="fill"
        tintColor={theme.background}
        style={styles.hem}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    width: '100%',
  },
  crossFade: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    // Confines the multiply below to this group rather than the picture.
    isolation: 'isolate',
  },
  multiply: {
    mixBlendMode: 'multiply',
  },
  blurLayer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    isolation: 'isolate',
    mixBlendMode: 'plus-lighter',
  },
  hem: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '22%',
    opacity: 0.5,
  },
});
