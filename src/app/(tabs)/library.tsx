import { Image } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { GlassSurface } from '@/components/glass-surface';
import { MiniPlayer, useListBottomPadding } from '@/components/mini-player';
import { PlaylistImportSheet } from '@/components/playlist-import-sheet';
import { ProgressRing } from '@/components/progress-ring';
import { PressableScale } from '@/components/pressable-scale';
import { ProfileButton } from '@/components/profile-button';
import { FilledIcon } from '@/components/filled-icon';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MaxContentWidth, MaxFontScale, Spacing } from '@/constants/theme';
import { useAuth } from '@/lib/auth';
import { useDownloads } from '@/hooks/use-downloads';
import { playlistDownloadState } from '@/lib/downloads';
import { useTheme } from '@/hooks/use-theme';
import { friendlyError } from '@/lib/friendly-error';
import { selectionFeedback } from '@/lib/haptics';
import { getLikedPlaylistId, getLikedSnapshot, LIKED_PLAYLIST_NAME, subscribeToLikes } from '@/lib/likes';
import { MATERIAL, ripple } from '@/lib/ripple';
import {
  createPlaylist,
  listPlaylists,
  subscribeToPlaylistChanges,
  type Playlist,
} from '@/lib/playlists';
import { ErrorBanner } from '@/components/error-banner';
import { SkeletonTrackRows } from '@/components/skeleton';

