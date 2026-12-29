import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';

import { BACKDROP_GRADIENT_URI } from '@/components/backdrop-gradient';
import { useTheme } from '@/hooks/use-theme';

interface ArtworkBackdropProps {
  uri?: string;
}

/**
 * A wash of the cover art behind the player.
 *
 * The darkening towards the bottom is a stretched 1px-wide alpha ramp rather
 * than stacked translucent Views. Views can only step opacity band by band,
 * and every band edge lands on a pixel boundary as a visible seam - more bands
 * just meant more lines. An image is interpolated by the GPU, so it is smooth
 * at any height. `tintColor` treats it as a template: only its alpha matters,
 * so one asset works in both themes. expo-linear-gradient would be the
 * conventional answer but is a native dependency, and this needs no rebuild.
 */
export function ArtworkBackdrop({ uri }: ArtworkBackdropProps) {
  const theme = useTheme();
  if (!uri) return null;

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Image source={{ uri }} blurRadius={90} contentFit="cover" style={StyleSheet.absoluteFill} />
      {/* Even wash, so the art reads as colour rather than as a picture. */}
      <View
        style={[StyleSheet.absoluteFill, { backgroundColor: theme.background, opacity: 0.32 }]}
      />
      <Image
        source={{ uri: BACKDROP_GRADIENT_URI }}
        contentFit="fill"
        tintColor={theme.background}
        // Not all the way to a flat colour: the cover's own mix of colours
        // shows through behind the controls, as in BitChord.
        style={[styles.fade, { opacity: 0.7 }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '62%',
  },
});
