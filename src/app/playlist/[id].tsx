import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ColorTint } from '@/components/color-tint';
import { GlassSurface } from '@/components/glass-surface';
import { MiniPlayer, useListBottomPadding } from '@/components/mini-player';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { artworkUrl, FULL_ART_PX, THUMB_ART_PX } from '@/lib/artwork';
import { averageArtworkColor } from '@/lib/artwork-color';
import { formatDuration } from '@/lib/format-duration';
import { relativeTime } from '@/lib/relative-time';
import type { TrackSummary } from '@/lib/music';
import { playTrack } from '@/lib/player';
import {
  deletePlaylist,
  describeImageUrl,
  getPlaylist,
  getPlaylistTracks,
  removeTrackFromPlaylist,
  setPlaylistImage,
} from '@/lib/playlists';

/** The cover is the centrepiece here, so it takes most of the width. */
const COVER = 240;

export default function PlaylistPage() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id: string; name?: string; imageUrl?: string }>();
  const playlistId = params.id;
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
  const [imageError, setImageError] = useState<string | null>(null);
  const [createdAt, setCreatedAt] = useState<string | undefined>(undefined);
  const [tint, setTint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const listBottomPadding = useListBottomPadding(false);

  useEffect(() => {
    if (!playlistId) return;
    let cancelled = false;
    getPlaylist(playlistId)
      .then((playlist) => {
        if (cancelled || !playlist) return;
        setImageUrl(playlist.imageUrl);
        setCreatedAt(playlist.createdAt);
      })
      .catch(() => {});

    getPlaylistTracks(playlistId)
      .then((result) => {
        if (cancelled) return;
        setTracks(result);
        setError(null);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not load the playlist');
        }
      })
      .finally(() => {
        if (!cancelled) setRefreshing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [playlistId, reloadToken]);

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
        setError(err instanceof Error ? err.message : 'Playback failed')
      );
    },
    [tracks]
  );

  const onShuffle = useCallback(() => {
    if (!tracks?.length) return;
    const shuffled = [...tracks].sort(() => Math.random() - 0.5);
    const art = artworkUrl(shuffled[0].thumbnailUrl, FULL_ART_PX);
    if (art) Image.prefetch(art).catch(() => {});
    playTrack(shuffled[0], { queue: shuffled, index: 0 }).catch((err) =>
      setError(err instanceof Error ? err.message : 'Playback failed')
    );
  }, [tracks]);

  const onRemove = useCallback(
    async (videoId: string) => {
      // Removed here first so the row goes as it is tapped; a failure puts it
      // back by reloading rather than by guessing.
      setTracks((current) => (current ?? []).filter((track) => track.videoId !== videoId));
      try {
        await removeTrackFromPlaylist(playlistId, videoId);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not remove that song');
        refresh();
      }
    },
    [playlistId, refresh]
  );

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
      setImageError(err instanceof Error ? err.message : 'Could not save the cover');
    } finally {
      setSavingImage(false);
    }
  }, [playlistId, draftUrl]);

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
            setError(err instanceof Error ? err.message : 'Could not delete the playlist');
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
          <SymbolView
            name={{ ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }}
            size={20}
            tintColor={theme.background}
            fallback={<ThemedText style={{ color: theme.background }}>▶</ThemedText>}
          />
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
      </View>

      {error ? (
        <View style={[styles.errorBanner, { backgroundColor: theme.danger + '1A' }]}>
          <ThemedText type="small" style={{ color: theme.danger }}>
            {error}
          </ThemedText>
        </View>
      ) : null}
    </>
  );

  return (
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

        <FlatList
          data={tracks ?? []}
          keyExtractor={(item) => item.videoId}
          style={styles.list}
          contentContainerStyle={{ paddingBottom: listBottomPadding }}
          ListHeaderComponent={header}
          refreshing={refreshing}
          onRefresh={refresh}
          ItemSeparatorComponent={() => (
            <View style={[styles.separator, { backgroundColor: theme.backgroundSelected }]} />
          )}
          ListEmptyComponent={
            tracks ? (
              <ThemedText themeColor="textSecondary" style={styles.empty}>
                Nothing here yet. Add songs from the player.
              </ThemedText>
            ) : (
              <ActivityIndicator color={theme.text} style={styles.empty} />
            )
          }
          renderItem={({ item, index }) => (
            <Pressable
              onPress={() => onPlay(index)}
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
              <Image
                source={{ uri: artworkUrl(item.thumbnailUrl, THUMB_ART_PX) }}
                contentFit="cover"
                style={[styles.art, { backgroundColor: theme.backgroundElement }]}
              />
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
                onPress={() => onRemove(item.videoId)}
                hitSlop={10}
                accessibilityLabel={`Remove ${item.title}`}
                style={({ pressed }) => pressed && styles.pressed}>
                <SymbolView
                  name={{ ios: 'minus.circle', android: 'remove_circle', web: 'remove_circle' }}
                  size={20}
                  tintColor={theme.textSecondary}
                  fallback={<ThemedText themeColor="textSecondary">−</ThemedText>}
                />
              </Pressable>
            </Pressable>
          )}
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
          <ThemedView style={styles.dialog}>
            <ThemedText style={styles.dialogTitle}>Cover image</ThemedText>
            {/* A link, not an upload: there is no storage bucket behind this. */}
            <ThemedText type="small" themeColor="textSecondary">
              Paste a link to an image file. Leave it empty to remove the cover.
            </ThemedText>
            {imageError ? (
              <ThemedText type="small" style={{ color: theme.danger }}>
                {imageError}
              </ThemedText>
            ) : null}
            <TextInput
              value={draftUrl}
              onChangeText={setDraftUrl}
              onSubmitEditing={onSaveImage}
              placeholder="https://"
              placeholderTextColor={theme.textSecondary}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              returnKeyType="done"
              style={[
                styles.dialogInput,
                { backgroundColor: theme.backgroundElement, color: theme.text },
              ]}
            />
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
          </ThemedView>
        </KeyboardAvoidingView>
      </Modal>

      <MiniPlayer hasTabBar={false} />
    </ThemedView>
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
    lineHeight: 32,
    fontWeight: '800',
    textAlign: 'center',
    paddingTop: Spacing.three,
  },
  subtitle: {
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '600',
    textAlign: 'center',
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
    minWidth: 180,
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
    backgroundColor: '#00000080',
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
    lineHeight: 26,
    fontWeight: '700',
  },
  dialogInput: {
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    height: 44,
    fontSize: 16,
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
  list: {
    flex: 1,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 52 + Spacing.three,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingVertical: Spacing.two,
  },
  art: {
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
  empty: {
    textAlign: 'center',
    paddingTop: Spacing.six,
  },
  pressed: {
    opacity: 0.6,
  },
});