export default function LibraryScreen() {
  const theme = useTheme();
  const { session, ready } = useAuth();
  // Null while the first load is in flight, so "no playlists yet" never
  // shows before the answer is in. Bumping `reloadToken` re-runs the effect,
  // which keeps the fetch out of a callback that would have to set state
  // synchronously to start it.
  const [playlists, setPlaylists] = useState<Playlist[] | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [naming, setNaming] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<'recent' | 'name'>('recent');
  const liked = useSyncExternalStore(subscribeToLikes, getLikedSnapshot, getLikedSnapshot);
  const [error, setError] = useState<string | null>(null);
  const listBottomPadding = useListBottomPadding();
  const userId = session?.user.id;
  const downloads = useDownloads();

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    listPlaylists()
      .then((result) => {
        if (cancelled) return;
        setPlaylists(result);
        setError(null);
      })
      .catch((err) => {
        if (!cancelled) setError(friendlyError(err, 'Could not load playlists'));
      })
      .finally(() => {
        if (!cancelled) setRefreshing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [userId, reloadToken]);

  // Coming back to the tab reads the list again, quietly: a playlist saved
  // from an album or a chart page elsewhere should be here when you return.
  useFocusEffect(
    useCallback(() => {
      setReloadToken((token) => token + 1);
    }, [])
  );

  // A song added from the player, over this tab, never takes the focus away,
  // so coming back does not refresh it.
  useEffect(() => subscribeToPlaylistChanges(() => setReloadToken((token) => token + 1)), []);

  const refresh = useCallback(() => {
    setRefreshing(true);
    setReloadToken((token) => token + 1);
  }, []);

  const onCreate = useCallback(async () => {
    const trimmed = name.trim();
    if (!trimmed || !userId) return;
    setCreating(true);
    try {
      const playlist = await createPlaylist(trimmed, userId);
      setPlaylists((current) => [playlist, ...(current ?? [])]);
      setName('');
      setNaming(false);
      setError(null);
    } catch (err) {
      setError(friendlyError(err, 'Could not create the playlist'));
    } finally {
      setCreating(false);
    }
  }, [name, userId]);

  if (!ready) {
    return (
      <ThemedView style={[styles.container, styles.centred]}>
        <ActivityIndicator color={theme.text} />
      </ThemedView>
    );
  }

  const likedCount = liked.size;
  const likedId = getLikedPlaylistId();
  const savedCount = Object.keys(downloads.tracks).length;
  const savedBytes = Object.values(downloads.tracks).reduce((total, file) => total + file.bytes, 0);

  // Liked Songs has its own tile above, so the list is everything else.
  const others = (playlists ?? []).filter((playlist) => playlist.id !== likedId);
  const filtered =
    filter === 'downloaded'
      ? others.filter((playlist) => downloads.playlists[playlist.id])
      : others;
  const shown =
    sort === 'name'
      ? [...filtered].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
      : filtered;

  const openNew = () => {
    setName('');
    setNaming(true);
  };

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <FlatList
          data={shown}
          keyExtractor={(item) => item.id}
          style={styles.list}
          contentContainerStyle={{ paddingBottom: listBottomPadding }}
          refreshing={refreshing}
          onRefresh={refresh}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          // In the list rather than above it: iOS only shrinks the tab bar on
          // scroll when a scroll view is the first thing on the page.
          ListHeaderComponent={
            <View style={styles.headerBlock}>
              <View style={styles.header}>
                <ThemedText style={styles.title}>Library</ThemedText>
                <View style={styles.headerButtons}>
                  <HeaderButton
                    label="Import a playlist"
                    icon={{ ios: 'square.and.arrow.down', android: 'download', web: 'download' }}
                    onPress={() => setImporting(true)}
                  />
                  <HeaderButton
                    label="New playlist"
                    icon={{ ios: 'plus', android: 'add', web: 'add' }}
                    onPress={openNew}
                  />
                  <ProfileButton />
                </View>
              </View>

              <ErrorBanner message={error} onRetry={refresh} />

              {/* The two collections people reach for most, as tiles. */}
              <View style={styles.tiles}>
                <QuickTile
                  title="Liked Songs"
                  detail={likedCount === 1 ? '1 song' : `${likedCount} songs`}
                  icon="heart"
                  gradient="linear-gradient(135deg, #FF4A63, #B3122B)"
                  base="#D41E3A"
                  disabled={!likedId}
                  onPress={() =>
                    likedId &&
                    router.push({
                      pathname: '/playlist/[id]',
                      params: { id: likedId, name: LIKED_PLAYLIST_NAME, imageUrl: '' },
                    })
                  }
                />
                <QuickTile
                  title="Downloaded"
                  detail={
                    savedCount
                      ? `${savedCount === 1 ? '1 song' : `${savedCount} songs`} · ${size(savedBytes)}`
                      : 'Nothing yet'
                  }
                  icon={{ ios: 'arrow.down.circle.fill', android: 'download_done', web: 'download' }}
                  gradient="linear-gradient(135deg, #34C759, #0E7A3A)"
                  base="#1F9E4A"
                  onPress={() => router.push('/downloads')}
                />
              </View>

              <View style={styles.toolbar}>
                <View style={styles.chips}>
                  {FILTERS.map((option) => {
                    const selected = option.key === filter;
                    return (
                      <Pressable
                        key={option.key}
                        onPress={() => {
                          selectionFeedback();
                          setFilter(option.key);
                        }}
                        android_ripple={ripple(theme.text + '1F')}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: selected ? theme.text : theme.backgroundElement,
                          },
                        ]}>
                        <ThemedText
                          type="smallBold"
                          style={{ color: selected ? theme.background : theme.text }}>
                          {option.label}
                        </ThemedText>
                      </Pressable>
                    );
                  })}
                </View>
                <Pressable
                  onPress={() => {
                    selectionFeedback();
                    setSort((current) => (current === 'recent' ? 'name' : 'recent'));
                  }}
                  hitSlop={8}
                  android_ripple={ripple(theme.text + '1F', true)}
                  accessibilityLabel={sort === 'recent' ? 'Sorted by recent' : 'Sorted by name'}
                  style={styles.sort}>
                  <SymbolView
                    name={{ ios: 'arrow.up.arrow.down', android: 'swap_vert', web: 'swap_vert' }}
                    size={14}
                    tintColor={theme.accent}
                  />
                  <ThemedText type="smallBold" style={{ color: theme.accent }}>
                    {sort === 'recent' ? 'Recent' : 'A–Z'}
                  </ThemedText>
                </Pressable>
              </View>
            </View>
          }
          ListEmptyComponent={
            playlists === null ? (
              <SkeletonTrackRows count={6} />
            ) : filter === 'downloaded' ? (
              <ThemedText themeColor="textSecondary" style={styles.emptyNote}>
                No playlist is downloaded yet. Open one and tap the download button to keep it
                for offline.
              </ThemedText>
            ) : (
              <View style={styles.emptyState}>
                <View style={[styles.emptyIcon, { backgroundColor: theme.backgroundElement }]}>
                  <SymbolView
                    name={{ ios: 'music.note.list', android: 'queue_music', web: 'queue_music' }}
                    size={30}
                    tintColor={theme.accent}
                  />
                </View>
                <ThemedText style={styles.emptyTitle}>Make it yours</ThemedText>
                <ThemedText themeColor="textSecondary" style={styles.emptyBody}>
                  Start a playlist, or bring one over from Spotify or YouTube.
                </ThemedText>
                <View style={styles.emptyButtons}>
                  <PressableScale
                    onPress={openNew}
                    style={[styles.emptyPrimary, { backgroundColor: theme.accent }]}>
                    <ThemedText type="smallBold" style={{ color: theme.accentText }}>
                      New playlist
                    </ThemedText>
                  </PressableScale>
                  <PressableScale
                    onPress={() => setImporting(true)}
                    style={[styles.emptySecondary, { backgroundColor: theme.backgroundElement }]}>
                    <ThemedText type="smallBold">Import</ThemedText>
                  </PressableScale>
                </View>
              </View>
            )
          }
          renderItem={({ item }) => (
            <Pressable
              onPress={() =>
                router.push({
                  pathname: '/playlist/[id]',
                  params: { id: item.id, name: item.name, imageUrl: item.imageUrl ?? '' },
                })
              }
              android_ripple={ripple(theme.text + '1F')}
              style={({ pressed }) => [styles.row, pressed && !MATERIAL && styles.pressed]}>
              {item.imageUrl ? (
                <Image
                  transition={180}
                  source={{ uri: item.imageUrl }}
                  contentFit="cover"
                  style={[styles.cover, { backgroundColor: theme.backgroundElement }]}
                />
              ) : (
                <View style={[styles.cover, styles.coverEmpty, { backgroundColor: theme.backgroundElement }]}>
                  <SymbolView
                    name={{ ios: 'music.note', android: 'music_note', web: 'music_note' }}
                    size={22}
                    tintColor={theme.textSecondary}
                  />
                </View>
              )}
              <View style={styles.rowText}>
                <ThemedText numberOfLines={1} style={styles.rowTitle}>
                  {item.name}
                </ThemedText>
                <ThemedText type="small" themeColor="textSecondary">
                  {item.trackCount === 1 ? '1 song' : `${item.trackCount ?? 0} songs`}
                </ThemedText>
              </View>
              {/* Says which playlists will play with no signal, without
                  having to open each one to find out - and while one is being
                  fetched, how far along it is, so leaving this page does not
                  mean losing sight of it. */}
              <PlaylistOfflineMark playlistId={item.id} downloads={downloads} />
              <SymbolView
                name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
                size={13}
                weight="semibold"
                tintColor={theme.textSecondary}
                fallback={<ThemedText themeColor="textSecondary">›</ThemedText>}
              />
            </Pressable>
          )}
        />
      </SafeAreaView>

      <Modal
        visible={naming}
        animationType="fade"
        transparent
        onRequestClose={() => setNaming(false)}>
        <Pressable style={styles.scrim} onPress={() => setNaming(false)} />
        <KeyboardAvoidingView
          style={styles.dialogWrap}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          pointerEvents="box-none">
          <GlassSurface style={styles.dialog}>
            <View style={[styles.dialogIcon, { backgroundColor: theme.accent }]}>
              <SymbolView
                name={{ ios: 'music.note.list', android: 'queue_music', web: 'queue_music' }}
                size={24}
                tintColor={theme.accentText}
              />
            </View>
            <ThemedText style={styles.dialogTitle}>New playlist</ThemedText>
            <GlassSurface style={styles.dialogField}>
              <SymbolView
                name={{ ios: 'pencil', android: 'edit', web: 'edit' }}
                size={16}
                tintColor={theme.textSecondary}
              />
              <TextInput
                maxFontSizeMultiplier={MaxFontScale}
                value={name}
                onChangeText={setName}
                onSubmitEditing={onCreate}
                autoFocus
                placeholder="Give it a name"
                placeholderTextColor={theme.textSecondary}
                returnKeyType="done"
                selectionColor={theme.accent}
                style={[styles.dialogInput, { color: theme.text }]}
              />
            </GlassSurface>
            <View style={styles.dialogButtons}>
              <PressableScale
                onPress={() => setNaming(false)}
                style={[styles.dialogButton, { backgroundColor: theme.backgroundSelected }]}>
                <ThemedText type="smallBold">Cancel</ThemedText>
              </PressableScale>
              <PressableScale
                onPress={onCreate}
                disabled={!name.trim() || creating}
                style={[
                  styles.dialogButton,
                  { backgroundColor: theme.accent, opacity: name.trim() ? 1 : 0.5 },
                ]}>
                {creating ? (
                  <ActivityIndicator size="small" color={theme.accentText} />
                ) : (
                  <ThemedText type="smallBold" style={{ color: theme.accentText }}>
                    Create
                  </ThemedText>
                )}
              </PressableScale>
            </View>
          </GlassSurface>
        </KeyboardAvoidingView>
      </Modal>

      <PlaylistImportSheet
        visible={importing}
        onClose={() => setImporting(false)}
        userId={userId}
        onImported={(playlist) => setPlaylists((current) => [playlist, ...(current ?? [])])}
      />

      <MiniPlayer />
    </ThemedView>
  );
}

