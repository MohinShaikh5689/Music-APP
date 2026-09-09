import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';

import { useTheme } from '@/hooks/use-theme';

interface ArtworkBackdropProps {
  uri?: string;
}

// React Native has no gradient primitive and expo-linear-gradient would mean a
// native dependency (and a rebuild), so the darkening towards the bottom is
// built from stacked bands. Three bands read as three visible steps; enough
// thin ones on an eased curve read as a single smooth fade. They don't overlap,
// so each band's opacity is exactly the curve value rather than compounding.
const BAND_COUNT = 24;
const REGION = 0.62; // fraction of the screen the fade covers, from the bottom
const MAX_OPACITY = 0.42;

const BANDS = Array.from({ length: BAND_COUNT }, (_, index) => {
  const from = index / BAND_COUNT;
  const to = (index + 1) / BAND_COUNT;
  return {
    // Positioned from the bottom so the darkest band is flush with the edge.
    bottom: `${(1 - to) * REGION * 100}%` as const,
    height: `${(to - from) * REGION * 100 + 0.3}%` as const,
    opacity: MAX_OPACITY * Math.pow(to, 2),
  };
});

export function ArtworkBackdrop({ uri }: ArtworkBackdropProps) {
  const theme = useTheme();
  if (!uri) return null;

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Image
        source={{ uri }}
        blurRadius={90}
        contentFit="cover"
        style={StyleSheet.absoluteFill}
      />
      {/* Even wash so the art reads as a colour rather than a picture. */}
      <View
        style={[StyleSheet.absoluteFill, { backgroundColor: theme.background, opacity: 0.46 }]}
      />
      {BANDS.map((band, index) => (
        <View
          key={index}
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: band.bottom,
            height: band.height,
            backgroundColor: theme.background,
            opacity: band.opacity,
          }}
        />
      ))}
    </View>
  );
}
