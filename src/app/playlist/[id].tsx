import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { MiniPlayer, useListBottomPadding } from '@/components/mini-player';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { artworkUrl, FULL_ART_PX, THUMB_ART_PX } from '@/lib/artwork';
import { formatDuration } from '@/lib/format-duration';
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

export default function PlaylistPage() {
  const theme = useTheme();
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
  const [error, setError] = useState<string | null>(null);
  const listBottomPadding = useListBottomPadding(false);

  useEffect(() => {
    if (!playlistId) return;
    let cancelled = false;
    getPlaylist(playlistId)
      .then((playlist) => {
        if (!cancelled && playlist) setImageUrl(playlist.imageUrl);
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

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <View style={styles.header}>
          <Pressable
            onPress={() => router.back()}
            hitSlop={12}
            accessibilityLabel="Back"
            style={({ pressed }) => [styles.back, pressed && styles.pressed]}>
            <SymbolView
              name={{ ios: 'chevron.left', android: 'chevron_left', web: 'chevron_left' }}
              size={18}
              tintColor={theme.accent}
              fallback={<ThemedText style={{ color: theme.accent }}>‹</ThemedText>}
            />
            <ThemedText type="smallBold" style={{ color: theme.accent }}>
              Library
            </ThemedText>
          </Pressable>

          <Pressable
            onPress={onDelete}
            hitSlop={10}
            style={({ pressed }) => pressed && styles.pressed}>
            <ThemedText type="smallBold" style={{ color: theme.danger }}>
              Delete
            </ThemedText>
          </Pressable>
        </View>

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
                size={28}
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

        <View style={styles.actions}>
          <Pressable
            onPress={() => onPlay(0)}
            disabled={!tracks?.length}
            style={({ pressed }) => [
              styles.playButton,
              { backgroundColor: theme.accent, opacity: tracks?.length ? 1 : 0.4 },
              pressed && styles.pressed,
            ]}>
            <SymbolView
              name={{ ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }}
              size={18}
              tintColor={theme.accentText}
              fallback={<ThemedText style={{ color: theme.accentText }}>▶</ThemedText>}
            />
            <ThemedText type="smallBold" style={{ color: theme.accentText }}>
              Play
            </ThemedText>
          </Pressable>
          <ThemedText type="small" themeColor="textSecondary">
            {tracks?.length === 1 ? '1 song' : `${tracks?.length ?? 0} songs`}
          </ThemedText>
        </View>

        {error ? (
          <View style={[styles.errorBanner, { backgroundColor: theme.danger + '1A' }]}>
            <ThemedText type="small" style={{ color: theme.danger }}>
              {error}
            </ThemedText>
          </View>
        ) : null}

        <FlatList
          data={tracks ?? []}
          keyExtractor={(item) => item.videoId}
          style={styles.list}
          contentContainerStyle={{ paddingBottom: listBottomPadding }}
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
      </SafeAreaView>

      <Modal
        visible={editingImage}
        animationType="fade"
        transparent
        onRequestClose={() => setEditingImage(false)}>
        <Pressable style={styles.scrim} onPress={() => setEditingImage(false)} />
        <View style={styles.dialogWrap} pointerEvents="box-none">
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
        </View>
      </Modal>

      <MiniPlayer hasTabBar={false} />
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
    paddingHorizontal: Spacing.three,
    gap: Spacing.two,
    alignSelf: 'center',
    width: '100%',
    maxWidth: MaxContentWidth,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: Spacing.two,
  },
  back: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  cover: {
    alignSelf: 'flex-start',
  },
  coverArt: {
    width: 140,
    height: 140,
    borderRadius: Spacing.two,
  },
  coverEmpty: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.one,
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
  title: {
    fontSize: 32,
    lineHeight: 40,
    fontWeight: '700',
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
  },
  playButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
    borderRadius: 999,
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.two,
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
