import { router, useLocalSearchParams } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ErrorBanner } from '@/components/error-banner';
import { ExploreShelfView, useShelfActions } from '@/components/explore-shelf';
import { MiniPlayer, useListBottomPadding } from '@/components/mini-player';
import { SkeletonShelves } from '@/components/skeleton';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { ThemeOverride } from '@/hooks/use-theme';
import { friendlyError } from '@/lib/friendly-error';
import { getMoodPage, type ExploreShelf } from '@/lib/music';
import { mixHex, pagePalette } from '@/lib/player-palette';

/**
 * One mood or genre: its playlists, in its own colour. Opened from a tile on
 * the Explore tab.
 */
export default function MoodPage() {
  const { browseId, params, title, colour } = useLocalSearchParams<{
    browseId: string;
    params?: string;
    title?: string;
    colour?: string;
  }>();
  const insets = useSafeAreaInsets();
  const listBottomPadding = useListBottomPadding(false);
  const actions = useShelfActions();
  const [shelves, setShelves] = useState<ExploreShelf[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);

  // The whole page in the category's colour, as its tile was.
  const palette = useMemo(() => pagePalette(colour || '#6E56CF'), [colour]);
  const glow = useMemo(() => mixHex(colour || '#6E56CF', palette.background, 0.35), [colour, palette]);

  useEffect(() => {
    if (!browseId) return;
    let cancelled = false;
    getMoodPage(browseId, params || undefined)
      .then((next) => {
        if (cancelled) return;
        setShelves(next);
        setLoadError(null);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(friendlyError(err, 'Could not load this category'));
      })
      .finally(() => {
        if (!cancelled) setRefreshing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [browseId, params, reloadToken]);

  const refresh = useCallback(() => {
    setRefreshing(true);
    setReloadToken((token) => token + 1);
  }, []);

  return (
    <ThemeOverride value={palette}>
      <ThemedView style={styles.container}>
        <View
          pointerEvents="none"
          style={[
            styles.glow,
            { experimental_backgroundImage: `linear-gradient(180deg, ${glow}, ${palette.background})` },
          ]}
        />
        <FlatList
          data={shelves ?? []}
          keyExtractor={(shelf, i) => `${i}-${shelf.title}`}
          showsVerticalScrollIndicator={false}
          style={styles.list}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={palette.text} />
          }
          contentContainerStyle={{ paddingTop: insets.top + 56, paddingBottom: listBottomPadding }}
          ListHeaderComponent={
            <View style={styles.header}>
              <ThemedText style={styles.title} numberOfLines={2}>
                {title ?? 'Explore'}
              </ThemedText>
              <ErrorBanner
                message={actions.error ?? loadError}
                onRetry={loadError ? refresh : undefined}
              />
            </View>
          }
          ListEmptyComponent={
            shelves === null && !loadError ? (
              <SkeletonShelves card={148} />
            ) : shelves?.length === 0 ? (
              <ThemedText themeColor="textSecondary" style={styles.empty}>
                Nothing here right now.
              </ThemedText>
            ) : null
          }
          renderItem={({ item }) => <ExploreShelfView shelf={item} actions={actions} />}
        />

        <Pressable
          onPress={() => router.back()}
          hitSlop={12}
          accessibilityLabel="Back"
          style={({ pressed }) => [
            styles.back,
            { top: insets.top + Spacing.one, backgroundColor: '#FFFFFF26' },
            pressed && styles.pressed,
          ]}>
          <SymbolView
            name={{ ios: 'chevron.left', android: 'chevron_left', web: 'chevron_left' }}
            size={20}
            tintColor={palette.text}
            fallback={<ThemedText>‹</ThemedText>}
          />
        </Pressable>

        <MiniPlayer hasTabBar={false} />
      </ThemedView>
    </ThemeOverride>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  glow: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 420,
  },
  list: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: MaxContentWidth,
  },
  header: {
    paddingHorizontal: Spacing.three,
    gap: Spacing.two,
  },
  title: {
    fontSize: 34,
    letterSpacing: -0.8,
    lineHeight: 40,
    fontWeight: '800',
  },
  empty: {
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.four,
  },
  back: {
    position: 'absolute',
    left: Spacing.three,
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.6,
  },
});
