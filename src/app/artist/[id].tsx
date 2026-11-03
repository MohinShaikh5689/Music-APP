import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AddToPlaylistSheet } from '@/components/add-to-playlist-sheet';
import { ArtistInfoSheet } from '@/components/artist-info-sheet';
import { ArtworkHeader } from '@/components/artwork-header';
import { ColorTint } from '@/components/color-tint';
import { ErrorBanner } from '@/components/error-banner';
import { SkeletonTrackRows } from '@/components/skeleton';
import { GlassSurface } from '@/components/glass-surface';
import { PressableScale } from '@/components/pressable-scale';
import { MiniPlayer, useListBottomPadding } from '@/components/mini-player';
import { SwipeToQueue } from '@/components/swipe-to-queue';
import { ripple } from '@/lib/ripple';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { TrackActionsSheet, type TrackAction } from '@/components/track-actions-sheet';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { ThemeOverride, useTheme } from '@/hooks/use-theme';
import { pagePalette } from '@/lib/player-palette';
import { friendlyError } from '@/lib/friendly-error';
import {
  artworkUrl,
  uncroppedArtworkUrl,
  FULL_ART_PX,
  THUMB_ART_PX,
  TINT_SAMPLE_PX,
} from '@/lib/artwork';
import { averageArtworkColor } from '@/lib/artwork-color';
import { formatDuration } from '@/lib/format-duration';
import {
  getAlbumTracks,
  getArtist,
  type AlbumSummary,
  type ArtistDetail,
  type TrackSummary,
} from '@/lib/music';
import { addToQueue, playNext, playTrack } from '@/lib/player';
import { shareTrack } from '@/lib/share';
import { shuffled } from '@/lib/shuffle';

const PLAY_BUTTON = 76;
const SIDE_BUTTON = 52;
/** The same centrepiece cover the playlist page uses. */
const COVER = 240;
/** Every song row is this tall, which is what lets a fold be compensated for. */
const ROW_HEIGHT = 52 + Spacing.two * 2;

/**
 * A top-songs list is a whole playlist - fifty-odd rows, which buried the
 * albums underneath it and made the page feel like a search result. Five is
 * enough to recognise an artist by, and the rest is one tap away.
 */
const PREVIEW_ROWS = 5;
/**
 * Below this there is nothing worth collapsing: a nine-song list would
 * otherwise grow a button to reveal its last two.
 */
const MIN_HIDDEN = 3;
/** The container's height animates over this, so the rest of the page slides. */
const REVEAL_MS = 320;
/** Folding up is quicker than opening; nobody is reading what leaves. */
const FOLD_MS = 180;
/** Each revealed row trails the one above it, so the list unrolls. */
const ROW_STAGGER_MS = 26;
/** Past this the stagger stops adding, or a long list would crawl. */
const STAGGER_LIMIT = 8;

