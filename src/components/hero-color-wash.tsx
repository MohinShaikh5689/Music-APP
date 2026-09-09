import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';

import { FULL_FADE_GRADIENT_URI } from '@/components/backdrop-gradient';
import { useTheme } from '@/hooks/use-theme';

/**
 * How far the artwork is stretched vertically. Only the sliver of it left
 * showing is what carries the colour: at 24x that is the bottom twenty-fifth
 * of the picture, which holds no recognisable shapes. An earlier attempt
 * stretched it barely more than twice, and it read as a second, blurrier copy
 * of the header sitting under the first.
 */
const STRETCH = 24;

interface HeroColorWashProps {
  uri?: string;
  /** Where the picture ends. */
  top: number;
  height: number;
}

/**
 * Carries the artwork's colour on down the page below the header, fading into
 * the app background, so the picture does not stop dead against flat black.
 *
 * It is the picture itself, stretched until only its bottom edge is in frame
 * and blurred - so the colour at the top of the wash is the colour the
 * picture ends on, and the join is invisible without any fade over the
 * photograph. Sampling a dominant colour instead would mean reading pixels,
 * which is a native module.
 */
export function HeroColorWash({ uri, top, height }: HeroColorWashProps) {
  const theme = useTheme();
  if (!uri || !top) return null;

  return (
    <View style={[styles.wash, { top, height }]} pointerEvents="none">
      <Image
        source={{ uri }}
        contentFit="fill"
        blurRadius={60}
        style={[styles.art, { height: height * STRETCH }]}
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
  wash: {
    position: 'absolute',
    left: 0,
    right: 0,
    overflow: 'hidden',
  },
  art: {
    position: 'absolute',
    left: 0,
    right: 0,
    // Anchored at the bottom, so the part of the picture left in frame is the
    // strip along its bottom edge.
    bottom: 0,
  },
});
