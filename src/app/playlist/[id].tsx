import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  Dimensions,
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ColorTint } from '@/components/color-tint';
import { ErrorBanner } from '@/components/error-banner';
import { SkeletonTrackRows } from '@/components/skeleton';
import { DraggableTrackList } from '@/components/draggable-track-list';
import { GlassSurface } from '@/components/glass-surface';
import { ProgressRing } from '@/components/progress-ring';
import { TrackActionsSheet, type TrackAction } from '@/components/track-actions-sheet';
import { MiniPlayer, useListBottomPadding } from '@/components/mini-player';
import { FilledIcon } from '@/components/filled-icon';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MaxContentWidth, MaxFontScale, Spacing } from '@/constants/theme';
import { useDownloads } from '@/hooks/use-downloads';
import { ThemeOverride, useTheme } from '@/hooks/use-theme';
import { pagePalette } from '@/lib/player-palette';
import { friendlyError } from '@/lib/friendly-error';
import { artworkUrl, FULL_ART_PX } from '@/lib/artwork';
import { confirmDestructive } from '@/lib/confirm';
import {
  downloadPlaylist,
  downloadTrack,
  playlistDownloadState,
  removePlaylistDownload,
  removeTrackDownload,
  savedPlaylistTracks,
  type PlaylistDownloadState,
} from '@/lib/downloads';
import { averageArtworkColor } from '@/lib/artwork-color';
import { relativeTime } from '@/lib/relative-time';
import type { TrackSummary } from '@/lib/music';
import { useAuth } from '@/lib/auth';
import { suggestCovers } from '@/lib/cover-suggest';
import { getLikedPlaylistId, refreshLikes } from '@/lib/likes';
import { isOffline, subscribeToNetwork } from '@/lib/network';
import { openTrackArtist } from '@/lib/open-artist';
import { shareTrack } from '@/lib/share';
import { addToQueue, getQueueSnapshot, playNext, playTrack, subscribeToQueue } from '@/lib/player';
import { shuffled } from '@/lib/shuffle';
import {
  adoptCover,
  deletePlaylist,
  describeImageUrl,
  getPlaylist,
  getPlaylistTracks,
  removeTrackFromPlaylist,
  setPlaylistImage,
  setPlaylistOrder,
  subscribeToPlaylistChanges,
} from '@/lib/playlists';

/** The cover is the centrepiece here, so it takes most of the width. */
const COVER = Math.min(240, Math.round(Dimensions.get('window').width * 0.62));

