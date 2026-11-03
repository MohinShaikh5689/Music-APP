import { Image } from 'expo-image';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ErrorBanner } from '@/components/error-banner';
import { MiniPlayer, useListBottomPadding } from '@/components/mini-player';
import { PressableScale } from '@/components/pressable-scale';
import { SwipeToQueue } from '@/components/swipe-to-queue';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { TrackActionsSheet, type TrackAction } from '@/components/track-actions-sheet';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useDownloads } from '@/hooks/use-downloads';
import { useTheme } from '@/hooks/use-theme';
import { artworkUrl, THUMB_ART_PX } from '@/lib/artwork';
import { localArtworkUrl, removeTrackDownload, savedTracks } from '@/lib/downloads';
import { formatDuration } from '@/lib/format-duration';
import { friendlyError } from '@/lib/friendly-error';
import type { TrackSummary } from '@/lib/music';
import { addToQueue, playNext, playTrack } from '@/lib/player';
import { MATERIAL, ripple } from '@/lib/ripple';
import { shuffled } from '@/lib/shuffle';

/**
 * Every song on the phone, newest first - the one place to see and play all
 * of them together, whichever playlist they came down with. Opened from the
 * Downloaded tile in the Library.
 */
export default function DownloadsPage() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const downloads = useDownloads();
  const listBottomPadding = useListBottomPadding(false);
  const [error, setError] = useState<string | null>(null);
  const [actionsFor, setActionsFor] = useState<TrackSummary | null>(null);

  // Rebuilt when what is on disk changes, not on every progress tick.
  const tracks = useMemo(
    () => savedTracks(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [downloads.tracks]
  );
  const bytes = useMemo(
    () => Object.values(downloads.tracks).reduce((total, file) => total + file.bytes, 0),
    [downloads.tracks]
  );

  const playFrom = useCallback((list: TrackSummary[], index: number) => {
    if (!list.length) return;
    playTrack(list[index], { queue: list, index }).catch((err) =>
      setError(friendlyError(err, 'Could not play that'))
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
      key: 'remove',
      label: 'Remove download',
      icon: { ios: 'trash', android: 'delete', web: 'delete' },
      onPress: (track) => {
        setActionsFor(null);
        removeTrackDownload(track.videoId);
      },
    },
  ];

  return (
    <ThemedView style={styles.container}>
      <FlatList
        data={tracks}
        keyExtractor={(track) => track.videoId}
        style={styles.list}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingTop: insets.top + 56, paddingBottom: listBottomPadding }}
        ListHeaderComponent={
          <View style={styles.header}>
            <View style={styles.badge}>
              <SymbolView
                name={{ ios: 'arrow.down.circle.fill', android: 'download_done', web: 'download' }}
                size={34}
                tintColor="#FFFFFF"
              />
            </View>
            <ThemedText style={styles.title}>Downloaded</ThemedText>
            <ThemedText themeColor="textSecondary">
              {tracks.length === 1 ? '1 song' : `${tracks.length} songs`} · {size(bytes)} · plays
              offline
            </ThemedText>
            <ErrorBanner message={error} />
            {tracks.length ? (
              <View style={styles.buttons}>
                <PressableScale
                  onPress={() => playFrom(tracks, 0)}
                  style={[styles.button, { backgroundColor: theme.accent }]}>
                  <SymbolView
                    name={{ ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }}
                    size={16}
                    tintColor={theme.accentText}
                  />
                  <ThemedText type="smallBold" style={{ color: theme.accentText }}>
                    Play
                  </ThemedText>
                </PressableScale>
                <PressableScale
                  onPress={() => playFrom(shuffled(tracks), 0)}
                  style={[styles.button, { backgroundColor: theme.backgroundElement }]}>
                  <SymbolView
                    name={{ ios: 'shuffle', android: 'shuffle', web: 'shuffle' }}
                    size={16}
                    tintColor={theme.text}
                  />
                  <ThemedText type="smallBold">Shuffle</ThemedText>
                </PressableScale>
              </View>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          <ThemedText themeColor="textSecondary" style={styles.empty}>
            Nothing downloaded yet. Open a playlist and tap its download button, or download a
            song from its menu.
          </ThemedText>
        }
        renderItem={({ item, index }) => (
          <SwipeToQueue track={item}>
            <Pressable
              onPress={() => playFrom(tracks, index)}
              onLongPress={() => setActionsFor(item)}
              android_ripple={ripple(theme.text + '1F')}
              style={({ pressed }) => [styles.row, pressed && !MATERIAL && styles.pressed]}>
              <Image
                transition={180}
                source={{
                  uri: localArtworkUrl(item.videoId) ?? artworkUrl(item.thumbnailUrl, THUMB_ART_PX),
                }}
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
                onPress={() => setActionsFor(item)}
                hitSlop={10}
                accessibilityLabel={`More options for ${item.title}`}
                style={({ pressed }) => pressed && styles.pressed}>
                <SymbolView
                  name={{ ios: 'ellipsis', android: 'more_horiz', web: 'more_horiz' }}
                  size={18}
                  tintColor={theme.textSecondary}
                />
              </Pressable>
            </Pressable>
          </SwipeToQueue>
        )}
      />

      <Pressable
        onPress={() => router.back()}
        hitSlop={12}
        accessibilityLabel="Back"
        style={({ pressed }) => [
          styles.back,
          { top: insets.top + Spacing.one, backgroundColor: theme.backgroundElement },
          pressed && styles.pressed,
        ]}>
        <SymbolView
          name={{ ios: 'chevron.left', android: 'chevron_left', web: 'chevron_left' }}
          size={20}
          tintColor={theme.text}
        />
      </Pressable>

      <TrackActionsSheet track={actionsFor} actions={actions} onClose={() => setActionsFor(null)} />

      <MiniPlayer hasTabBar={false} />
    </ThemedView>
  );
}

function size(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return mb < 1024 ? `${mb.toFixed(0)} MB` : `${(mb / 1024).toFixed(1)} GB`;
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  list: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: MaxContentWidth,
    paddingHorizontal: Spacing.three,
  },
  header: {
    alignItems: 'center',
    gap: Spacing.one + 2,
    paddingBottom: Spacing.three,
  },
  badge: {
    width: 96,
    height: 96,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.two,
    backgroundColor: '#1F9E4A',
    experimental_backgroundImage: 'linear-gradient(135deg, #34C759, #0E7A3A)',
    elevation: 6,
    shadowColor: '#0E7A3A',
    shadowOpacity: 0.4,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
  },
  title: {
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '800',
    letterSpacing: -0.6,
  },
  buttons: {
    flexDirection: 'row',
    gap: Spacing.two + 4,
    paddingTop: Spacing.three,
    alignSelf: 'stretch',
  },
  button: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    height: 48,
    borderRadius: 14,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingVertical: Spacing.two,
  },
  art: {
    width: 48,
    height: 48,
    borderRadius: 8,
  },
  rowText: {
    flex: 1,
    gap: 1,
  },
  rowTitle: {
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '600',
  },
  empty: {
    textAlign: 'center',
    paddingTop: Spacing.five,
    paddingHorizontal: Spacing.four,
  },
  back: {
    position: 'absolute',
    left: Spacing.three,
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.6,
  },
});
