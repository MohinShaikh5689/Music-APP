import { Image } from 'expo-image';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  ActivityIndicator,
  AppState,
  Dimensions,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ArtistPickerSheet } from '@/components/artist-picker-sheet';
import { DailyMixCard } from '@/components/daily-mix-card';
import { MiniPlayer, useListBottomPadding } from '@/components/mini-player';
import { OfflineBanner } from '@/components/offline-banner';
import { PressableScale } from '@/components/pressable-scale';
import { ErrorBanner } from '@/components/error-banner';
import { SkeletonShelves } from '@/components/skeleton';
import { ProfileButton } from '@/components/profile-button';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { friendlyError } from '@/lib/friendly-error';
import { artworkUrl, FULL_ART_PX, THUMB_ART_PX } from '@/lib/artwork';
import { useAuth } from '@/lib/auth';
import { listFavouriteArtists } from '@/lib/favourites';
import { localArtworkUrl, resumeDownloads, savedTracks } from '@/lib/downloads';
import { useDownloads } from '@/hooks/use-downloads';
import { isOffline, subscribeToNetwork } from '@/lib/network';
import { cachedDailyMix, getDailyMix, today } from '@/lib/daily-mix';
import { getHistorySnapshot, RECENT_SHELF_SIZE, subscribeToHistory } from '@/lib/history';
import {
  getArtist,
  getHomeFeed,
  type ArtistSummary,
  type HomeItem,
  type HomeShelf,
  type TrackSummary,
} from '@/lib/music';
import { listPlaylists, type Playlist } from '@/lib/playlists';
import { playTrack, setupPlayer } from '@/lib/player';
import { shuffled } from '@/lib/shuffle';

const CARD = Math.min(148, Math.round(Dimensions.get('window').width * 0.4));
const ART_RADIUS = 12;
/** The cover on a playlist tile, which sets the tile's height too. */
const TILE_ART = 56;
/** Each shelf is an artist page fetch, so the home page does not open twenty. */
const MAX_ARTIST_SHELVES = 6;
/** Cards on one artist's shelf, dealt from everything their page lists. */
const ARTIST_SHELF_SIZE = 12;
/** Enough to browse sideways through, short of a shelf nobody reaches the end of. */
const MAX_SIMILAR_ARTISTS = 20;
/** Cards on the downloads shelf; playing one still queues every saved song. */
const MAX_DOWNLOADED_SHELF = 30;
/** Playlists shown on Home; the rest are a tap away in the Library. */
const MAX_PLAYLIST_TILES = 8;
const BRAND_GRADIENT = 'linear-gradient(120deg, #FF4A63, #B3122B)';

/** "Good morning" and the rest, by the phone's clock. */
function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 5) return 'Good night';
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  if (hour < 22) return 'Good evening';
  return 'Good night';
}

/** "TUESDAY 3 NOVEMBER", in the phone's own language and order. */
function todayLabel(): string {
  return new Date()
    .toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
    .toUpperCase();
}

