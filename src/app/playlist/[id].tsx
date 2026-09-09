import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, View } from 'react-native';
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
import { deletePlaylist, getPlaylistTracks, removeTrackFromPlaylist } from '@/lib/playlists';

export default function PlaylistPage() {
  const theme = useTheme();
  const params = useLocalSearchParams<{ id: string; name?: string }>();
  const playlistId = params.id;
  // Null until the first load lands; see the same note on the library screen.
  const [tracks, setTracks] = useState<TrackSummary[] | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listBottomPadding = useListBottomPadding(false);

  useEffect(() => {
    if (!playlistId) return;
    let cancelled = false;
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