export default function PlaylistPage() {
  const baseTheme = useTheme();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id: string; name?: string; imageUrl?: string }>();
  const playlistId = params.id;
  const userId = useAuth().session?.user.id;
  // Null until the first load lands; see the same note on the library screen.
  const [tracks, setTracks] = useState<TrackSummary[] | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  // Starts as whatever the library row already knew, so the cover is there on
  // the first frame instead of after a round trip.
  const [imageUrl, setImageUrl] = useState(params.imageUrl || undefined);
  const [editingImage, setEditingImage] = useState(false);
  const [draftUrl, setDraftUrl] = useState('');
  const [savingImage, setSavingImage] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  /** Covers found for this playlist's name, to tap rather than to type. */
  const [covers, setCovers] = useState<string[]>([]);
  const [imageError, setImageError] = useState<string | null>(null);
  const [createdAt, setCreatedAt] = useState<string | undefined>(undefined);
  const [tint, setTint] = useState<string | null>(null);
  // The whole page in its artwork's colour, top to bottom, as BitChord does,
  // rather than a wash that fades to black partway down. Light or dark
  // setting aside, like the player: the page is the artwork's.
  const palette = useMemo(() => (tint ? pagePalette(tint) : null), [tint]);
  const theme = palette ?? baseTheme;
  const [error, setError] = useState<string | null>(null);
  const listBottomPadding = useListBottomPadding(false);
  const downloads = useDownloads();
  const offline = playlistDownloadState(downloads, playlistId, tracks ?? []);
  const noConnection = useSyncExternalStore(subscribeToNetwork, isOffline, isOffline);
  /** What the find field holds; the list shows only the songs that match it. */
  const [filter, setFilter] = useState('');
  const shown = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    if (!needle) return tracks ?? [];
    return (tracks ?? []).filter((track) =>
      [track.title, track.artist, track.album].some((field) =>
        field?.toLowerCase().includes(needle)
      )
    );
  }, [tracks, filter]);
  const queue = useSyncExternalStore(subscribeToQueue, getQueueSnapshot, getQueueSnapshot);
  /**
   * The row to mark as playing.
   *
   * Matched on the song rather than on where the queue happens to be, because
   * a playlist can be playing from anywhere - shuffled, or queued up song by
   * song - and what someone looking at this page wants to know is which of
   * these songs is the one they can hear.
   */
  const playingVideoId = queue.tracks[queue.index]?.videoId;
  // Rebuilt only when what is on disk changes, not on every progress tick.
  const downloadedIds = useMemo(() => new Set(Object.keys(downloads.tracks)), [downloads.tracks]);
  // Within the songs on screen, which are all of them unless a find narrows it.
  const currentIndex = useMemo(
    () => (playingVideoId ? shown.findIndex((t) => t.videoId === playingVideoId) : -1),
    [shown, playingVideoId]
  );

  useEffect(() => {
    if (!playlistId) return;
    let cancelled = false;
    // Offline the answer is already known: this playlist's downloaded copy, or
    // nothing. Asking the server first only added the wait for it to fail.
    const offlineCopy = noConnection ? savedPlaylistTracks(playlistId) : null;

    if (!noConnection) getPlaylist(playlistId)
      .then((playlist) => {
        if (cancelled || !playlist) return;
        setImageUrl(playlist.imageUrl);
        setCreatedAt(playlist.createdAt);
      })
      .catch(() => {});

    (offlineCopy ? Promise.resolve(offlineCopy) : getPlaylistTracks(playlistId))
      .then(async (result) => {
        if (cancelled) return;
        setTracks(result);
        setError(null);
        // A cover write is a request too, and the copy is not news to the server.
        if (offlineCopy) return;
        // Catches up the playlists that were made before songs started
        // bringing a cover with them. The write only lands on a playlist that
        // has none, so opening one that does costs a no-op.
        const first = result[0]?.thumbnailUrl;
        if (!first) return;
        await adoptCover(playlistId, first).catch(() => {});
        if (!cancelled) setImageUrl((current) => current ?? first);
      })
      .catch((err) => {
        if (cancelled) return;
        // A downloaded playlist opens from what was saved with it. This is the
        // case that matters most - no connection - and the page is otherwise
        // the one place those songs can be played from.
        const saved = savedPlaylistTracks(playlistId);
        if (saved) {
          console.warn('Playlist could not be loaded; showing the downloaded copy', err);
          setTracks(saved);
          setError(null);
          return;
        }
        setError(friendlyError(err, 'Could not load the playlist'));
      })
      .finally(() => {
        if (!cancelled) setRefreshing(false);
      });
    return () => {
      cancelled = true;
    };
    // The connection coming back loads the playlist from the server again, so
    // anything changed on another device replaces the downloaded copy.
  }, [playlistId, reloadToken, noConnection]);

  // A song added to this playlist from the player should appear in it.
  useEffect(
    () =>
      subscribeToPlaylistChanges((changed) => {
        if (changed === playlistId) setReloadToken((token) => token + 1);
      }),
    [playlistId]
  );

  // The page takes its colour from the cover, so it changes with the cover.
  useEffect(() => {
    if (!imageUrl) return;
    let cancelled = false;
    averageArtworkColor(imageUrl).then((colour) => {
      if (!cancelled) setTint(colour);
    });
    return () => {
      cancelled = true;
    };
  }, [imageUrl]);

  const refresh = useCallback(() => {
    setRefreshing(true);
    setReloadToken((token) => token + 1);
  }, []);

  const onPlay = useCallback(
    (index: number) => {
      const track = tracks?.[index];
      if (!track) return;
      const art = artworkUrl(track.thumbnailUrl, FULL_ART_PX);
      if (art) Image.prefetch(art).catch(() => {});
      playTrack(track, { queue: tracks ?? [track], index }).catch((err) =>
        setError(friendlyError(err, 'Playback failed'))
      );
    },
    [tracks]
  );

  // A row found by a search still plays the whole playlist from that song:
  // the find is a way to reach a song, not a new, shorter queue.
  const onPlayShown = useCallback(
    (index: number) => {
      const song = shown[index];
      const at = song && tracks ? tracks.indexOf(song) : -1;
      if (at >= 0) onPlay(at);
    },
    [shown, tracks, onPlay]
  );

  const onShuffle = useCallback(() => {
    if (!tracks?.length) return;
    const order = shuffled(tracks);
    const art = artworkUrl(order[0].thumbnailUrl, FULL_ART_PX);
    if (art) Image.prefetch(art).catch(() => {});
    playTrack(order[0], { queue: order, index: 0 }).catch((err) =>
      setError(friendlyError(err, 'Playback failed'))
    );
  }, [tracks]);

  const onRemove = useCallback(
    async (song: TrackSummary) => {
      // Asked even from the menu: taking a song out of a playlist cannot be
      // undone from here, and the menu is one tap from the row that plays it.
      const goAhead = await confirmDestructive({
        title: 'Remove from this playlist?',
        message: `${song.title} will be taken out of this playlist.`,
        confirmLabel: 'Remove',
      });
      if (!goAhead) return;

      // Removed here first so the row goes as it is confirmed; a failure puts it
      // back by reloading rather than by guessing.
      setTracks((current) => (current ?? []).filter((track) => track.videoId !== song.videoId));
      try {
        await removeTrackFromPlaylist(playlistId, song.videoId);
        // Liked songs are a playlist like any other, so this is also how a
        // song gets unliked. Every heart in the app has to hear about it.
        if (userId && playlistId === getLikedPlaylistId()) {
          refreshLikes(userId).catch(() => {});
        }
      } catch (err) {
        setError(friendlyError(err, 'Could not remove that song'));
        refresh();
      }
    },
    [playlistId, refresh, userId]
  );

  /**
   * The row menu. Closed before anything happens, so a confirmation is not
   * asked from behind a sheet that is still covering the list.
   */
  const [actionsFor, setActionsFor] = useState<TrackSummary | null>(null);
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
      key: 'download',
      label: actionsFor && actionsFor.videoId in downloads.tracks ? 'Remove download' : 'Download',
      icon:
        actionsFor && actionsFor.videoId in downloads.tracks
          ? { ios: 'arrow.down.circle.fill', android: 'download_done', web: 'download_done' }
          : { ios: 'arrow.down.circle', android: 'download', web: 'download' },
      onPress: (song) => {
        setActionsFor(null);
        // A song saved on its own outlives the playlist it was saved from,
        // which is the difference between this and the button on the header.
        if (song.videoId in downloads.tracks) removeTrackDownload(song.videoId);
        else downloadTrack(song);
      },
    },
    {
      key: 'artist',
      label: 'Go to the artist',
      icon: { ios: 'person', android: 'person', web: 'person' },
      onPress: (song) => {
        setActionsFor(null);
        openTrackArtist(song)
          .then((opened) => {
            if (!opened) setError('Could not find this artist');
          })
          .catch(() => setError('Could not find this artist'));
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
    {
      key: 'remove',
      label: 'Remove from this playlist',
      icon: { ios: 'trash', android: 'delete', web: 'delete' },
      destructive: true,
      onPress: (song) => {
        setActionsFor(null);
        onRemove(song);
      },
    },
  ];

  const onSaveImage = useCallback(async () => {
    setSavingImage(true);
    setImageError(null);
    try {
      const trimmed = draftUrl.trim();
      if (trimmed) {
        const complaint = await describeImageUrl(trimmed);
        if (complaint) {
          setImageError(complaint);
          return;
        }
      }
      setImageUrl(await setPlaylistImage(playlistId, trimmed));
      setEditingImage(false);
      setError(null);
    } catch (err) {
      setImageError(friendlyError(err, 'Could not save the cover'));
    } finally {
      setSavingImage(false);
    }
  }, [playlistId, draftUrl]);

  const onReorder = useCallback(
    (next: TrackSummary[]) => {
      // Shown in the new order straight away; the write is a few requests and
      // waiting on it would make the drag feel like it had not taken.
      const previous = tracks;
      setTracks(next);
      setPlaylistOrder(playlistId, next).catch((err) => {
        setTracks(previous);
        setError(friendlyError(err, 'Could not save the new order'));
      });
    },
    [playlistId, tracks]
  );

  /**
   * Saves the playlist for offline, or gives it up.
   *
   * The whole list is handed over rather than a playlist id, because what is
   * saved has to be usable with nothing to ask: the songs are remembered
   * alongside the files, not read back from the server later.
   */
  const onToggleOffline = useCallback(async () => {
    if (!tracks?.length) return;
    if (!offline.wanted) {
      downloadPlaylist(playlistId, tracks);
      return;
    }
    const goAhead = await confirmDestructive({
      title: 'Remove downloads?',
      message: `${params.name ?? 'This playlist'} will need a connection to play again.`,
      confirmLabel: 'Remove',
    });
    // Songs another downloaded playlist also wants are kept; the rest go.
    if (goAhead) removePlaylistDownload(playlistId);
  }, [offline.wanted, playlistId, params.name, tracks]);

  const onDelete = useCallback(() => {
    Alert.alert('Delete playlist?', 'This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await deletePlaylist(playlistId);
            router.back();
          } catch (err) {
            setError(friendlyError(err, 'Could not delete the playlist'));
          }
        },
      },
    ]);
  }, [playlistId]);

  // Scrolls away with the songs, the way a detail screen does - only the
  // back and delete controls stay put.
  const header = (
    <>
      <Pressable
        onPress={() => {
          setDraftUrl(imageUrl ?? '');
          setImageError(null);
          setEditingImage(true);
        }}
        accessibilityLabel="Change cover"
        style={({ pressed }) => [styles.cover, pressed && styles.pressed]}>
        {imageUrl ? (
          <Image
            transition={180}
            source={{ uri: imageUrl }}
            contentFit="cover"
            style={styles.coverArt}
            // A link that passed the check can still fail later - moved,
            // expired, or a host that refuses to serve it to an app.
            onError={() => setImageError('That cover would not load.')}
          />
        ) : (
          <View
            style={[
              styles.coverArt,
              styles.coverEmpty,
              { backgroundColor: theme.backgroundElement },
            ]}>
            <SymbolView
              name={{ ios: 'photo', android: 'image', web: 'image' }}
              size={32}
              tintColor={theme.textSecondary}
              fallback={<ThemedText themeColor="textSecondary">▦</ThemedText>}
            />
            <ThemedText type="small" themeColor="textSecondary">
              Add a cover
            </ThemedText>
          </View>
        )}
      </Pressable>

      <ThemedText style={styles.title} numberOfLines={2}>
        {params.name ?? 'Playlist'}
      </ThemedText>
      <ThemedText style={styles.subtitle} themeColor="textSecondary">
        {tracks?.length === 1 ? '1 song' : `${tracks?.length ?? 0} songs`}
      </ThemedText>
      {offlineLabel(offline) ? (
        <View style={styles.offlineLine}>
          <SymbolView
            name={{
              ios: offline.working ? 'arrow.down.circle' : 'arrow.down.circle.fill',
              android: 'download',
              web: 'download',
            }}
            size={13}
            tintColor={offline.failed ? theme.danger : theme.accent}
            fallback={<ThemedText style={{ color: theme.accent }}>↓</ThemedText>}
          />
          <ThemedText
            type="small"
            style={{ color: offline.failed ? theme.danger : theme.accent }}>
            {offlineLabel(offline)}
          </ThemedText>
        </View>
      ) : null}
      {relativeTime(createdAt) ? (
        <ThemedText type="small" themeColor="textSecondary" style={styles.stamp}>
          Made {relativeTime(createdAt)}
        </ThemedText>
      ) : null}

      <View style={styles.actions}>
        <Pressable
          onPress={onShuffle}
          disabled={!tracks?.length}
          accessibilityLabel="Shuffle"
          style={({ pressed }) => [
            styles.circle,
            { backgroundColor: theme.backgroundElement, opacity: tracks?.length ? 1 : 0.4 },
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
          onPress={() => onPlay(0)}
          disabled={!tracks?.length}
          style={({ pressed }) => [
            styles.playButton,
            { backgroundColor: theme.text, opacity: tracks?.length ? 1 : 0.4 },
            pressed && styles.pressed,
          ]}>
          <FilledIcon name="play" size={22} color={theme.background} />
          <ThemedText style={[styles.playLabel, { color: theme.background }]}>Play</ThemedText>
        </Pressable>

        <Pressable
          onPress={() => {
            setDraftUrl(imageUrl ?? '');
            setImageError(null);
            setEditingImage(true);
          }}
          accessibilityLabel="Change cover"
          style={({ pressed }) => [
            styles.circle,
            { backgroundColor: theme.backgroundElement },
            pressed && styles.pressed,
          ]}>
          <SymbolView
            name={{ ios: 'photo', android: 'image', web: 'image' }}
            size={20}
            tintColor={theme.text}
            fallback={<ThemedText>▦</ThemedText>}
          />
        </Pressable>

        {/* Two states in one button, the way a download control always works:
            an empty arrow to ask for the songs, a filled one that gives them
            back. While it runs it shows the ring filling rather than a
            spinner, because the wait is long enough to want a measure of it. */}
        <Pressable
          onPress={onToggleOffline}
          disabled={!tracks?.length}
          accessibilityLabel={offline.wanted ? 'Remove downloads' : 'Download this playlist'}
          style={({ pressed }) => [
            styles.circle,
            { backgroundColor: theme.backgroundElement, opacity: tracks?.length ? 1 : 0.4 },
            pressed && styles.pressed,
          ]}>
          {offline.working ? (
            <ProgressRing
              fraction={offline.fraction}
              size={24}
              colour={theme.accent}
              trackColour={theme.accent + '33'}
            />
          ) : (
            <SymbolView
              name={{
                ios: offline.wanted ? 'arrow.down.circle.fill' : 'arrow.down.circle',
                android: 'download',
                web: 'download',
              }}
              size={20}
              tintColor={offline.wanted ? theme.accent : theme.text}
              fallback={<ThemedText>↓</ThemedText>}
            />
          )}
        </Pressable>
      </View>

      {/* Retry while the songs never arrived; after that, errors are about one
          song or one change, and the page itself is fine. */}
      <ErrorBanner message={error} onRetry={tracks === null ? refresh : undefined} />

      {/* Part of the header, so it scrolls away with it rather than taking a
          strip of every screenful of songs. */}
      {tracks?.length ? (
        <GlassSurface style={styles.findBar}>
          <SymbolView
            name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
            size={15}
            tintColor={theme.textSecondary}
            fallback={<ThemedText themeColor="textSecondary">⌕</ThemedText>}
          />
          <TextInput
            maxFontSizeMultiplier={MaxFontScale}
            value={filter}
            onChangeText={setFilter}
            placeholder="Find in playlist"
            placeholderTextColor={theme.textSecondary}
            returnKeyType="search"
            autoCorrect={false}
            style={[styles.findInput, { color: theme.text }]}
          />
          {filter ? (
            <Pressable onPress={() => setFilter('')} hitSlop={10} accessibilityLabel="Clear find">
              <SymbolView
                name={{ ios: 'xmark.circle.fill', android: 'cancel', web: 'cancel' }}
                size={15}
                tintColor={theme.textSecondary}
                fallback={<ThemedText themeColor="textSecondary">✕</ThemedText>}
              />
            </Pressable>
          ) : null}
        </GlassSurface>
      ) : null}
    </>
  );

  return (
    <ThemeOverride value={palette}>
    <ThemedView style={styles.container}>
      <ColorTint tint={tint} />

      <View style={[styles.page, { paddingTop: insets.top + Spacing.two }]}>
        {/* Circular controls floating over the page, the way a music app's
            detail screen does it, rather than a title bar. */}
        <View style={styles.topBar}>
          <GlassSurface style={styles.glassCircle}>
            <Pressable
              onPress={() => router.back()}
              hitSlop={12}
              accessibilityLabel="Back"
              style={({ pressed }) => [styles.circleFill, pressed && styles.pressed]}>
              <SymbolView
                name={{ ios: 'chevron.left', android: 'chevron_left', web: 'chevron_left' }}
                size={18}
                tintColor={theme.text}
                fallback={<ThemedText>‹</ThemedText>}
              />
            </Pressable>
          </GlassSurface>

          <GlassSurface style={styles.glassCircle}>
            <Pressable
              onPress={onDelete}
              hitSlop={12}
              accessibilityLabel="Delete playlist"
              style={({ pressed }) => [styles.circleFill, pressed && styles.pressed]}>
              <SymbolView
                name={{ ios: 'trash', android: 'delete', web: 'delete' }}
                size={18}
                tintColor={theme.danger}
                fallback={<ThemedText style={{ color: theme.danger }}>🗑</ThemedText>}
              />
            </Pressable>
          </GlassSurface>
        </View>

        <DraggableTrackList
          swipeToQueue
          tracks={shown}
          currentIndex={currentIndex}
          downloadedIds={downloadedIds}
          downloadProgress={downloads.progress}
          onPlay={onPlayShown}
          onShowActions={setActionsFor}
          onReorder={onReorder}
          reorderable={!filter.trim()}
          offline={noConnection}
          refreshing={refreshing}
          onRefresh={refresh}
          contentContainerStyle={{ paddingBottom: listBottomPadding }}
          ListHeaderComponent={header}
          ListEmptyComponent={
            tracks ? (
              <ThemedText themeColor="textSecondary" style={styles.empty}>
                {filter.trim()
                  ? 'No songs here match that.'
                  : 'Nothing here yet. Add songs from the player.'}
              </ThemedText>
            ) : (
              <SkeletonTrackRows />
            )
          }
        />
      </View>

      <Modal
        visible={editingImage}
        animationType="fade"
        transparent
        onRequestClose={() => setEditingImage(false)}>
        <Pressable style={styles.scrim} onPress={() => setEditingImage(false)} />
        {/* Centred, so the keyboard would otherwise sit on top of the field. */}
        <KeyboardAvoidingView
          style={styles.dialogWrap}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          pointerEvents="box-none">
          <GlassSurface style={styles.dialog}>
            <ThemedText style={styles.dialogTitle}>Cover image</ThemedText>
            {/* A link, not an upload: there is no storage bucket behind this. */}
            <ThemedText type="small" themeColor="textSecondary">
              Pick a cover below, or paste a link to an image. Leave it empty to remove the cover.
            </ThemedText>
            {imageError ? (
              <ThemedText type="small" style={{ color: theme.danger }}>
                {imageError}
              </ThemedText>
            ) : null}

            {/* A tap fills the field rather than saving outright, so it can be
                changed until Save. */}
            {covers.length ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                style={styles.coverPicker}
                contentContainerStyle={styles.coverPickerRow}>
                {covers.map((url, index) => {
                  const selected = url === draftUrl;
                  return (
                    <Pressable
                      key={url}
                      onPress={() => {
                        setImageError(null);
                        setDraftUrl(url);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`Cover ${index + 1}`}
                      accessibilityState={{ selected }}
                      style={[
                        styles.coverOption,
                        { borderColor: selected ? theme.accent : 'transparent' },
                      ]}>
                      <Image
                        source={{ uri: url }}
                        contentFit="cover"
                        transition={180}
                        style={[
                          styles.coverOptionArt,
                          { backgroundColor: theme.backgroundElement },
                        ]}
                      />
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : (
            <Pressable
              onPress={async () => {
                setSuggesting(true);
                setImageError(null);
                try {
                  const name = params.name ?? '';
                  setCovers(await suggestCovers(name, tracks ?? []));
                } catch (err) {
                  setImageError(
                    friendlyError(err, 'Could not find a cover for that name')
                  );
                } finally {
                  setSuggesting(false);
                }
              }}
              disabled={suggesting}
              style={({ pressed }) => [
                styles.suggestButton,
                { backgroundColor: theme.backgroundElement },
                pressed && styles.pressed,
              ]}>
              {suggesting ? (
                <ActivityIndicator size="small" color={theme.accent} />
              ) : (
                <>
                  <SymbolView
                    name={{ ios: 'wand.and.stars', android: 'auto_awesome', web: 'auto_awesome' }}
                    size={18}
                    tintColor={theme.accent}
                    fallback={<ThemedText style={{ color: theme.accent }}>✦</ThemedText>}
                  />
                  <ThemedText type="smallBold" style={{ color: theme.accent }}>
                    Find covers
                  </ThemedText>
                </>
              )}
            </Pressable>
            )}
            {/* The field's own fill is the glass. A TextInput cannot be one
                itself - the effect is a view, and the text has to sit on top
                of it - so the glass is the frame and the input inside it is
                left transparent. */}
            <GlassSurface style={styles.dialogField}>
              <TextInput
                maxFontSizeMultiplier={MaxFontScale}
                value={draftUrl}
                onChangeText={setDraftUrl}
                onSubmitEditing={onSaveImage}
                placeholder="https://"
                placeholderTextColor={theme.textSecondary}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                returnKeyType="done"
                style={[styles.dialogInput, { color: theme.text }]}
              />
            </GlassSurface>
            <View style={styles.dialogButtons}>
              <Pressable onPress={() => setEditingImage(false)} hitSlop={10}>
                <ThemedText type="smallBold" themeColor="textSecondary">
                  Cancel
                </ThemedText>
              </Pressable>
              <Pressable onPress={onSaveImage} disabled={savingImage} hitSlop={10}>
                {savingImage ? (
                  <ActivityIndicator size="small" color={theme.accent} />
                ) : (
                  <ThemedText type="smallBold" style={{ color: theme.accent }}>
                    Save
                  </ThemedText>
                )}
              </Pressable>
            </View>
          </GlassSurface>
        </KeyboardAvoidingView>
      </Modal>

      <TrackActionsSheet
        track={actionsFor}
        actions={trackActions}
        onClose={() => setActionsFor(null)}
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
    justifyContent: 'space-between',
    paddingBottom: Spacing.three,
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
  coverEmpty: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.one,
  },
  title: {
    fontSize: 26,
    letterSpacing: -0.5,
    lineHeight: 32,
    fontWeight: '800',
    textAlign: 'center',
    paddingTop: Spacing.three,
  },
  subtitle: {
    fontSize: 20,
    letterSpacing: -0.3,
    lineHeight: 26,
    fontWeight: '600',
    textAlign: 'center',
  },
  findBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    height: 36,
    borderRadius: 18,
    paddingHorizontal: Spacing.three,
    marginBottom: Spacing.two,
    overflow: 'hidden',
  },
  findInput: {
    flex: 1,
    fontSize: 16,
    height: '100%',
  },
  offlineLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.one,
    paddingTop: 2,
  },
  stamp: {
    textAlign: 'center',
    paddingTop: 2,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.three,
    paddingVertical: Spacing.three,
  },
  playButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    borderRadius: 999,
    // Gives way on a narrow screen, where the row would run off both edges.
    width: 180,
    flexShrink: 1,
    height: 52,
  },
  playLabel: {
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '700',
  },
  scrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    // Lighter than a solid dialog's would be: the glass above takes its look
    // from whatever is behind it, and a full-strength scrim leaves it flat.
    backgroundColor: '#00000059',
  },
  dialogWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.four,
  },
  dialog: {
    width: '100%',
    maxWidth: 420,
    borderRadius: Spacing.three,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  dialogTitle: {
    fontSize: 20,
    letterSpacing: -0.3,
    lineHeight: 26,
    fontWeight: '700',
  },
  dialogField: {
    borderRadius: Spacing.two,
    overflow: 'hidden',
  },
  dialogInput: {
    paddingHorizontal: Spacing.three,
    height: 44,
    fontSize: 16,
  },
  coverPicker: {
    // To the dialog's edges, so the row reads as running past them.
    marginHorizontal: -Spacing.three,
    flexGrow: 0,
  },
  coverPickerRow: {
    gap: Spacing.one,
    paddingHorizontal: Spacing.three - 3,
  },
  coverOption: {
    borderWidth: 3,
    borderRadius: 15,
  },
  coverOptionArt: {
    width: 96,
    height: 96,
    borderRadius: 12,
  },
  suggestButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    borderRadius: Spacing.two,
    paddingVertical: Spacing.two,
    minHeight: 40,
  },
  dialogButtons: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: Spacing.four,
    paddingTop: Spacing.one,
  },
  errorBanner: {
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  hint: {
    textAlign: 'center',
    paddingBottom: Spacing.two,
  },
  empty: {
    textAlign: 'center',
    paddingTop: Spacing.six,
  },
  pressed: {
    opacity: 0.6,
  },
});