const FILTERS = [
  { key: 'all', label: 'Playlists' },
  { key: 'downloaded', label: 'Downloaded' },
] as const;
type Filter = (typeof FILTERS)[number]['key'];

function size(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return mb < 1024 ? `${mb.toFixed(0)} MB` : `${(mb / 1024).toFixed(1)} GB`;
}

/** A round glass button in the header. */
function HeaderButton({
  icon,
  label,
  onPress,
}: {
  icon: SymbolViewProps['name'];
  label: string;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <GlassSurface style={styles.circle}>
      <Pressable
        onPress={onPress}
        hitSlop={8}
        accessibilityLabel={label}
        android_ripple={ripple(theme.text + '1F')}
        style={({ pressed }) => [styles.circleFill, pressed && !MATERIAL && styles.pressed]}>
        <SymbolView name={icon} size={18} weight="semibold" tintColor={theme.text} />
      </Pressable>
    </GlassSurface>
  );
}

/** A collection as a coloured tile: its glyph, its name, and how much is in it. */
function QuickTile({
  title,
  detail,
  icon,
  gradient,
  base,
  onPress,
  disabled = false,
}: {
  title: string;
  detail: string;
  icon: SymbolViewProps['name'] | 'heart';
  gradient: string;
  base: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled}
      scale={0.97}
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${detail}`}
      style={[
        styles.tile,
        { backgroundColor: base, experimental_backgroundImage: gradient, opacity: disabled ? 0.6 : 1 },
      ]}>
      <View style={styles.tileIcon}>
        {icon === 'heart' ? (
          <FilledIcon name="heart" size={20} color="#FFFFFF" />
        ) : (
          <SymbolView name={icon} size={20} tintColor="#FFFFFF" />
        )}
      </View>
      <View>
        <ThemedText style={styles.tileTitle}>{title}</ThemedText>
        <ThemedText type="small" style={styles.tileDetail} numberOfLines={1}>
          {detail}
        </ThemedText>
      </View>
    </PressableScale>
  );
}

/** Either a ring that fills, or the mark of a playlist already on the phone. */
function PlaylistOfflineMark({
  playlistId,
  downloads,
}: {
  playlistId: string;
  downloads: ReturnType<typeof useDownloads>;
}) {
  const theme = useTheme();
  // No song list to hand on this page; the ids the playlist asked for are the
  // ones stored beside the files, which is what makes this readable offline.
  const offline = playlistDownloadState(downloads, playlistId, []);
  if (!offline.wanted) return null;
  if (offline.working) {
    return (
      <ProgressRing
        fraction={offline.fraction}
        size={18}
        thickness={2}
        colour={theme.accent}
        trackColour={theme.accent + '33'}
      />
    );
  }
  return (
    <SymbolView
      name={{ ios: 'arrow.down.circle.fill', android: 'download_done', web: 'download_done' }}
      size={16}
      tintColor={offline.failed ? theme.danger : theme.accent}
      fallback={<ThemedText style={{ color: theme.accent }}>↓</ThemedText>}
    />
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  centred: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  safeArea: {
    flex: 1,
    paddingHorizontal: Spacing.three,
    alignSelf: 'center',
    width: '100%',
    maxWidth: MaxContentWidth,
  },
  list: {
    flex: 1,
  },
  headerBlock: {
    gap: Spacing.three,
    paddingBottom: Spacing.two,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: Spacing.two,
  },
  title: {
    fontSize: 32,
    letterSpacing: -0.8,
    lineHeight: 40,
    fontWeight: '700',
  },
  headerButtons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  circle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    overflow: 'hidden',
  },
  circleFill: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tiles: {
    flexDirection: 'row',
    gap: Spacing.two + 4,
  },
  tile: {
    flex: 1,
    height: 112,
    borderRadius: 18,
    padding: Spacing.three - 2,
    justifyContent: 'space-between',
    overflow: 'hidden',
    elevation: 3,
  },
  tileIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FFFFFF33',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileTitle: {
    color: '#FFFFFF',
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  tileDetail: {
    color: '#FFFFFFD9',
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: Spacing.one,
  },
  chips: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  chip: {
    borderRadius: 999,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one + 3,
    overflow: 'hidden',
  },
  sort: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
    padding: Spacing.one,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingVertical: Spacing.two,
  },
  cover: {
    width: 60,
    height: 60,
    borderRadius: 10,
  },
  coverEmpty: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  rowTitle: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '600',
  },
  emptyNote: {
    textAlign: 'center',
    paddingTop: Spacing.five,
    paddingHorizontal: Spacing.four,
  },
  emptyState: {
    alignItems: 'center',
    paddingTop: Spacing.five,
    gap: Spacing.two,
  },
  emptyIcon: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.two,
  },
  emptyTitle: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  emptyBody: {
    textAlign: 'center',
    maxWidth: 280,
  },
  emptyButtons: {
    flexDirection: 'row',
    gap: Spacing.two,
    paddingTop: Spacing.three,
  },
  emptyPrimary: {
    borderRadius: 999,
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.two + 4,
    overflow: 'hidden',
  },
  emptySecondary: {
    borderRadius: 999,
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.two + 4,
    overflow: 'hidden',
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
    maxWidth: 380,
    borderRadius: 26,
    padding: Spacing.four,
    gap: Spacing.three,
    alignItems: 'center',
    overflow: 'hidden',
    elevation: 12,
  },
  dialogIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dialogTitle: {
    fontSize: 20,
    letterSpacing: -0.3,
    lineHeight: 26,
    fontWeight: '700',
  },
  dialogField: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two + 2,
    borderRadius: 24,
    paddingHorizontal: Spacing.three,
    height: 48,
    overflow: 'hidden',
  },
  dialogInput: {
    flex: 1,
    height: '100%',
    fontSize: 17,
  },
  dialogButtons: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    gap: Spacing.two,
  },
  dialogButton: {
    flex: 1,
    height: 46,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  pressed: {
    opacity: 0.6,
  },
});
