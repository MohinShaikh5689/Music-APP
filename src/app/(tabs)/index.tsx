import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { MiniPlayer, useListBottomPadding } from '@/components/mini-player';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { artworkUrl, FULL_ART_PX, THUMB_ART_PX } from '@/lib/artwork';
import { useAuth } from '@/lib/auth';
import { getListening } from '@/lib/history';
import {
  getAlbumTracks,
  getHomeFeed,
  getYouTubePlaylistTracks,
  searchTracks,
  type HomeItem,
  type HomeShelf,
  type TrackSummary,
} from '@/lib/music';
import { listPlaylists, type Playlist } from '@/lib/playlists';
import { playTrack, setupPlayer } from '@/lib/player';

const CARD = 148;

export default function HomeScreen() {
  const theme = useTheme();
  const { session, ready } = useAuth();
  const userId = session?.user.id;
  const [shelves, setShelves] = useState<HomeShelf[] | null>(null);
  // Keyed by account rather than cleared when one ends: signing out has to
  // take this page's contents with it, and clearing it from an effect would
  // mean setting state as the effect runs.
  const [recentFor, setRecentFor] = useState<{ userId: string; tracks: TrackSummary[] } | null>(
    null
  );
  const [playlistsFor, setPlaylistsFor] = useState<{
    userId: string;
    items: Playlist[];
  } | null>(null);
  const [suggestedFor, setSuggestedFor] = useState<{
    userId: string;
    artist: string;
    tracks: TrackSummary[];
  } | null>(null);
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
        if (cancelled) return;
        setShelves([]);
        setError(err instanceof Error ? err.message : 'Could not load home');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;

    listPlaylists()
      .then((items) => {
        if (!cancelled) setPlaylistsFor({ userId, items });
      })
      .catch(() => {});

    getListening()
      .then(async ({ recent, topArtists }) => {
        if (cancelled) return;
        setRecentFor({ userId, tracks: recent });
        // One more row, built from the artist played most. Searched by name
        // rather than opened as a page: it is a single request, and the
        // history only ever knew them by name anyway.
        const artist = topArtists[0];
        if (!artist) return;
        const tracks = await searchTracks(artist);
        if (!cancelled && tracks.length) setSuggestedFor({ userId, artist, tracks });
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [userId]);

  const recent = recentFor && recentFor.userId === userId ? recentFor.tracks : [];
  const playlists = playlistsFor && playlistsFor.userId === userId ? playlistsFor.items : [];
  const suggested = suggestedFor && suggestedFor.userId === userId ? suggestedFor : null;

  const play = useCallback(async (tracks: TrackSummary[], index: number, busyId: string) => {
    setOpeningId(busyId);
    setError(null);
    try {
      if (!tracks.length) throw new Error('Nothing to play here');
      const art = artworkUrl(tracks[index].thumbnailUrl, FULL_ART_PX);
      if (art) Image.prefetch(art).catch(() => {});
      await playTrack(tracks[index], { queue: tracks, index });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not play that');
    } finally {
      setOpeningId(null);
    }
  }, []);

  // A card on a YouTube shelf is a whole album or playlist, so opening one
  // means fetching its songs and playing them - there is no screen worth
  // putting in between.
  const openShelfItem = useCallback(
    async (item: HomeItem) => {
      setOpeningId(item.id);
      setError(null);
      try {
        const tracks =
          item.kind === 'album'
            ? await getAlbumTracks(item.id, { thumbnailUrl: item.thumbnailUrl })
            : await getYouTubePlaylistTracks(item.id);
        if (!tracks.length) throw new Error('Nothing to play here');
        await play(tracks, 0, item.id);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not open that');
        setOpeningId(null);
      }
    },
    [play]
  );

  const artCard = (
    key: string,
    uri: string | undefined,
    title: string,
    subtitle: string | undefined,
    onPress: () => void,
    round = false
  ) => (
    <Pressable
      key={key}
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
      <View>
        <Image
          source={{ uri: artworkUrl(uri, THUMB_ART_PX) }}
          contentFit="cover"
          style={[
            styles.art,
            round && styles.artRound,
            { backgroundColor: theme.backgroundElement },
          ]}
        />
        {openingId === key ? (
          <View style={[styles.artBusy, round && styles.artRound]}>
            <ActivityIndicator color="#fff" />
          </View>
        ) : null}
      </View>
      <ThemedText type="small" numberOfLines={2} style={styles.cardTitle}>
        {title}
      </ThemedText>
      {subtitle ? (
        <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
          {subtitle}
        </ThemedText>
      ) : null}
    </Pressable>
  );

  const shelf = (title: string, children: React.ReactNode) => (
    <View style={styles.shelf}>
      <ThemedText style={styles.shelfTitle}>{title}</ThemedText>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}>
        {children}
      </ScrollView>
    </View>
  );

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

          {/* Signed out there is nothing to personalise from, so the offer is
              made once rather than leaving the page looking the same forever. */}
          {ready && !session ? (
            <Pressable
              onPress={() => router.push('/library')}
              style={({ pressed }) => [
                styles.prompt,
                { backgroundColor: theme.backgroundElement },
                pressed && styles.pressed,
              ]}>
              <ThemedText style={styles.promptTitle}>Make this yours</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                Sign in and this page follows what you play.
              </ThemedText>
            </Pressable>
          ) : null}

          {recent.length
            ? shelf(
                'Recently played',
                recent
                  .slice(0, 12)
                  .map((track, index) =>
                    artCard(track.videoId, track.thumbnailUrl, track.title, track.artist, () =>
                      play(recent, index, track.videoId)
                    )
                  )
              )
            : null}

          {playlists.length
            ? shelf(
                'Your playlists',
                playlists.map((playlist) => (
                  <Pressable
                    key={playlist.id}
                    onPress={() =>
                      router.push({
                        pathname: '/playlist/[id]',
                        params: { id: playlist.id, name: playlist.name },
                      })
                    }
                    style={({ pressed }) => [
                      styles.card,
                      styles.playlistCard,
                      { backgroundColor: theme.backgroundElement },
                      pressed && styles.pressed,
                    ]}>
                    <ThemedText style={styles.playlistName} numberOfLines={3}>
                      {playlist.name}
                    </ThemedText>
                    <ThemedText type="small" themeColor="textSecondary">
                      {playlist.trackCount === 1 ? '1 song' : `${playlist.trackCount ?? 0} songs`}
                    </ThemedText>
                  </Pressable>
                ))
              )
            : null}

          {suggested
            ? shelf(
                `More from ${suggested.artist}`,
                suggested.tracks
                  .slice(0, 12)
                  .map((track, index) =>
                    artCard(
                      `suggested-${track.videoId}`,
                      track.thumbnailUrl,
                      track.title,
                      track.artist,
                      () => play(suggested.tracks, index, `suggested-${track.videoId}`),
                      true
                    )
                  )
              )
            : null}

          {shelves === null ? <ActivityIndicator color={theme.text} style={styles.loader} /> : null}

          {(shelves ?? []).map((entry) =>
            shelf(
              entry.title,
              entry.items.map((item) =>
                artCard(item.id, item.thumbnailUrl, item.title, item.subtitle, () =>
                  openShelfItem(item)
                )
              )
            )
          )}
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
  prompt: {
    marginHorizontal: Spacing.three,
    borderRadius: Spacing.three,
    padding: Spacing.three,
    gap: 2,
  },
  promptTitle: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '600',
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
  artRound: {
    borderRadius: CARD / 2,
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
  playlistCard: {
    height: CARD,
    borderRadius: Spacing.two,
    padding: Spacing.three,
    justifyContent: 'flex-end',
  },
  playlistName: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.6,
  },
});