/**
 * The estimate, rounded to something a person would say out loud.
 *
 * Deliberately coarse: it is built from how fast the last few songs went, so
 * a figure to the second would be a precision the number does not have, and
 * would jitter every time a long song followed a short one.
 */
function timeLeft(seconds: number | null): string | null {
  if (seconds === null || seconds < 1) return null;
  if (seconds < 90) return 'under a minute left';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `about ${minutes} min left`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!rest) return hours === 1 ? 'about an hour left' : `about ${hours} hr left`;
  return `about ${hours} hr ${rest} min left`;
}

/**
 * The one line under the song count that says where this playlist stands.
 *
 * While it runs it names the song rather than only counting, because a count
 * that moves once a minute on a long playlist reads as something stuck. The
 * percentage moves several times a second underneath it, so between the two
 * there is always something saying the download is alive.
 */
function offlineLabel(offline: PlaylistDownloadState): string | null {
  if (!offline.wanted) return null;
  if (offline.working) {
    const done = `${Math.min(offline.have + 1, offline.total)} of ${offline.total}`;
    const percent = `${Math.round(offline.fraction * 100)}%`;
    // The remaining time goes ahead of the song's name: on a playlist long
    // enough to leave running, how much longer is the question being asked,
    // and the name is only there to show the queue is alive.
    const parts = [percent, done, timeLeft(offline.etaSeconds), offline.activeTitle];
    return parts.filter(Boolean).join(' · ');
  }
  if (offline.failed) {
    return offline.failed === 1
      ? '1 song could not be saved'
      : `${offline.failed} songs could not be saved`;
  }
  // Short of the whole list with nothing running and nothing failed: songs
  // were taken off one at a time from the row menu.
  if (offline.have < offline.total) return `${offline.have} of ${offline.total} saved`;
  return 'Available offline';
}
