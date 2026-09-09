import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';

import { FULL_FADE_GRADIENT_URI } from '@/components/backdrop-gradient';

/** How much of the artwork's colour shows at the top of the page. */
const STRENGTH = 0.85;

/**
 * Washes a page in a colour taken from its artwork, strongest at the top and
 * gone by the bottom. A stretched alpha ramp rather than stacked views: the
 * GPU interpolates it, and every band edge of the other approach shows as a
 * seam.
 */
export function ColorTint({ tint }: { tint: string | null }) {
  if (!tint) return null;

  return (
    <View style={styles.wrap} pointerEvents="none">
      <Image
        source={{ uri: FULL_FADE_GRADIENT_URI }}
        contentFit="fill"
        tintColor={tint}
        style={styles.ramp}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    opacity: STRENGTH,
  },
  ramp: {
    flex: 1,
    // The ramp is drawn strongest at its bottom edge; a page wants it
    // strongest at the top.
    transform: [{ scaleY: -1 }],
  },
});
