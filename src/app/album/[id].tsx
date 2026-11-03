import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AddToPlaylistSheet } from '@/components/add-to-playlist-sheet';
import { ColorTint } from '@/components/color-tint';
import { ErrorBanner } from '@/components/error-banner';
import { SkeletonTrackRows } from '@/components/skeleton';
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
import { artworkUrl, FULL_ART_PX, THUMB_ART_PX, TINT_SAMPLE_PX } from '@/lib/artwork';
import { averageArtworkColor } from '@/lib/artwork-color';
import { formatDuration } from '@/lib/format-duration';
import { getAlbumTracks, getYouTubePlaylistTracks, type TrackSummary } from '@/lib/music';
import { openTrackArtist } from '@/lib/open-artist';
import { shareTrack } from '@/lib/share';
import { addToQueue, playNext, playTrack } from '@/lib/player';
import { useAuth } from '@/lib/auth';
import { selectionFeedback } from '@/lib/haptics';
import { addTracksToPlaylist, createPlaylist, setPlaylistImage } from '@/lib/playlists';
import { shuffled } from '@/lib/shuffle';

/** The cover is the centrepiece, as on the playlist page. */
const COVER = 240;
/** Songs written per request when saving to the library. */
const SAVE_BLOCK = 100;
const PLAY_BUTTON = 76;
const SIDE_BUTTON = 52;

/**
 * One album's songs.
 *
 * Tapping an album used to fetch its tracks and start playing them, on the
 * grounds that there was no screen worth putting in between. There is now: the
 * running order is part of what an album is, and this is the one place a song
 * on it can be queued or saved on its own rather than the whole record at once.
 */
