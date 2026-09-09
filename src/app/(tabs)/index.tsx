import { Image } from 'expo-image';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { MiniPlayer, useListBottomPadding } from '@/components/mini-player';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { artworkUrl, FULL_ART_PX, THUMB_ART_PX } from '@/lib/artwork';
import {
  getAlbumTracks,
  getHomeFeed,
  getYouTubePlaylistTracks,
  type HomeItem,
  type HomeShelf,
} from '@/lib/music';
import { playTrack, setupPlayer } from '@/lib/player';

const CARD = 148;

export default function HomeScreen() {
  const theme = useTheme();
  const [shelves, setShelves] = useState<HomeShelf[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const listBottomPadding = useListBottomPadding();

  useEffect(() => {
    setupPlayer().catch((err) => console.warn('Player setup failed', err));
  }, []);

  useEffect(() => {
    let cancelled = false;
    getHomeFeed()
      .then((result) => {
        if (!cancelled) setShelves(result);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load home');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // A card is a whole album or playlist, so opening one means fetching its
  // songs and playing them as a queue - there is no screen in between.
  const onOpen = useCallback(async (item: HomeItem) => {
    setOpeningId(item.id);
    setError(null);
    try {
      const tracks =
        item.kind === 'album'
          ? await getAlbumTracks(item.id, { thumbnailUrl: item.thumbnailUrl })
          : await getYouTubePlaylistTracks(item.id);
      if (!tracks.length) throw new Error('Nothing to play here');

      const art = artworkUrl(tracks[0].thumbnailUrl, FULL_ART_PX);
      if (art) Image.prefetch(art).catch(() => {});
      await playTrack(tracks[0], { queue: tracks, index: 0 });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open that');
    } finally {
      setOpeningId(null);
    }
  }, []);

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: listBottomPadding }}>
          <ThemedText style={styles.title}>Home</ThemedText>

          {error ? (
            <View style={[styles.errorBanner, { backgroundColor: theme.danger + '1A' }]}>
              <ThemedText type="small" style={{ color: theme.danger }}>
                {error}
              </ThemedText>
            </View>
          ) : null}

          {loading ? <ActivityIndicator color={theme.text} style={styles.loader} /> : null}

          {shelves.map((shelf) => (
            <View key={shelf.title} style={styles.shelf}>
              <ThemedText style={styles.shelfTitle}>{shelf.title}</ThemedText>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.row}>
                {shelf.items.map((item) => (
                  <Pressable
                    key={item.id}
                    onPress={() => onOpen(item)}
                    style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
                    <View>
                      <Image
                        source={{ uri: artworkUrl(item.thumbnailUrl, THUMB_ART_PX) }}
                        contentFit="cover"
                        style={[styles.art, { backgroundColor: theme.backgroundElement }]}
                      />
                      {openingId === item.id ? (
                        <View style={styles.artBusy}>
                          <ActivityIndicator color="#fff" />
                        </View>
                      ) : null}
                    </View>
                    <ThemedText type="small" numberOfLines={2} style={styles.cardTitle}>
                      {item.title}
                    </ThemedText>
                    {item.subtitle ? (
                      <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                        {item.subtitle}
                      </ThemedText>
                    ) : null}
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          ))}

          {!loading && !shelves.length && !error ? (
            <ThemedText themeColor="textSecondary" style={styles.empty}>
              Nothing to show right now
            </ThemedText>
          ) : null}
        </ScrollView>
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
  title: {
    fontSize: 32,
    lineHeight: 40,
    fontWeight: '700',
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.two,
    paddingBottom: Spacing.two,
  },
  errorBanner: {
    marginHorizontal: Spacing.three,
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  loader: {
    paddingVertical: Spacing.six,
  },
  shelf: {
    paddingTop: Spacing.three,
  },
  shelfTitle: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '700',
    paddingHorizontal: Spacing.three,
    paddingBottom: Spacing.two,
  },
  row: {
    gap: Spacing.three,
    paddingHorizontal: Spacing.three,
  },
  card: {
    width: CARD,
    gap: 2,
  },
  art: {
    width: CARD,
    height: CARD,
    borderRadius: Spacing.two,
    marginBottom: Spacing.one,
  },
  artBusy: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#00000066',
    borderRadius: Spacing.two,
  },
  cardTitle: {
    fontWeight: '600',
  },
  empty: {
    textAlign: 'center',
    paddingTop: Spacing.six,
  },
  pressed: {
    opacity: 0.6,
  },
});
