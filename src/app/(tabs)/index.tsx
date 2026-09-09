import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ArtistPickerSheet } from '@/components/artist-picker-sheet';
import { MiniPlayer, useListBottomPadding } from '@/components/mini-player';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { artworkUrl, FULL_ART_PX, THUMB_ART_PX } from '@/lib/artwork';
import { useAuth } from '@/lib/auth';
import { listFavouriteArtists } from '@/lib/favourites';
import {
  getAlbumTracks,
  getArtist,
  getHomeFeed,
  getYouTubePlaylistTracks,
  type ArtistSummary,
  type HomeItem,
  type HomeShelf,
  type TrackSummary,
} from '@/lib/music';
import { listPlaylists, type Playlist } from '@/lib/playlists';
import { playTrack, setupPlayer } from '@/lib/player';

const CARD = 148;
/** Each shelf is an artist page fetch, so the home page does not open twenty. */
const MAX_ARTIST_SHELVES = 6;

export default function HomeScreen() {
  const theme = useTheme();
  const { session, ready } = useAuth();
  const userId = session?.user.id;
  const [shelves, setShelves] = useState<HomeShelf[] | null>(null);
  // Keyed by account rather than cleared when one ends: signing out has to
  // take this page's contents with it, and clearing it from an effect would
  // mean setting state as the effect runs.
  const [favouritesFor, setFavouritesFor] = useState<{
    userId: string;
    artists: ArtistSummary[];
  } | null>(null);
  const [playlistsFor, setPlaylistsFor] = useState<{
    userId: string;
    items: Playlist[];
  } | null>(null);
  const [artistShelves, setArtistShelves] = useState<Record<string, TrackSummary[]>>({});
  const [picking, setPicking] = useState(false);
  // Bumped by a pull, which is what every fetch on this page hangs off.
  const [reloadToken, setReloadToken] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const listBottomPadding = useListBottomPadding();

  useEffect(() => {
    setupPlayer().catch((err) => console.warn('Player setup failed', err));
  }, []);

  useEffect(() => {
    let cancelled = false;

    // Gathered together so a pull can end when all of it has landed, rather
    // than when whichever part happens to finish last quietly does.
    Promise.allSettled([
      getHomeFeed().then((result) => {
        if (!cancelled) setShelves(result);
      }),
      userId
        ? listPlaylists().then((items) => {
            if (!cancelled) setPlaylistsFor({ userId, items });
          })
        : null,
      userId
        ? listFavouriteArtists().then((artists) => {
            if (!cancelled) setFavouritesFor({ userId, artists });
          })
        : null,
    ]).then((results) => {
      if (cancelled) return;
      setRefreshing(false);
      const failed = results.find((result) => result.status === 'rejected');
      if (failed?.status === 'rejected') {
        setShelves((current) => current ?? []);
        setError(failed.reason instanceof Error ? failed.reason.message : 'Could not load home');
      } else {
        setError(null);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [userId, reloadToken]);

  const refresh = useCallback(() => {
    setRefreshing(true);
    // Dropped so the artist shelves are fetched again too - they are keyed by
    // artist id and would otherwise count as already in hand.
    setArtistShelves({});
    setReloadToken((token) => token + 1);
  }, []);

  const playlists = playlistsFor && playlistsFor.userId === userId ? playlistsFor.items : [];
  // Memoised because the shelf effect below depends on it, and a fresh empty
  // array every render would re-run that effect forever.
  const favourites = useMemo(
    () => (favouritesFor && favouritesFor.userId === userId ? favouritesFor.artists : []),
    [favouritesFor, userId]
  );

  // One request per artist, in order, and only for artists not already
  // fetched - so re-opening the tab or adding one more does not re-fetch the
  // rest. Capped, because each of these is a page load of its own.
  useEffect(() => {
    const missing = favourites
      .slice(0, MAX_ARTIST_SHELVES)
      .filter((artist) => !artistShelves[artist.id]);
    if (!missing.length) return;
    let cancelled = false;

    (async () => {
      for (const artist of missing) {
        try {
          const detail = await getArtist(artist.id);
          if (cancelled) return;
          setArtistShelves((current) => ({ ...current, [artist.id]: detail.tracks.slice(0, 12) }));
        } catch {
          // One artist failing should not stop the others.
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [favourites, artistShelves]);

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
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.text} />
          }
          contentContainerStyle={{ paddingBottom: listBottomPadding }}>
          <View style={styles.titleRow}>
            <ThemedText style={styles.title}>Home</ThemedText>
            {session && favourites.length ? (
              <Pressable
                onPress={() => setPicking(true)}
                hitSlop={10}
                style={({ pressed }) => pressed && styles.pressed}>
                <ThemedText type="smallBold" style={{ color: theme.accent }}>
                  Artists
                </ThemedText>
              </Pressable>
            ) : null}
          </View>

          {error ? (
            <View style={[styles.errorBanner, { backgroundColor: theme.danger + '1A' }]}>
              <ThemedText type="small" style={{ color: theme.danger }}>
                {error}
              </ThemedText>
            </View>
          ) : null}

          {/* Two dead ends to avoid: signed out there is no account to pick
              artists into, and signed in with none picked the page would be
              the same for everyone with no way to say so. */}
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
                Sign in and pick the artists you want to hear about.
              </ThemedText>
            </Pressable>
          ) : session && !favourites.length ? (
            <Pressable
              onPress={() => setPicking(true)}
              style={({ pressed }) => [
                styles.prompt,
                { backgroundColor: theme.backgroundElement },
                pressed && styles.pressed,
              ]}>
              <ThemedText style={styles.promptTitle}>Pick your artists</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                Choose a few and this page is built from them.
              </ThemedText>
            </Pressable>
          ) : null}

          {playlists.length
            ? shelf(
                'Your playlists',
                playlists.map((playlist) => (
                  <Pressable
                    key={playlist.id}
                    onPress={() =>
                      router.push({
                        pathname: '/playlist/[id]',
                        params: {
                          id: playlist.id,
                          name: playlist.name,
                          imageUrl: playlist.imageUrl ?? '',
                        },
                      })
                    }
                    style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
                    {playlist.imageUrl ? (
                      <Image
                        source={{ uri: playlist.imageUrl }}
                        contentFit="cover"
                        style={[styles.art, { backgroundColor: theme.backgroundElement }]}
                      />
                    ) : (
                      <View
                        style={[
                          styles.art,
                          styles.playlistCard,
                          { backgroundColor: theme.backgroundElement },
                        ]}>
                        <ThemedText style={styles.playlistName} numberOfLines={3}>
                          {playlist.name}
                        </ThemedText>
                      </View>
                    )}
                    <ThemedText type="small" numberOfLines={2} style={styles.cardTitle}>
                      {playlist.name}
                    </ThemedText>
                    <ThemedText type="small" themeColor="textSecondary">
                      {playlist.trackCount === 1 ? '1 song' : `${playlist.trackCount ?? 0} songs`}
                    </ThemedText>
                  </Pressable>
                ))
              )
            : null}

          {favourites.slice(0, MAX_ARTIST_SHELVES).map((artist) => {
            const tracks = artistShelves[artist.id];
            if (!tracks?.length) return null;
            return shelf(
              artist.name,
              tracks.map((track, index) =>
                artCard(
                  `${artist.id}-${track.videoId}`,
                  track.thumbnailUrl,
                  track.title,
                  track.artist,
                  () => play(tracks, index, `${artist.id}-${track.videoId}`)
                )
              )
            );
          })}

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

      <ArtistPickerSheet
        visible={picking}
        onClose={() => setPicking(false)}
        chosen={favourites}
        onChange={(artists) => userId && setFavouritesFor({ userId, artists })}
      />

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
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.two,
    paddingBottom: Spacing.two,
  },
  title: {
    fontSize: 32,
    lineHeight: 40,
    fontWeight: '700',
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