export default function ArtistPage() {
  const baseTheme = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const params = useLocalSearchParams<{
    id: string;
    name?: string;
    thumbnailUrl?: string;
  }>();
  const artistId = params.id;

  // Keyed by id rather than cleared in an effect, so one artist's songs can
  // never be shown under another's name while a fetch is in flight.
  const [detailFor, setDetailFor] = useState<{
    id: string;
    detail: ArtistDetail;
  } | null>(null);
  const [openAlbum, setOpenAlbum] = useState<AlbumSummary | null>(null);
  const [albumTracksFor, setAlbumTracksFor] = useState<{
    id: string;
    tracks: TrackSummary[];
  } | null>(null);
  const [showInfo, setShowInfo] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [actionsFor, setActionsFor] = useState<TrackSummary | null>(null);
  // Kept apart from actionsFor: the menu closes as the picker opens, so one
  // piece of state cannot hold both.
  const [savingToPlaylist, setSavingToPlaylist] = useState<TrackSummary | null>(null);
  const [tint, setTint] = useState<string | null>(null);
  /** Scrolled past the picture, when the title bar takes over the top. */
  const [pastHero, setPastHero] = useState(false);
  // The whole page in its artwork's colour, top to bottom, as BitChord does,
  // rather than a wash that fades to black partway down. Light or dark
  // setting aside, like the player: the page is the artwork's.
  const palette = useMemo(() => (tint ? pagePalette(tint) : null), [tint]);
  const theme = palette ?? baseTheme;
  // The colour runs from the picture to the end of the page, so it needs the
  // height of the whole scrollable content rather than a fixed distance.
  const [contentHeight, setContentHeight] = useState(0);
  const [error, setError] = useState<string | null>(null);
  /** Bumped by Retry, which is what the artist fetch below hangs off. */
  const [reloadToken, setReloadToken] = useState(0);
  const listBottomPadding = useListBottomPadding(false);

  // Folding a long list back up moves everything below the finger; scrolling by
  // as much as the list lost keeps the page still under the eye. Read from a
  // ref rather than state so scrolling does not re-render the page.
  const scrollRef = useRef<ScrollView>(null);
  const scrollOffset = useRef(0);

  const detail = detailFor && detailFor.id === artistId ? detailFor.detail : null;
  const loading = !!artistId && detailFor?.id !== artistId && !error;

  const albumId = openAlbum?.id;
  const albumTracks =
    albumTracksFor && albumTracksFor.id === albumId ? albumTracksFor.tracks : null;
  const albumLoading = !!albumId && albumTracksFor?.id !== albumId;

  useEffect(() => {
    if (!artistId) return;
    let cancelled = false;
    getArtist(artistId)
      .then((result) => {
        if (!cancelled) setDetailFor({ id: artistId, detail: result });
      })
      .catch((err) => {
        if (!cancelled) setError(friendlyError(err, 'Could not load artist'));
      });
    return () => {
      cancelled = true;
    };
  }, [artistId, reloadToken]);

  const retry = useCallback(() => {
    setError(null);
    setReloadToken((token) => token + 1);
  }, []);

  const artistName = detail?.name || params.name || '';

  useEffect(() => {
    if (!albumId || !openAlbum) return;
    let cancelled = false;
    getAlbumTracks(albumId, {
      artist: artistName,
      thumbnailUrl: openAlbum.thumbnailUrl,
    })
      .then((result) => {
        if (!cancelled) setAlbumTracksFor({ id: albumId, tracks: result });
      })
      .catch(() => {
        if (!cancelled) setAlbumTracksFor({ id: albumId, tracks: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [albumId, openAlbum, artistName]);

  const onSelectTrack = useCallback((track: TrackSummary, index: number, list: TrackSummary[]) => {
    // Playing from here makes this list the queue, so next/previous stay
    // within the artist or album the song was picked from.
    const fullArt = artworkUrl(track.thumbnailUrl, FULL_ART_PX);
    if (fullArt) Image.prefetch(fullArt).catch(() => {});
    playTrack(track, { queue: list, index }).catch((err) =>
      setError(friendlyError(err, 'Playback failed'))
    );
  }, []);

  const onShuffle = useCallback(
    (list: TrackSummary[]) => {
      if (!list.length) return;
      const order = shuffled(list);
      onSelectTrack(order[0], 0, order);
    },
    [onSelectTrack]
  );

  const queueAlbum = useCallback(async (list: TrackSummary[]) => {
    try {
      // One at a time: the queue's order is the album's order, and firing them
      // off together would leave it to chance.
      for (const track of list) await addToQueue(track);
    } catch {
      setError('Could not add that album to the queue');
    }
  }, []);

  /** The row menu. Closed before anything happens, so nothing acts behind it. */
  const trackActions: TrackAction[] = [
    {
      key: 'next',
      label: 'Play next',
      icon: { ios: 'text.insert', android: 'playlist_play', web: 'playlist_play' },
      onPress: (song) => {
        setActionsFor(null);
        playNext(song).catch(() => setError('Could not add that song to the queue'));
      },
    },
    {
      key: 'queue',
      label: 'Add to queue',
      icon: { ios: 'text.append', android: 'queue_music', web: 'queue_music' },
      onPress: (song) => {
        setActionsFor(null);
        addToQueue(song).catch(() => setError('Could not add that song to the queue'));
      },
    },
    {
      key: 'playlist',
      label: 'Save to playlist',
      icon: { ios: 'plus.rectangle.on.folder', android: 'playlist_add', web: 'playlist_add' },
      onPress: (song) => {
        setActionsFor(null);
        setSavingToPlaylist(song);
      },
    },
    {
      key: 'share',
      label: 'Share',
      icon: { ios: 'square.and.arrow.up', android: 'share', web: 'share' },
      onPress: (song) => {
        setActionsFor(null);
        shareTrack(song).catch(() => {});
      },
    },
  ];

  // Both of these are the same picture on the CDN under different crops, so
  // either one, asked for uncropped, gives the whole frame.
  const heroSource = (detail?.heroUrl ?? params.thumbnailUrl) || undefined;
  const heroUri = uncroppedArtworkUrl(heroSource, FULL_ART_PX);
  const albumCover = artworkUrl(openAlbum?.thumbnailUrl ?? params.thumbnailUrl, FULL_ART_PX);
  // Read from a thumbnail of the same frame rather than the frame itself: the
  // average is identical either way, and waiting on the big one was what left
  // the picture sitting untinted for a second or two. An open album takes its
  // colour from its own cover, since that is the picture on screen.
  const tintUri = openAlbum
    ? artworkUrl(openAlbum.thumbnailUrl ?? params.thumbnailUrl, TINT_SAMPLE_PX)
    : uncroppedArtworkUrl(heroSource, TINT_SAMPLE_PX);
  useEffect(() => {
    if (!tintUri) return;
    let cancelled = false;
    averageArtworkColor(tintUri).then((colour) => {
      if (!cancelled) setTint(colour);
    });
    return () => {
      cancelled = true;
    };
  }, [tintUri]);

  const topSongs = detail?.tracks ?? null;
  const total = topSongs?.length ?? 0;
  const collapsible = total - PREVIEW_ROWS >= MIN_HIDDEN;
  // Play and shuffle still work on the whole list; only the rows are trimmed.
  const visibleSongs = topSongs && collapsible && !expanded ? topSongs.slice(0, PREVIEW_ROWS) : topSongs;
  const latest = detail?.albums[0];
  const restOfAlbums = detail?.albums.slice(1) ?? [];
  // Absent rather than empty on a backend that has not caught up with the
  // field yet, so the section simply does not draw.
  const similarArtists = detail?.similarArtists ?? [];

  const foldUp = useCallback(() => {
    setExpanded(false);
    // The button sits at the end of the list, so folding it up from there would
    // otherwise yank the page out from under the finger.
    const lost = (total - PREVIEW_ROWS) * ROW_HEIGHT;
    scrollRef.current?.scrollTo({
      y: Math.max(0, scrollOffset.current - lost),
      animated: true,
    });
  }, [total]);

  const albumHeader = openAlbum ? (
    <>
      <View style={styles.cover}>
        <Image
          transition={180}
          source={{ uri: albumCover }}
          contentFit="cover"
          style={[styles.coverArt, { backgroundColor: theme.backgroundElement }]}
        />
      </View>

      <ThemedText style={styles.albumName} numberOfLines={2}>
        {openAlbum.title}
      </ThemedText>
      <ThemedText style={styles.albumCount} themeColor="textSecondary">
        {albumTracks?.length === 1 ? '1 song' : `${albumTracks?.length ?? 0} songs`}
      </ThemedText>
      {openAlbum.subtitle ? (
        <ThemedText type="small" themeColor="textSecondary" style={styles.stamp}>
          {openAlbum.subtitle}
        </ThemedText>
      ) : null}

      <View style={styles.albumActions}>
        <Pressable
          onPress={() => onShuffle(albumTracks ?? [])}
          disabled={!albumTracks?.length}
          accessibilityLabel="Shuffle"
          style={({ pressed }) => [
            styles.circle,
            {
              backgroundColor: theme.backgroundElement,
              opacity: albumTracks?.length ? 1 : 0.4,
            },
            pressed && styles.pressed,
          ]}>
          <SymbolView
            name={{ ios: 'shuffle', android: 'shuffle', web: 'shuffle' }}
            size={20}
            tintColor={theme.text}
            fallback={<ThemedText>⤨</ThemedText>}
          />
        </Pressable>

        <Pressable
          onPress={() => {
            const list = albumTracks ?? [];
            if (list.length) onSelectTrack(list[0], 0, list);
          }}
          disabled={!albumTracks?.length}
          style={({ pressed }) => [
            styles.albumPlay,
            { backgroundColor: theme.text, opacity: albumTracks?.length ? 1 : 0.4 },
            pressed && styles.pressed,
          ]}>
          <SymbolView
            name={{ ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }}
            size={20}
            tintColor={theme.background}
            fallback={<ThemedText style={{ color: theme.background }}>▶</ThemedText>}
          />
          <ThemedText style={[styles.playLabel, { color: theme.background }]}>Play</ThemedText>
        </Pressable>

        <Pressable
          onPress={() => queueAlbum(albumTracks ?? [])}
          disabled={!albumTracks?.length}
          accessibilityLabel="Add this album to the queue"
          style={({ pressed }) => [
            styles.circle,
            {
              backgroundColor: theme.backgroundElement,
              opacity: albumTracks?.length ? 1 : 0.4,
            },
            pressed && styles.pressed,
          ]}>
          <SymbolView
            name={{ ios: 'text.append', android: 'queue_music', web: 'queue_music' }}
            size={20}
            tintColor={theme.text}
            fallback={<ThemedText>≡</ThemedText>}
          />
        </Pressable>
      </View>

      <ErrorBanner message={error} />
    </>
  ) : null;

  // An open album is its own screen, laid out like a playlist: the cover is
  // the centrepiece and the songs run under it, rather than an artist's hero
  // picture with a second list bolted beneath it.
  if (openAlbum) {
    return (
      <ThemeOverride value={palette}>
      <ThemedView style={styles.container}>
        <ColorTint tint={tint} />

        <View style={[styles.page, { paddingTop: insets.top + Spacing.two }]}>
          <View style={styles.topBar}>
            <GlassSurface style={styles.glassCircle}>
              <Pressable
                onPress={() => setOpenAlbum(null)}
                hitSlop={12}
                accessibilityLabel="Back to artist"
                style={({ pressed }) => [styles.circleFill, pressed && styles.pressed]}>
                <SymbolView
                  name={{ ios: 'chevron.left', android: 'chevron_left', web: 'chevron_left' }}
                  size={18}
                  tintColor={theme.text}
                  fallback={<ThemedText>‹</ThemedText>}
                />
              </Pressable>
            </GlassSurface>
          </View>

          {/* Plain rows: an album's running order is the album's, not ours, so
              there is nothing here to drag. */}
          <FlatList
            data={albumTracks ?? []}
            keyExtractor={(item) => item.videoId}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingBottom: listBottomPadding }}
            ListHeaderComponent={albumHeader ?? undefined}
            ListEmptyComponent={
              albumLoading ? (
                <SkeletonTrackRows art={0} />
              ) : (
                <ThemedText themeColor="textSecondary" style={styles.empty}>
                  No songs available
                </ThemedText>
              )
            }
            renderItem={({ item, index }) => (
              <SwipeToQueue track={item}>
                <Pressable
                  android_ripple={ripple(theme.text + '1F')}
onPress={() => onSelectTrack(item, index, albumTracks ?? [item])}
                  onLongPress={() => setActionsFor(item)}
                  style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
                  <ThemedText
                    type="small"
                    themeColor="textSecondary"
                    style={styles.trackNumber}>
                    {index + 1}
                  </ThemedText>
                  <View style={styles.rowText}>
                    <ThemedText numberOfLines={1} style={styles.rowTitle}>
                      {item.title}
                    </ThemedText>
                    <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                      {item.artist}
                    </ThemedText>
                  </View>
                  {formatDuration(item.durationSeconds) ? (
                    <ThemedText type="small" themeColor="textSecondary">
                      {formatDuration(item.durationSeconds)}
                    </ThemedText>
                  ) : null}
                  <Pressable
                    onPress={() => setActionsFor(item)}
                    hitSlop={10}
                    accessibilityLabel={`More options for ${item.title}`}
                    style={({ pressed }) => pressed && styles.pressed}>
                    <SymbolView
                      name={{
                        ios: 'ellipsis',
                        android: 'more_horiz',
                        web: 'more_horiz',
                      }}
                      size={18}
                      tintColor={theme.textSecondary}
                      fallback={<ThemedText themeColor="textSecondary">...</ThemedText>}
                    />
                  </Pressable>
                </Pressable>
              </SwipeToQueue>
            )}
          />
        </View>

        <TrackActionsSheet
          track={actionsFor}
          actions={trackActions}
          onClose={() => setActionsFor(null)}
        />

        <AddToPlaylistSheet
          visible={!!savingToPlaylist}
          track={savingToPlaylist}
          onClose={() => setSavingToPlaylist(null)}
        />

        <MiniPlayer hasTabBar={false} />
      </ThemedView>
      </ThemeOverride>
    );
  }

  return (
    <ThemeOverride value={palette}>
    <ThemedView style={styles.container}>
      <ScrollView
        ref={scrollRef}
        showsVerticalScrollIndicator={false}
        onScroll={(event) => {
          scrollOffset.current = event.nativeEvent.contentOffset.y;
          const past = scrollOffset.current > width * 0.62;
          if (past !== pastHero) setPastHero(past);
        }}
        scrollEventThrottle={16}
        onContentSizeChange={(_width, height) => setContentHeight(height)}
        contentContainerStyle={[styles.content, { paddingBottom: listBottomPadding }]}>
        {/* Dissolves straight into the page's own colour, so the picture
            and the page below it are one surface. */}
        <ArtworkHeader
          uri={heroUri}
          tint={palette?.background ?? tint}
          pageHeight={contentHeight}
        />

        <View style={styles.body}>
          <ThemedText style={styles.name} numberOfLines={2}>
            {artistName}
          </ThemedText>

          <View style={styles.actions}>
            <Pressable
              onPress={() => setShowInfo(true)}
              disabled={!detail}
              accessibilityLabel="About this artist"
              style={({ pressed }) => [
                styles.sideButton,
                { backgroundColor: theme.text + '26', opacity: detail ? 1 : 0.4 },
                pressed && styles.pressed,
              ]}>
              <SymbolView
                name={{ ios: 'info', android: 'info', web: 'info' }}
                size={20}
                tintColor={theme.text}
                fallback={<ThemedText>i</ThemedText>}
              />
            </Pressable>

            <Pressable
              onPress={() => {
                const list = topSongs ?? [];
                if (list.length) onSelectTrack(list[0], 0, list);
              }}
              disabled={!topSongs?.length}
              accessibilityLabel="Play"
              style={({ pressed }) => [
                styles.playButton,
                { backgroundColor: theme.text },
                pressed && styles.pressed,
              ]}>
              <SymbolView
                name={{
                  ios: 'play.fill',
                  android: 'play_arrow',
                  web: 'play_arrow',
                }}
                size={34}
                tintColor={theme.background}
                fallback={<ThemedText style={{ color: theme.background }}>▶</ThemedText>}
              />
            </Pressable>

            <Pressable
              onPress={() => onShuffle(topSongs ?? [])}
              disabled={!topSongs?.length}
              accessibilityLabel="Shuffle"
              style={({ pressed }) => [
                styles.sideButton,
                { backgroundColor: theme.text + '26' },
                pressed && styles.pressed,
              ]}>
              <SymbolView
                name={{ ios: 'shuffle', android: 'shuffle', web: 'shuffle' }}
                size={20}
                tintColor={theme.text}
                fallback={<ThemedText>⤨</ThemedText>}
              />
            </Pressable>
          </View>

          {/* Retry only while there is no artist to show: once the page has
              loaded, an error here is about a song, and reloading the whole
              artist would not fix it. */}
          <ErrorBanner message={error} onRetry={detail ? undefined : retry} />

          {loading ? <SkeletonTrackRows count={5} art={52} /> : null}

          {latest ? (
            <GlassSurface style={styles.latestCard}>
              <Pressable
                onPress={() => setOpenAlbum(latest)}
                style={({ pressed }) => [styles.latestInner, pressed && styles.pressed]}>
                <Image
                  transition={180}
                  source={{
                    uri: artworkUrl(latest.thumbnailUrl ?? params.thumbnailUrl, THUMB_ART_PX),
                  }}
                  contentFit="cover"
                  style={styles.latestArt}
                />
                <View style={styles.latestText}>
                  <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                    Latest release
                  </ThemedText>
                  <ThemedText style={styles.latestTitle} numberOfLines={2}>
                    {latest.title}
                  </ThemedText>
                  {latest.subtitle ? (
                    <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                      {latest.subtitle}
                    </ThemedText>
                  ) : null}
                </View>
              </Pressable>
            </GlassSurface>
          ) : null}

          {topSongs ? (
            <>
              <ThemedText style={styles.sectionTitle}>Top Songs</ThemedText>
              {topSongs.length === 0 ? (
                <ThemedText themeColor="textSecondary">No songs available</ThemedText>
              ) : (
                <>
                  {/* Clipped and layout-animated: the added rows are already at
                      full size, so the container's own growth is what reveals
                      them, rather than the page jumping by five rows at once. */}
                  <Animated.View
                    layout={LinearTransition.duration(REVEAL_MS)}
                    style={styles.trackList}>
                    {visibleSongs!.map((item, index) => (
                      <Animated.View
                        key={item.videoId}
                        entering={
                          index < PREVIEW_ROWS
                            ? undefined
                            : FadeIn.duration(REVEAL_MS).delay(
                                Math.min(index - PREVIEW_ROWS, STAGGER_LIMIT) * ROW_STAGGER_MS
                              )
                        }
                        exiting={index < PREVIEW_ROWS ? undefined : FadeOut.duration(FOLD_MS)}>
                        <SwipeToQueue track={item}>
                          <Pressable
                            android_ripple={ripple(theme.text + '1F')}
onPress={() => onSelectTrack(item, index, topSongs)}
                            onLongPress={() => setActionsFor(item)}
                            style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
                            <Image
                              transition={180}
                              source={{
                                uri: artworkUrl(item.thumbnailUrl, THUMB_ART_PX),
                              }}
                              contentFit="cover"
                              style={styles.rowArt}
                            />
                            <View style={styles.rowText}>
                              <ThemedText numberOfLines={1} style={styles.rowTitle}>
                                {item.title}
                              </ThemedText>
                              <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                                {item.album ?? item.artist}
                              </ThemedText>
                            </View>
                            {formatDuration(item.durationSeconds) ? (
                              <ThemedText type="small" themeColor="textSecondary">
                                {formatDuration(item.durationSeconds)}
                              </ThemedText>
                            ) : null}
                          </Pressable>
                        </SwipeToQueue>
                      </Animated.View>
                    ))}
                  </Animated.View>

                  {collapsible ? (
                    <Pressable
                      onPress={() => (expanded ? foldUp() : setExpanded(true))}
                      style={({ pressed }) => [
                        styles.showAll,
                        { borderTopColor: theme.text + '1A' },
                        pressed && styles.pressed,
                      ]}>
                      <ThemedText type="smallBold" style={{ color: theme.accent }}>
                        {expanded ? 'Show less' : `Show all ${total} songs`}
                      </ThemedText>
                      <SymbolView
                        name={
                          expanded
                            ? { ios: 'chevron.up', android: 'expand_less', web: 'expand_less' }
                            : { ios: 'chevron.down', android: 'expand_more', web: 'expand_more' }
                        }
                        size={12}
                        tintColor={theme.accent}
                        fallback={
                          <ThemedText style={{ color: theme.accent }}>
                            {expanded ? '^' : 'v'}
                          </ThemedText>
                        }
                      />
                    </Pressable>
                  ) : null}
                </>
              )}
            </>
          ) : null}

          {restOfAlbums.length > 0 ? (
            <>
              <ThemedText style={styles.sectionTitle}>Albums & singles</ThemedText>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.albumRow}>
                {restOfAlbums.map((item) => (
                  <PressableScale
                    key={item.id}
                    onPress={() => setOpenAlbum(item)}
                    style={styles.albumCard}>
                    <Image
                      transition={180}
                      source={{
                        uri: artworkUrl(item.thumbnailUrl ?? params.thumbnailUrl, THUMB_ART_PX),
                      }}
                      contentFit="cover"
                      style={styles.albumArt}
                    />
                    <ThemedText type="small" numberOfLines={2} style={styles.albumTitle}>
                      {item.title}
                    </ThemedText>
                    {item.subtitle ? (
                      <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                        {item.subtitle}
                      </ThemedText>
                    ) : null}
                  </PressableScale>
                ))}
              </ScrollView>
            </>
          ) : null}

          {similarArtists.length > 0 ? (
            <>
              <ThemedText style={styles.sectionTitle}>Similar artists</ThemedText>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.albumRow}>
                {similarArtists.map((item) => (
                  <PressableScale
                    key={item.id}
                    // Pushed rather than replaced: someone following a chain of
                    // suggestions expects back to walk it in reverse.
                    onPress={() =>
                      router.push({
                        pathname: '/artist/[id]',
                        params: {
                          id: item.id,
                          name: item.name,
                          thumbnailUrl: item.thumbnailUrl ?? '',
                        },
                      })
                    }
                    style={styles.artistCard}>
                    <Image
                      transition={180}
                      source={{ uri: artworkUrl(item.thumbnailUrl, THUMB_ART_PX) }}
                      contentFit="cover"
                      style={[styles.artistArt, { backgroundColor: theme.backgroundElement }]}
                    />
                    <ThemedText
                      type="small"
                      numberOfLines={2}
                      style={[styles.albumTitle, styles.artistName]}>
                      {item.name}
                    </ThemedText>
                    {item.subtitle ? (
                      <ThemedText
                        type="small"
                        themeColor="textSecondary"
                        numberOfLines={1}
                        style={styles.artistName}>
                        {item.subtitle}
                      </ThemedText>
                    ) : null}
                  </PressableScale>
                ))}
              </ScrollView>
            </>
          ) : null}
        </View>
      </ScrollView>

      {/* Once the picture has scrolled away, a bar in the page's colour
          takes the top, so the list never runs under the clock and the back
          button, and the name stays in sight. */}
      {pastHero ? (
        <Animated.View
          entering={FadeIn.duration(180)}
          exiting={FadeOut.duration(140)}
          pointerEvents="none"
          style={[
            styles.titleBar,
            {
              height: insets.top + 52,
              paddingTop: insets.top,
              backgroundColor: theme.background + 'F2',
              borderBottomColor: theme.text + '14',
            },
          ]}>
          <ThemedText numberOfLines={1} style={styles.titleBarText}>
            {artistName}
          </ThemedText>
        </Animated.View>
      ) : null}

      {/* Drawn over the artwork rather than in a header bar, which would sit
          above the hero and cut it off. */}
      <Pressable
        onPress={() => router.back()}
        hitSlop={12}
        accessibilityLabel="Back"
        style={({ pressed }) => [
          styles.backButton,
          {
            top: insets.top + Spacing.one,
            backgroundColor: theme.background + '80',
          },
          pressed && styles.pressed,
        ]}>
        <SymbolView
          name={{
            ios: 'chevron.left',
            android: 'chevron_left',
            web: 'chevron_left',
          }}
          size={20}
          tintColor={theme.text}
          fallback={<ThemedText>‹</ThemedText>}
        />
      </Pressable>

      <ArtistInfoSheet
        visible={showInfo}
        onClose={() => setShowInfo(false)}
        name={artistName}
        heroUri={heroUri}
        tint={tint}
        description={detail?.description}
      />

      <MiniPlayer hasTabBar={false} />
    </ThemedView>
    </ThemeOverride>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  titleBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 64,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  titleBarText: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '700',
  },
  content: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: MaxContentWidth,
  },
  page: {
    flex: 1,
    paddingHorizontal: Spacing.three,
    alignSelf: 'center',
    width: '100%',
    maxWidth: MaxContentWidth,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingBottom: Spacing.three,
  },
  body: {
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.two,
  },
  name: {
    fontSize: 34,
    letterSpacing: -0.8,
    lineHeight: 41,
    fontWeight: '800',
    textAlign: 'center',
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.four,
    paddingVertical: Spacing.three,
  },
  playButton: {
    width: PLAY_BUTTON,
    height: PLAY_BUTTON,
    borderRadius: PLAY_BUTTON / 2,
    alignItems: 'center',
    justifyContent: 'center',
    // Nudges the glyph off its own left bearing so it reads as centred.
    paddingLeft: 4,
  },
  sideButton: {
    width: SIDE_BUTTON,
    height: SIDE_BUTTON,
    borderRadius: SIDE_BUTTON / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cover: {
    alignSelf: 'center',
  },
  coverArt: {
    width: COVER,
    height: COVER,
    borderRadius: Spacing.two + 2,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
    elevation: 10,
  },
  albumName: {
    fontSize: 26,
    letterSpacing: -0.5,
    lineHeight: 32,
    fontWeight: '800',
    textAlign: 'center',
    paddingTop: Spacing.three,
  },
  albumCount: {
    fontSize: 20,
    letterSpacing: -0.3,
    lineHeight: 26,
    fontWeight: '600',
    textAlign: 'center',
  },
  stamp: {
    textAlign: 'center',
    paddingTop: 2,
  },
  albumActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.three,
    paddingVertical: Spacing.three,
  },
  albumPlay: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    borderRadius: 999,
    minWidth: 180,
    height: 52,
  },
  playLabel: {
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '700',
  },
  circle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  glassCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    overflow: 'hidden',
  },
  circleFill: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  latestCard: {
    borderRadius: Spacing.three,
    overflow: 'hidden',
    marginBottom: Spacing.four,
  },
  latestInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    padding: Spacing.two,
  },
  latestArt: {
    width: 96,
    height: 96,
    borderRadius: Spacing.two,
  },
  latestText: {
    flex: 1,
    gap: 2,
  },
  latestTitle: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '600',
  },
  sectionTitle: {
    fontSize: 22,
    letterSpacing: -0.3,
    lineHeight: 28,
    fontWeight: '700',
    paddingBottom: Spacing.two,
    paddingTop: Spacing.two,
  },
  albumRow: {
    gap: Spacing.three,
    paddingBottom: Spacing.three,
  },
  albumCard: {
    width: 132,
    gap: 2,
  },
  albumArt: {
    width: 132,
    height: 132,
    borderRadius: Spacing.two,
    marginBottom: Spacing.one,
  },
  albumTitle: {
    fontWeight: '600',
  },
  artistCard: {
    width: 132,
    gap: 2,
    alignItems: 'center',
  },
  // Round, the way every music app draws a person and every one of them draws
  // a record square. It is the fastest way to tell the two shelves apart while
  // scrolling past them.
  artistArt: {
    width: 116,
    height: 116,
    borderRadius: 58,
    marginBottom: Spacing.one,
  },
  artistName: {
    textAlign: 'center',
  },
  trackList: {
    // So the rows waiting below the animating height stay out of sight.
    overflow: 'hidden',
  },
  showAll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one + 2,
    borderTopWidth: StyleSheet.hairlineWidth,
    marginTop: Spacing.two,
    paddingTop: Spacing.three,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingVertical: Spacing.two,
  },
  trackNumber: {
    width: 24,
    textAlign: 'center',
  },
  rowArt: {
    width: 52,
    height: 52,
    borderRadius: Spacing.one + 2,
  },
  rowText: {
    flex: 1,
    gap: 1,
  },
  rowTitle: {
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '500',
  },
  loader: {
    paddingVertical: Spacing.five,
  },
  empty: {
    textAlign: 'center',
    paddingTop: Spacing.six,
  },
  errorBanner: {
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    marginBottom: Spacing.three,
  },
  backButton: {
    position: 'absolute',
    left: Spacing.three,
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.6,
  },
});
