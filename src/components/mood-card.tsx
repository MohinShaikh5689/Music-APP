import { StyleSheet, View } from 'react-native';

import { PressableScale } from '@/components/pressable-scale';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import type { MoodCategory } from '@/lib/music';
import { mixHex } from '@/lib/player-palette';

/** Card shape, wider than tall, as BitChord's and Apple Music's genre tiles. */
export const MOOD_CARD_ASPECT = 1.72;

/** For categories YouTube sends without a colour of their own. */
const FALLBACKS = ['#E5484D', '#F76B15', '#FFC53D', '#46A758', '#12A594', '#0090FF', '#6E56CF', '#D6409F'];

function fallbackColour(title: string): string {
  let hash = 0;
  for (const char of title) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return FALLBACKS[Math.abs(hash) % FALLBACKS.length];
}

/**
 * A mood or genre as a tile in its own colour: a diagonal from YouTube's
 * colour for it into a deeper shade, with the name in white on top. YouTube's
 * colours are pastel, so the deep end is what keeps white type readable.
 */
export function MoodCard({
  category,
  width,
  onPress,
}: {
  category: MoodCategory;
  width: number;
  onPress: () => void;
}) {
  const base = category.colour ?? fallbackColour(category.title);
  const top = mixHex(base, '#000000', 0.12);
  const bottom = mixHex(base, '#000000', 0.55);
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={category.title}
      style={[
        styles.card,
        {
          width,
          height: width / MOOD_CARD_ASPECT,
          experimental_backgroundImage: `linear-gradient(135deg, ${top}, ${bottom})`,
        },
      ]}>
      {/* A soft sheen in the corner the light comes from. */}
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { experimental_backgroundImage: 'linear-gradient(160deg, #FFFFFF2E, #FFFFFF00 55%)' },
        ]}
      />
      <ThemedText numberOfLines={2} style={styles.title}>
        {category.title}
      </ThemedText>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: Spacing.three - 4,
    overflow: 'hidden',
    padding: Spacing.three - 2,
    justifyContent: 'flex-end',
  },
  title: {
    color: '#FFFFFF',
    fontSize: 17,
    lineHeight: 21,
    fontWeight: '700',
    letterSpacing: -0.2,
    textShadowColor: '#00000059',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 6,
  },
});
