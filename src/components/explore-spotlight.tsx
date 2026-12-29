import { Image } from 'expo-image';
import { useIsFocused } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { PressableScale } from '@/components/pressable-scale';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { artworkUrl, FULL_ART_PX } from '@/lib/artwork';
import type { HomeItem } from '@/lib/music';

const GAP = Spacing.two + 4;
const PEEK = 20;
const ADVANCE_MS = 5000;

/**
 * The first few releases as big covers that turn over by themselves, at the
 * top of Explore. Stops for good once it is swiped: someone looking through it
 * does not want it moving under their thumb.
 */
export function ExploreSpotlight({
  items,
  width,
  onOpen,
}: {
  items: HomeItem[];
  width: number;
  onOpen: (item: HomeItem) => void;
}) {
  const theme = useTheme();
  const focused = useIsFocused();
  const scroller = useRef<ScrollView>(null);
  const [page, setPage] = useState(0);
  const [touched, setTouched] = useState(false);
  const cardWidth = Math.min(width - Spacing.three * 2 - PEEK, 460);
  const step = cardWidth + GAP;

  useEffect(() => {
    if (!focused || touched || items.length < 2) return;
    const timer = setTimeout(() => {
      const next = (page + 1) % items.length;
      scroller.current?.scrollTo({ x: next * step, animated: true });
      setPage(next);
    }, ADVANCE_MS);
    return () => clearTimeout(timer);
  }, [focused, touched, page, items.length, step]);

  return (
    <View style={styles.wrap}>
      <ScrollView
        ref={scroller}
        horizontal
        showsHorizontalScrollIndicator={false}
        snapToInterval={step}
        decelerationRate="fast"
        onScrollBeginDrag={() => setTouched(true)}
        onMomentumScrollEnd={(event) =>
          setPage(
            Math.max(
              0,
              Math.min(items.length - 1, Math.round(event.nativeEvent.contentOffset.x / step))
            )
          )
        }
        contentContainerStyle={styles.row}>
        {items.map((item) => (
          <PressableScale
            key={item.id}
            scale={0.98}
            onPress={() => onOpen(item)}
            accessibilityRole="button"
            accessibilityLabel={item.title}
            style={[
              styles.card,
              {
                width: cardWidth,
                height: cardWidth * 0.62,
                backgroundColor: theme.backgroundElement,
              },
            ]}>
            <Image
              transition={220}
              source={{ uri: artworkUrl(item.thumbnailUrl, FULL_ART_PX) }}
              contentFit="cover"
              style={StyleSheet.absoluteFill}
            />
            <View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                {
                  experimental_backgroundImage:
                    'linear-gradient(180deg, #00000000 35%, #000000D9)',
                },
              ]}
            />
            <ThemedText numberOfLines={2} style={styles.title}>
              {item.title}
            </ThemedText>
            {item.subtitle ? (
              <ThemedText type="small" numberOfLines={1} style={styles.subtitle}>
                {item.subtitle}
              </ThemedText>
            ) : null}
          </PressableScale>
        ))}
      </ScrollView>
      <View style={styles.dots}>
        {items.map((item, index) => (
          <View
            key={item.id}
            style={[
              styles.dot,
              index === page
                ? { width: 18, backgroundColor: theme.accent }
                : { backgroundColor: theme.backgroundSelected },
            ]}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    paddingTop: Spacing.three,
    gap: Spacing.two + 2,
  },
  row: {
    gap: GAP,
    paddingHorizontal: Spacing.three,
  },
  card: {
    borderRadius: 20,
    overflow: 'hidden',
    justifyContent: 'flex-end',
    padding: Spacing.three,
  },
  title: {
    color: '#FFFFFF',
    fontSize: 22,
    lineHeight: 27,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  subtitle: {
    color: '#FFFFFFCC',
  },
  dots: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 6,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
});
