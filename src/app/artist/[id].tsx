import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FULL_FADE_GRADIENT_URI } from '@/components/backdrop-gradient';
import { GlassSurface } from '@/components/glass-surface';
import { MiniPlayer, useListBottomPadding } from '@/components/mini-player';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { artworkUrl, uncroppedArtworkUrl, FULL_ART_PX, THUMB_ART_PX } from '@/lib/artwork';
import { averageArtworkColor } from '@/lib/artwork-color';
import { formatDuration } from '@/lib/format-duration';
import {
  getAlbumTracks,
  getArtist,
  type AlbumSummary,
  type ArtistDetail,
  type TrackSummary,
} from '@/lib/music';
import { playTrack } from '@/lib/player';

/** Until the file loads and reports its own shape. */
const WIDE_HERO_ASPECT = 16 / 9;
/** The share of the picture that dissolves into the page's colour. */
const DISSOLVE = 0.45;
/** Until the page has been measured. */
const MIN_TINT_HEIGHT = 560;
const PLAY_BUTTON = 76;
const SIDE_BUTTON = 52;

export default function ArtistPage() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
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
  // The picture is shown at its own proportions, which are not known until it
  // loads. `cover` would crop it; the header art is 1557x648 and covers are
  // square, so the placeholder ratio depends on which one is in hand.
  const [heroAspect, setHeroAspect] = useState(WIDE_HERO_ASPECT);
  const [tint, setTint] = useState<string | null>(null);
  const [heroHeight, setHeroHeight] = useState(0);
  // The colour runs from the picture to the end of the page, so it needs the
  // height of the whole scrollable content rather than a fixed distance.
  const [contentHeight, setContentHeight] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const listBottomPadding = useListBottomPadding(false);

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
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load artist');
      });
    return () => {
      cancelled = true;
    };
  }, [artistId]);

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
      setError(err instanceof Error ? err.message : 'Playback failed')
    );
  }, []);

  // Both of these are the same picture on the CDN under different crops, so
  // either one, asked for uncropped, gives the whole frame.
  const heroUri = uncroppedArtworkUrl(
    (detail?.heroUrl ?? params.thumbnailUrl) || undefined,
    FULL_ART_PX
  );
  useEffect(() => {
    if (!heroUri) return;
    let cancelled = false;
    averageArtworkColor(heroUri).then((colour) => {
      if (!cancelled) setTint(colour);
    });
    return () => {
      cancelled = true;
    };
  }, [heroUri]);

  const shownTracks = openAlbum ? albumTracks : (detail?.tracks ?? null);
  const latest = detail?.albums[0];
  const restOfAlbums = detail?.albums.slice(1) ?? [];

  return (
    <ThemedView style={styles.container}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        onContentSizeChange={(_width, height) => setContentHeight(height)}
        contentContainerStyle={[styles.content, { paddingBottom: listBottomPadding }]}>
        {heroUri ? (
          <Image
            source={{ uri: heroUri }}
            contentFit="contain"
            style={[styles.hero, { aspectRatio: heroAspect }]}
            onLayout={({ nativeEvent }) => setHeroHeight(nativeEvent.layout.height)}
            onLoad={({ source }) => {
              if (source?.width && source?.height) setHeroAspect(source.width / source.height);
            }}
          />
        ) : null}

        {/* The picture dissolves into the artwork's own colour, and that
            colour is what the page carries on with - so there is no edge
            between the two, and no second panel. Drawn after the picture so
            it lands on top of it, and before the content so the content
            lands on top of both. */}
        {tint && heroHeight ? (
          <>
            <Image
              source={{ uri: FULL_FADE_GRADIENT_URI }}
              contentFit="fill"
              tintColor={tint}
              style={[
                styles.dissolve,
                { top: heroHeight * (1 - DISSOLVE), height: heroHeight * DISSOLVE },
              ]}
            />
            <Image
              source={{ uri: FULL_FADE_GRADIENT_URI }}
              contentFit="fill"
              tintColor={tint}
              style={[
                styles.pageTint,
                {
                  top: heroHeight,
                  height: Math.max(MIN_TINT_HEIGHT, contentHeight - heroHeight),
                },
              ]}
            />
          </>
        ) : null}

        <View style={styles.body}>
          <ThemedText style={styles.name} numberOfLines={2}>
            {artistName}
          </ThemedText>

          <View style={styles.actions}>
            <Pressable
              onPress={() => setShowInfo((value) => !value)}
              disabled={!detail?.description}
              accessibilityLabel="About this artist"
              style={({ pressed }) => [
                styles.sideButton,
                {
                  backgroundColor: theme.text + '26',
                  opacity: detail?.description ? 1 : 0.4,
                },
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
                const list = shownTracks ?? [];
                if (list.length) onSelectTrack(list[0], 0, list);
              }}
              disabled={!shownTracks?.length}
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
              onPress={() => {
                const list = shownTracks ?? [];
                if (!list.length) return;
                const shuffled = [...list].sort(() => Math.random() - 0.5);
                onSelectTrack(shuffled[0], 0, shuffled);
              }}
              disabled={!shownTracks?.length}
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

          {showInfo && detail?.description ? (
            <ThemedText type="small" style={styles.description}>
              {detail.description}
            </ThemedText>
          ) : null}

          {error ? (
            <View style={[styles.errorBanner, { backgroundColor: theme.danger + '1A' }]}>
              <ThemedText type="small" style={{ color: theme.danger }}>
                {error}
              </ThemedText>
            </View>
          ) : null}

          {loading ? <ActivityIndicator color={theme.text} style={styles.loader} /> : null}

          {latest && !openAlbum ? (
            <GlassSurface style={styles.latestCard}>
              <Pressable
                onPress={() => setOpenAlbum(latest)}
                style={({ pressed }) => [styles.latestInner, pressed && styles.pressed]}>
                <Image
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

          {openAlbum ? (
            <Pressable
              onPress={() => setOpenAlbum(null)}
              hitSlop={12}
              accessibilityLabel="Back to artist"
              style={({ pressed }) => [styles.backToArtist, pressed && styles.pressed]}>
              <SymbolView
                name={{
                  ios: 'chevron.left',
                  android: 'chevron_left',
                  web: 'chevron_left',
                }}
                size={14}
                tintColor={theme.accent}
                fallback={<ThemedText style={{ color: theme.accent }}>‹</ThemedText>}
              />
              <ThemedText type="smallBold" style={{ color: theme.accent }}>
                {artistName || 'Back'}
              </ThemedText>
            </Pressable>
          ) : null}

          {albumLoading ? <ActivityIndicator color={theme.text} style={styles.loader} /> : null}

          {shownTracks ? (
            <>
              <ThemedText style={styles.sectionTitle}>
                {openAlbum ? openAlbum.title : 'Top Songs'}
              </ThemedText>
              {shownTracks.length === 0 ? (
                <ThemedText themeColor="textSecondary">No songs available</ThemedText>
              ) : (
                shownTracks.map((item, index) => (
                  <Pressable
                    key={item.videoId}
                    onPress={() => onSelectTrack(item, index, shownTracks)}
                    style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
                    <Image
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
                ))
              )}
            </>
          ) : null}

          {!openAlbum && restOfAlbums.length > 0 ? (
            <>
              <ThemedText style={styles.sectionTitle}>Albums & singles</ThemedText>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.albumRow}>
                {restOfAlbums.map((item) => (
                  <Pressable
                    key={item.id}
                    onPress={() => setOpenAlbum(item)}
                    style={({ pressed }) => [styles.albumCard, pressed && styles.pressed]}>
                    <Image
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
                  </Pressable>
                ))}
              </ScrollView>
            </>
          ) : null}
        </View>
      </ScrollView>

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

      <MiniPlayer hasTabBar={false} />
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  hero: {
    width: '100%',
  },
  dissolve: {
    position: 'absolute',
    left: 0,
    right: 0,
  },
  pageTint: {
    position: 'absolute',
    left: 0,
    right: 0,
    // Full colour where the picture left off, thinning out down the page.
    transform: [{ scaleY: -1 }],
  },
  content: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: MaxContentWidth,
  },
  body: {
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.two,
  },
  name: {
    fontSize: 34,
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
  description: {
    paddingBottom: Spacing.three,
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
  backToArtist: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
    paddingBottom: Spacing.two,
  },
  sectionTitle: {
    fontSize: 22,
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
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingVertical: Spacing.two,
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
