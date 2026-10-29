import { router } from 'expo-router';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import {
  FlatList,
  RefreshControl,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ErrorBanner } from '@/components/error-banner';
import { ExploreShelfView, useShelfActions } from '@/components/explore-shelf';
import { MiniPlayer, useListBottomPadding } from '@/components/mini-player';
import { MoodCard } from '@/components/mood-card';
import { OfflineBanner } from '@/components/offline-banner';
import { SkeletonShelves } from '@/components/skeleton';
import { ProfileButton } from '@/components/profile-button';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { friendlyError } from '@/lib/friendly-error';
import {
  cachedExplore,
  getExplore,
  type ExplorePage,
  type ExploreShelf,
  type MoodCategory,
  type MoodSection,
} from '@/lib/music';
import { isOffline, subscribeToNetwork } from '@/lib/network';

const GUTTER = Spacing.three;
const GAP = Spacing.two + 4;

type Row =
  | { key: string; type: 'shelf'; shelf: ExploreShelf }
  | { key: string; type: 'moods'; section: MoodSection };

/**
 * Explore: what is trending and charting, and YouTube Music's moods and
 * genres as a grid of coloured tiles, each opening that category's playlists.
 * Laid out after BitChord's Explore and Apple Music's Browse.
 */
export default function ExploreScreen() {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const listBottomPadding = useListBottomPadding();
  const offline = useSyncExternalStore(subscribeToNetwork, isOffline, isOffline);
  const actions = useShelfActions();
  const [page, setPage] = useState<ExplorePage | null>(cachedExplore);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    getExplore()
      .then((next) => {
        if (cancelled) return;
        setPage(next);
        setLoadError(null);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(isOffline() ? null : friendlyError(err, 'Could not load Explore'));
      })
      .finally(() => {
        if (!cancelled) setRefreshing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadToken, offline]);

  const refresh = useCallback(() => {
    setRefreshing(true);
    setReloadToken((token) => token + 1);
  }, []);

  const openMood = useCallback((category: MoodCategory) => {
    router.push({
      pathname: '/mood',
      params: {
        browseId: category.browseId,
        params: category.params ?? '',
        title: category.title,
        colour: category.colour ?? '',
      },
    });
  }, []);

  // The first shelf leads, then the moods - the reason to open this tab -
  // then everything else.
  const shelves = page?.shelves ?? [];
  const rows: Row[] = [
    ...shelves.slice(0, 1).map((shelf, i) => ({ key: `s${i}`, type: 'shelf' as const, shelf })),
    ...(page?.moods ?? []).map((section, i) => ({ key: `m${i}`, type: 'moods' as const, section })),
    ...shelves.slice(1).map((shelf, i) => ({ key: `s${i + 1}`, type: 'shelf' as const, shelf })),
  ];

  const contentWidth = Math.min(width, MaxContentWidth);
  const tileWidth = (contentWidth - GUTTER * 2 - GAP) / 2;

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <FlatList
          data={rows}
          keyExtractor={(row) => row.key}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.text} />
          }
          contentContainerStyle={{ paddingBottom: listBottomPadding }}
          ListHeaderComponent={
            <View style={styles.header}>
              <View style={styles.titleRow}>
                <ThemedText style={styles.title}>Explore</ThemedText>
                <ProfileButton />
              </View>
              <OfflineBanner />
              <ErrorBanner message={actions.error ?? loadError} onRetry={loadError ? refresh : undefined} />
            </View>
          }
          ListFooterComponent={page === null && !loadError ? <SkeletonShelves card={148} /> : null}
          initialNumToRender={3}
          windowSize={7}
          renderItem={({ item }) =>
            item.type === 'shelf' ? (
              <ExploreShelfView shelf={item.shelf} actions={actions} />
            ) : (
              <View style={styles.moods}>
                <ThemedText style={styles.sectionTitle}>{item.section.title}</ThemedText>
                <View style={styles.grid}>
                  {item.section.items.map((category) => (
                    <MoodCard
                      key={`${category.browseId}-${category.params ?? ''}`}
                      category={category}
                      width={tileWidth}
                      onPress={() => openMood(category)}
                    />
                  ))}
                </View>
              </View>
            )
          }
        />
      </SafeAreaView>

      <MiniPlayer />
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
    alignSelf: 'center',
    width: '100%',
    maxWidth: MaxContentWidth,
  },
  header: {
    paddingHorizontal: GUTTER,
    paddingTop: Spacing.two,
    gap: Spacing.two,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    fontSize: 32,
    letterSpacing: -0.8,
    lineHeight: 40,
    fontWeight: '700',
  },
  moods: {
    paddingTop: Spacing.four,
  },
  sectionTitle: {
    fontSize: 22,
    letterSpacing: -0.4,
    lineHeight: 28,
    fontWeight: '700',
    paddingHorizontal: GUTTER,
    paddingBottom: Spacing.two,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: GAP,
    paddingHorizontal: GUTTER,
  },
});