export default function HomeScreen() {
  const theme = useTheme();
  const { session } = useAuth();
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
  // Who each picked artist leads to. Filled from the same fetch as the shelf
  // above, so the suggestions cost no requests of their own.
  const [similarByArtist, setSimilarByArtist] = useState<Record<string, ArtistSummary[]>>({});
  const [picking, setPicking] = useState(false);
  // Bumped by a pull, which is what every fetch on this page hangs off.
  const [reloadToken, setReloadToken] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const listBottomPadding = useListBottomPadding();
  const history = useSyncExternalStore(subscribeToHistory, getHistorySnapshot, getHistorySnapshot);
  const recent = history.slice(0, RECENT_SHELF_SIZE);
  const offline = useSyncExternalStore(subscribeToNetwork, isOffline, isOffline);
  const downloads = useDownloads();
  // Rebuilt when what is on disk changes, not on every progress tick.
  const downloaded = useMemo(
    () => savedTracks(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [downloads.tracks]
  );

  useEffect(() => {
    setupPlayer().catch((err) => console.warn('Player setup failed', err));
    // Downloads left half-finished when the app was last closed. Kicked off
    // from here rather than from the root layout so it waits for the home
    // page, which means it is never competing with the first song for the
    // connection the moment the app opens.
    resumeDownloads();
  }, []);

  useEffect(() => {
    let cancelled = false;

    // Gathered together so a pull can end when all of it has landed, rather
    // than when whichever part happens to finish last quietly does.
    Promise.allSettled([
      // Offline the feed can only fail, and only after a wait spent showing
      // placeholder shelves, so the page goes straight to what is saved.
      offline
        ? Promise.reject(new Error('offline'))
        : getHomeFeed().then((result) => {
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
        // Offline the banner above already says why, and the downloads shelf
        // is what this page has to offer - a red error on top reads as broken.
        setError(isOffline() ? null : friendlyError(failed.reason, 'Could not load home'));
      } else {
        setError(null);
      }
    });

    return () => {
      cancelled = true;
    };
    // The connection coming back is a reload of its own, so the page fills in
    // without having to be pulled.
  }, [userId, reloadToken, offline]);

  // Today's recommendations. Drawn from the last mix straight away, and
  // replaced once a day - or by a pull, which asks for a new one.
  const [dailyMix, setDailyMix] = useState<TrackSummary[]>(cachedDailyMix);
  const mixAskedFor = useRef(0);
  // An app left open overnight still turns over to the new day's songs.
  const [day, setDay] = useState(today);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') setDay(today());
    });
    return () => subscription.remove();
  }, []);

  const refresh = useCallback(() => {
    setRefreshing(true);
    // Dropped so the artist shelves are fetched again too - they are keyed by
    // artist id and would otherwise count as already in hand.
    setArtistShelves({});
    setSimilarByArtist({});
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
          setArtistShelves((current) => ({
            ...current,
            // A different dozen each time, rather than their same top songs for good.
            [artist.id]: shuffled(detail.tracks).slice(0, ARTIST_SHELF_SIZE),
          }));
          setSimilarByArtist((current) => ({
            ...current,
            [artist.id]: detail.similarArtists ?? [],
          }));
        } catch {
          // One artist failing should not stop the others.
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [favourites, artistShelves]);

  // Waits for something to grow from: a listening history, or for someone new
  // the songs of the first artist they picked.
  const firstArtistTracks = favourites.map((artist) => artistShelves[artist.id]).find(Boolean);
  const canMix = history.length > 0 || !!firstArtistTracks?.length;
  useEffect(() => {
    if (offline || !canMix) return;
    let cancelled = false;
    const fresh = reloadToken > mixAskedFor.current;
    mixAskedFor.current = reloadToken;
    getDailyMix(firstArtistTracks ?? [], fresh)
      .then((tracks) => {
        if (!cancelled && tracks.length) setDailyMix(tracks);
      })
      .catch((err) => console.warn('Could not make the daily mix', err));
    return () => {
      cancelled = true;
    };
    // Not on firstArtistTracks: it only matters for the first mix, and a pull
    // clears and refills it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offline, canMix, reloadToken, day]);

  /**
   * Suggestions drawn from every picked artist at once, taken one from each in
   * turn rather than all of the first artist's and then all of the second's -
   * otherwise a shelf of twenty is really a shelf about whoever happens to sit
   * at the top of the list. Anyone already picked is dropped: this is for
   * finding someone new, and the artist's own shelf is already further up.
   */
  const similarArtists = useMemo(() => {
    const sources = favourites
      .slice(0, MAX_ARTIST_SHELVES)
      .map((artist) => similarByArtist[artist.id] ?? [])
      .filter((list) => list.length);
    if (!sources.length) return [];
    const picked = new Set(favourites.map((artist) => artist.id));
    const out: ArtistSummary[] = [];
    const deepest = Math.max(...sources.map((list) => list.length));
    for (let rank = 0; rank < deepest && out.length < MAX_SIMILAR_ARTISTS; rank += 1) {
      for (const list of sources) {
        const artist = list[rank];
        if (!artist || picked.has(artist.id)) continue;
        picked.add(artist.id);
        out.push(artist);
        if (out.length >= MAX_SIMILAR_ARTISTS) break;
      }
    }
    return out;
  }, [favourites, similarByArtist]);

  const play = useCallback(async (tracks: TrackSummary[], index: number, busyId: string) => {
    setOpeningId(busyId);
    setError(null);
    try {
      if (!tracks.length) throw new Error('Nothing to play here');
      const art = artworkUrl(tracks[index].thumbnailUrl, FULL_ART_PX);
      if (art) Image.prefetch(art).catch(() => {});
      await playTrack(tracks[index], { queue: tracks, index });
    } catch (err) {
      setError(friendlyError(err, 'Could not play that'));
    } finally {
      setOpeningId(null);
    }
  }, []);

  // A card on a YouTube shelf is a whole album or playlist, so opening one
  // means fetching its songs and playing them - there is no screen worth
  // putting in between.
  // Albums and YouTube's playlists both open a page of their songs, to play
  // from the top, shuffle, or pick one - rather than starting on a tap.
  const openShelfItem = useCallback((item: HomeItem) => {
    router.push({
      pathname: '/album/[id]',
      params: {
        id: item.id,
        kind: item.kind,
        title: item.title,
        subtitle: item.subtitle ?? '',
        thumbnailUrl: item.thumbnailUrl ?? '',
      },
    });
  }, []);

  const artCard = (
    key: string,
    uri: string | undefined,
    title: string,
    subtitle: string | undefined,
    onPress: () => void,
    round = false
  ) => (
    <PressableScale
      key={key}
      onPress={onPress}
      style={styles.card}>
      <View>
        <Image
          transition={180}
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
    </PressableScale>
  );

  // A description of a shelf rather than the shelf itself: these are handed
  // to a list now, which decides which of them are worth building at all.
  const shelf = (
    key: string,
    title: string,
    children: React.ReactNode,
    /** Drawn over the shelf in place of its title. */
    lead?: React.ReactNode
  ) => ({
    key,
    title,
    children,
    lead,
  });

  // Everything above the shelves, which is a fixed amount of page however many
  // shelves there turn out to be.
  const header = (
    <>
      <View style={styles.titleRow}>
        {/* The day and a greeting for the hour, rather than the tab's name
            over again - the tab bar already says where this is. */}
        <View style={styles.titleText}>
          <ThemedText type="smallBold" themeColor="textSecondary" style={styles.dateLine}>
            {todayLabel()}
          </ThemedText>
          {/* Shrinks to fit: it shares the line with two buttons, and cut
              short it reads "Good aftern...". */}
          <ThemedText
            style={styles.title}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.7}>
            {greeting()}
          </ThemedText>
        </View>
        <View style={styles.titleActions}>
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
          <ProfileButton />
        </View>
      </View>

      <OfflineBanner />

      <ErrorBanner message={error} onRetry={refresh} />

      {/* With no artists picked this page would be the same for everyone
          and say nothing about why. Signing out is no longer a case to
          handle here: there is no way into the app without an account. */}
      {!favourites.length && !offline ? (
        <PressableScale
          onPress={() => setPicking(true)}
          scale={0.98}
          style={[styles.prompt, { experimental_backgroundImage: BRAND_GRADIENT }]}>
          <View style={styles.promptIcon}>
            <SymbolView
              name={{ ios: 'music.mic', android: 'person_search', web: 'person_search' }}
              size={22}
              tintColor="#FFFFFF"
            />
          </View>
          <View style={styles.promptText}>
            <ThemedText style={styles.promptTitle}>Pick your artists</ThemedText>
            <ThemedText type="small" style={styles.promptBody}>
              Choose a few and this page is built around them.
            </ThemedText>
          </View>
          <SymbolView
            name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
            size={15}
            weight="semibold"
            tintColor="#FFFFFFCC"
          />
        </PressableScale>
      ) : null}

      {/* A grid rather than a shelf, and deliberately plain: these are the
          rows someone opens most, so they are worth putting two to a line
          at the top of the page instead of making people scroll sideways
          for them. The song count is gone with the big cover - you know
          what is in your own playlists. */}
      {playlists.length ? (
        <View style={styles.sectionHeader}>
          <ThemedText style={styles.sectionTitle}>Your playlists</ThemedText>
          <Pressable
            onPress={() => router.navigate('/library')}
            hitSlop={10}
            style={({ pressed }) => pressed && styles.pressed}>
            <ThemedText type="smallBold" style={{ color: theme.accent }}>
              See all
            </ThemedText>
          </Pressable>
        </View>
      ) : null}
      {playlists.length ? (
        <View style={styles.playlistGrid}>
          {playlists.slice(0, MAX_PLAYLIST_TILES).map((playlist) => (
            <PressableScale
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
              style={[styles.playlistTile, { backgroundColor: theme.backgroundElement }]}>
              <Image
                transition={180}
                source={{ uri: playlist.imageUrl ?? undefined }}
                contentFit="cover"
                style={[styles.playlistTileArt, { backgroundColor: theme.background }]}
              />
              <ThemedText type="smallBold" numberOfLines={2} style={styles.playlistTileName}>
                {playlist.name}
              </ThemedText>
            </PressableScale>
          ))}
        </View>
      ) : null}
    </>
  );

  const downloadedShelf = downloaded.length
    ? shelf(
        'downloaded',
        offline ? 'Ready offline' : 'Downloaded',
        downloaded.slice(0, MAX_DOWNLOADED_SHELF).map((track, index) =>
          artCard(
            `downloaded-${track.videoId}`,
            localArtworkUrl(track.videoId) ?? track.thumbnailUrl,
            track.title,
            track.artist,
            // The whole of what is saved, not just the cards drawn, so a
            // song finishing carries on into the next one on the phone.
            () => play(downloaded, index, `downloaded-${track.videoId}`)
          )
        )
      )
    : null;

  const allShelves = [
    // First with no connection: it is the one shelf that still plays.
    offline ? downloadedShelf : null,
    dailyMix.length && !offline
      ? shelf(
          'daily-mix',
          'Made for you today',
          dailyMix.map((track, index) =>
            artCard(
              `daily-${track.videoId}`,
              track.thumbnailUrl,
              track.title,
              track.artist,
              () => play(dailyMix, index, `daily-${track.videoId}`)
            )
          ),
          <DailyMixCard
            tracks={dailyMix}
            busy={openingId === 'daily-mix'}
            onPlay={() => play(dailyMix, 0, 'daily-mix')}
          />
        )
      : null,
    recent.length
      ? shelf(
          'Recently played',
          'Recently played',
          recent.map((track, index) =>
            artCard(
              `recent-${track.videoId}`,
              track.thumbnailUrl,
              track.title,
              track.artist,
              // Played as the shelf itself, so what comes next is the rest of
              // the history rather than nothing.
              () => play(recent, index, `recent-${track.videoId}`)
            )
          )
        )
      : null,

    offline ? null : downloadedShelf,

    ...favourites.slice(0, MAX_ARTIST_SHELVES).map((artist) => {
      const tracks = artistShelves[artist.id];
      if (!tracks?.length) return null;
      return shelf(
        artist.id,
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
    }),

    similarArtists.length
      ? shelf(
          'similar-artists',
          'Similar to your artists',
          similarArtists.map((artist) =>
            artCard(
              artist.id,
              artist.thumbnailUrl,
              artist.name,
              artist.subtitle,
              () =>
                router.push({
                  pathname: '/artist/[id]',
                  params: {
                    id: artist.id,
                    name: artist.name,
                    thumbnailUrl: artist.thumbnailUrl ?? '',
                  },
                }),
              true
            )
          )
        )
      : null,

    ...(shelves ?? []).map((entry, index) =>
      shelf(
        // YouTube's shelves have no ids of their own and can repeat a title,
        // so position is the only thing that tells them apart.
        `${index}-${entry.title}`,
        entry.title,
        entry.items.map((item) =>
          artCard(item.id, item.thumbnailUrl, item.title, item.subtitle, () => openShelfItem(item))
        )
      )
    ),
  ].filter((entry) => entry !== null);

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        {/* A list rather than one long scroller. This page runs to a couple of
            dozen shelves of a dozen covers each, and building all of them up
            front put several hundred image views on screen at once - which on
            Android is the difference between scrolling and stuttering. Only
            the shelves near the viewport are built now. */}
        <FlatList
          data={allShelves}
          keyExtractor={(entry) => entry.key}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.text} />
          }
          contentContainerStyle={{ paddingBottom: listBottomPadding }}
          ListHeaderComponent={header}
          ListFooterComponent={
            shelves === null ? <SkeletonShelves card={CARD} /> : null
          }
          // No getItemLayout: a shelf's height varies with how its titles wrap.
          // A few either side of the viewport is enough that one is always
          // built well before it is scrolled to.
          initialNumToRender={4}
          maxToRenderPerBatch={3}
          windowSize={7}
          renderItem={({ item }) => (
            <View style={styles.shelf}>
              {item.lead ?? <ThemedText style={styles.shelfTitle}>{item.title}</ThemedText>}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.row}>
                {item.children}
              </ScrollView>
            </View>
          )}
        />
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
  titleActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.three,
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.two,
    paddingBottom: Spacing.two,
  },
  title: {
    fontSize: Dimensions.get('window').width < 380 ? 28 : 32,
    letterSpacing: -0.8,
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
    marginTop: Spacing.two,
    borderRadius: 18,
    padding: Spacing.three,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    overflow: 'hidden',
  },
  promptIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#FFFFFF2E',
    alignItems: 'center',
    justifyContent: 'center',
  },
  promptText: {
    flex: 1,
    gap: 2,
  },
  promptTitle: {
    color: '#FFFFFF',
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '700',
  },
  promptBody: {
    color: '#FFFFFFD9',
  },
  titleText: {
    flex: 1,
  },
  dateLine: {
    fontSize: 12,
    letterSpacing: 0.6,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.four,
  },
  sectionTitle: {
    fontSize: 22,
    letterSpacing: -0.4,
    lineHeight: 28,
    fontWeight: '700',
  },
  loader: {
    paddingVertical: Spacing.six,
  },
  shelf: {
    paddingTop: Spacing.four,
  },
  shelfTitle: {
    fontSize: 22,
    letterSpacing: -0.3,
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
    borderRadius: ART_RADIUS,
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
    borderRadius: ART_RADIUS,
  },
  cardTitle: {
    fontWeight: '600',
  },
  playlistGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.two + 2,
  },
  playlistTile: {
    // Two to a line, the gap between them coming from the row's own spacing.
    // An odd last playlist keeps this width and sits on the left rather than
    // stretching across, which would read as a different kind of row.
    width: '48.5%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two + 2,
    borderRadius: 10,
    overflow: 'hidden',
  },
  playlistTileArt: {
    width: TILE_ART,
    height: TILE_ART,
  },
  playlistTileName: {
    flex: 1,
    paddingRight: Spacing.two,
  },
  pressed: {
    opacity: 0.6,
  },
});