export default function AlbumPage() {
  const baseTheme = useTheme();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{
    id: string;
    title?: string;
    subtitle?: string;
    thumbnailUrl?: string;
    /** 'playlist' for one of YouTube's own playlists, which opens here too. */
    kind?: 'album' | 'playlist';
  }>();
  const albumId = params.id;
  // A community or chart playlist is laid out like an album - cover, play,
  // shuffle, the songs - but its songs come from many records, so each row
  // shows its own cover rather than a track number.
  const isPlaylist = params.kind === 'playlist';
  const [loaded, setLoaded] = useState<{ id: string; tracks: TrackSummary[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Bumped by Retry, which is what the fetch below hangs off. */
  const [reloadToken, setReloadToken] = useState(0);
  const [actionsFor, setActionsFor] = useState<TrackSummary | null>(null);
  // Kept apart from actionsFor: the menu closes as the picker opens, so one
  // piece of state cannot hold both.
  const [savingToPlaylist, setSavingToPlaylist] = useState<TrackSummary | null>(null);
  const [tint, setTint] = useState<string | null>(null);
  // The whole page in its artwork's colour, top to bottom, as BitChord does,
  // rather than a wash that fades to black partway down. Light or dark
  // setting aside, like the player: the page is the artwork's.
  const palette = useMemo(() => (tint ? pagePalette(tint) : null), [tint]);
  const theme = palette ?? baseTheme;
  const listBottomPadding = useListBottomPadding();

  const cover = artworkUrl(params.thumbnailUrl, FULL_ART_PX);
  // Null while this album's songs are still on their way, which is what the
  // page draws its loading state from.
  const tracks = loaded && loaded.id === albumId ? loaded.tracks : null;

  useEffect(() => {
    let cancelled = false;
    (isPlaylist
      ? getYouTubePlaylistTracks(albumId)
      : getAlbumTracks(albumId, { artist: params.subtitle, thumbnailUrl: params.thumbnailUrl })
    )
      .then((result) => {
        if (cancelled) return;
        setLoaded({ id: albumId, tracks: result });
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoaded({ id: albumId, tracks: [] });
        setError(friendlyError(err, isPlaylist ? 'Could not open that playlist' : 'Could not open that album'));
      });
    return () => {
      cancelled = true;
    };
  }, [albumId, isPlaylist, params.subtitle, params.thumbnailUrl, reloadToken]);

  // Back to the loading state first, so the retry is visibly happening.
  const retry = useCallback(() => {
    setError(null);
    setLoaded(null);
    setReloadToken((token) => token + 1);
  }, []);

  // Colours the page from the cover, the way the playlist and artist pages do.
  useEffect(() => {
    let cancelled = false;
    const sample = artworkUrl(params.thumbnailUrl, TINT_SAMPLE_PX);
    if (!sample) return;
    averageArtworkColor(sample)
      .then((colour) => {
        if (!cancelled) setTint(colour);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [params.thumbnailUrl]);

  const { session } = useAuth();
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const saveToLibrary = useCallback(async () => {
    const userId = session?.user.id;
    if (!tracks?.length || !userId) return;
    setSaveState('saving');
    setError(null);
    try {
      const playlist = await createPlaylist(params.title || (isPlaylist ? 'Playlist' : 'Album'), userId);
      // In blocks, as the playlist import does, so a long chart is not one
      // oversized request.
      for (let start = 0; start < tracks.length; start += SAVE_BLOCK) {
        await addTracksToPlaylist(playlist.id, tracks.slice(start, start + SAVE_BLOCK), start);
      }
      if (params.thumbnailUrl) {
        await setPlaylistImage(playlist.id, artworkUrl(params.thumbnailUrl, FULL_ART_PX) ?? params.thumbnailUrl).catch(
          () => {}
        );
      }
      selectionFeedback();
      setSaveState('saved');
    } catch (err) {
      setSaveState('idle');
      setError(friendlyError(err, 'Could not add this to your library'));
    }
  }, [session?.user.id, tracks, params.title, params.thumbnailUrl, isPlaylist]);

  const playFrom = useCallback((list: TrackSummary[], index: number) => {
    if (!list.length) return;
    const art = artworkUrl(list[index].thumbnailUrl, FULL_ART_PX);
    if (art) Image.prefetch(art).catch(() => {});
    playTrack(list[index], { queue: list, index }).catch((err) =>
      setError(friendlyError(err, 'Playback failed'))
    );
  }, []);

  const actions: TrackAction[] = [
    {
      key: 'next',
      label: 'Play next',
      icon: { ios: 'text.insert', android: 'playlist_play', web: 'playlist_play' },
      onPress: (track) => {
        setActionsFor(null);
        playNext(track).catch(() => {});
      },
    },
    {
      key: 'queue',
      label: 'Add to the queue',
      icon: { ios: 'text.badge.plus', android: 'queue_music', web: 'queue_music' },
      onPress: (track) => {
        setActionsFor(null);
        addToQueue(track).catch(() => {});
      },
    },
    {
      key: 'artist',
      label: 'Go to the artist',
      icon: { ios: 'person', android: 'person', web: 'person' },
      onPress: (track) => {
        setActionsFor(null);
        openTrackArtist(track)
          .then((opened) => {
            if (!opened) setError('Could not find this artist');
          })
          .catch(() => setError('Could not find this artist'));
      },
    },
    {
      key: 'playlist',
      label: 'Save to playlist',
      icon: { ios: 'plus.rectangle.on.folder', android: 'playlist_add', web: 'playlist_add' },
      onPress: (track) => {
        setActionsFor(null);
        setSavingToPlaylist(track);
      },
    },
    {
      key: 'share',
      label: 'Share',
      icon: { ios: 'square.and.arrow.up', android: 'share', web: 'share' },
      onPress: (track) => {
        setActionsFor(null);
        shareTrack(track).catch(() => {});
      },
    },
  ];

  return (
    <ThemeOverride value={palette}>
    <ThemedView style={styles.container}>
      <ColorTint tint={tint} />
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + Spacing.five, paddingBottom: listBottomPadding },
        ]}>
        <Image
          transition={180}
          source={{ uri: cover }}
          contentFit="cover"
          style={[styles.cover, { backgroundColor: theme.backgroundElement }]}
        />
        <ThemedText style={styles.title} numberOfLines={2}>
          {params.title ?? (isPlaylist ? 'Playlist' : 'Album')}
        </ThemedText>
        {params.subtitle ? (
          <ThemedText themeColor="textSecondary" numberOfLines={1}>
            {params.subtitle}
          </ThemedText>
        ) : null}
        <ThemedText type="small" themeColor="textSecondary">
          {tracks === null ? 'Loading' : tracks.length === 1 ? '1 song' : `${tracks.length} songs`}
        </ThemedText>

        {/* Retry only for an album that failed to load; with its songs on
            screen, an error is about playing one of them. */}
        <ErrorBanner message={error} onRetry={tracks && !tracks.length ? retry : undefined} />

        <View style={styles.buttons}>
          <Pressable
            onPress={() => tracks && playFrom(shuffled(tracks), 0)}
            disabled={!tracks?.length}
            accessibilityLabel="Shuffle"
            style={({ pressed }) => [
              styles.circle,
              { backgroundColor: theme.backgroundElement, opacity: tracks?.length ? 1 : 0.4 },
              pressed && styles.pressed,
            ]}>
            <SymbolView
              name={{ ios: 'shuffle', android: 'shuffle', web: 'shuffle' }}
              size={22}
              tintColor={theme.text}
              fallback={<ThemedText>⤨</ThemedText>}
            />
          </Pressable>

          <Pressable
            onPress={() => tracks && playFrom(tracks, 0)}
            disabled={!tracks?.length}
            accessibilityLabel="Play"
            style={({ pressed }) => [
              styles.playButton,
              { backgroundColor: theme.accent, opacity: tracks?.length ? 1 : 0.4 },
              pressed && styles.pressed,
            ]}>
            <SymbolView
              name={{ ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }}
              size={30}
              // The colour made to sit on the accent: white on the app's red,
              // the page's deep shade on a page's pale tint - fixed white
              // vanished there once the cover's colour came in.
              tintColor={theme.accentText}
              fallback={<ThemedText style={{ color: theme.accentText }}>▶</ThemedText>}
            />
          </Pressable>

          {/* Saves the whole record as one of the account's own playlists,
              so it is in the Library to come back to and can be downloaded.
              Single songs still go to the queue from their menus. */}
          <Pressable
            onPress={saveToLibrary}
            disabled={!tracks?.length || saveState !== 'idle'}
            accessibilityLabel={
              saveState === 'saved' ? 'Added to your library' : 'Add to your library'
            }
            style={({ pressed }) => [
              styles.circle,
              {
                backgroundColor: theme.backgroundElement,
                opacity: tracks?.length || saveState === 'saved' ? 1 : 0.4,
              },
              pressed && styles.pressed,
            ]}>
            {saveState === 'saving' ? (
              <ActivityIndicator color={theme.text} />
            ) : (
              <SymbolView
                name={
                  saveState === 'saved'
                    ? { ios: 'checkmark', android: 'check', web: 'check' }
                    : { ios: 'plus', android: 'add', web: 'add' }
                }
                size={22}
                tintColor={theme.text}
                fallback={<ThemedText>{saveState === 'saved' ? '✓' : '＋'}</ThemedText>}
              />
            )}
          </Pressable>
        </View>

        {tracks === null ? (
          <SkeletonTrackRows art={24} />
        ) : (
          tracks.map((track, index) => (
            <SwipeToQueue track={track} key={`${track.videoId}-${index}`}>
              <Pressable
                android_ripple={ripple(theme.text + '1F')}
onPress={() => playFrom(tracks, index)}
                onLongPress={() => setActionsFor(track)}
                style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
                {/* Numbered on an album, where every song shares one cover and
                    a column of the same thumbnail says nothing; covered on a
                    playlist, where each song brings its own. */}
                {isPlaylist ? (
                  <Image
                    transition={180}
                    source={{ uri: artworkUrl(track.thumbnailUrl, THUMB_ART_PX) }}
                    contentFit="cover"
                    style={[styles.rowArt, { backgroundColor: theme.backgroundElement }]}
                  />
                ) : (
                  <ThemedText type="small" themeColor="textSecondary" style={styles.rowNumber}>
                    {index + 1}
                  </ThemedText>
                )}
                <View style={styles.rowText}>
                  <ThemedText numberOfLines={1} style={styles.rowTitle}>
                    {track.title}
                  </ThemedText>
                  <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                    {track.artist}
                  </ThemedText>
                </View>
                {formatDuration(track.durationSeconds) ? (
                  <ThemedText type="small" themeColor="textSecondary">
                    {formatDuration(track.durationSeconds)}
                  </ThemedText>
                ) : null}
                <Pressable
                  onPress={() => setActionsFor(track)}
                  hitSlop={10}
                  accessibilityLabel={`More options for ${track.title}`}
                  style={({ pressed }) => pressed && styles.pressed}>
                  <SymbolView
                    name={{ ios: 'ellipsis', android: 'more_horiz', web: 'more_horiz' }}
                    size={20}
                    tintColor={theme.textSecondary}
                    fallback={<ThemedText themeColor="textSecondary">···</ThemedText>}
                  />
                </Pressable>
              </Pressable>
            </SwipeToQueue>
          ))
        )}
      </ScrollView>

      <Pressable
        onPress={() => router.back()}
        hitSlop={12}
        accessibilityLabel="Back"
        style={({ pressed }) => [
          styles.backButton,
          { top: insets.top + Spacing.one, backgroundColor: theme.background + '80' },
          pressed && styles.pressed,
        ]}>
        <SymbolView
          name={{ ios: 'chevron.left', android: 'chevron_left', web: 'chevron_left' }}
          size={20}
          tintColor={theme.text}
          fallback={<ThemedText>‹</ThemedText>}
        />
      </Pressable>

      <TrackActionsSheet track={actionsFor} actions={actions} onClose={() => setActionsFor(null)} />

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

const styles = StyleSheet.create({
  rowArt: {
    width: 44,
    height: 44,
    borderRadius: Spacing.one + 2,
  },
  container: {
    flex: 1,
  },
  content: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: MaxContentWidth,
    paddingHorizontal: Spacing.three,
    alignItems: 'center',
    gap: Spacing.one,
  },
  cover: {
    width: COVER,
    height: COVER,
    borderRadius: Spacing.three,
    marginBottom: Spacing.three,
  },
  title: {
    fontSize: 26,
    letterSpacing: -0.5,
    lineHeight: 32,
    fontWeight: '700',
    textAlign: 'center',
  },
  buttons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.four,
    paddingVertical: Spacing.three,
  },
  playButton: {
    width: PLAY_BUTTON,
    height: PLAY_BUTTON,
    borderRadius: PLAY_BUTTON / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  circle: {
    width: SIDE_BUTTON,
    height: SIDE_BUTTON,
    borderRadius: SIDE_BUTTON / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    width: '100%',
    paddingVertical: Spacing.two,
  },
  rowNumber: {
    width: 24,
    textAlign: 'center',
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
  errorBanner: {
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  loader: {
    paddingVertical: Spacing.four,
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
