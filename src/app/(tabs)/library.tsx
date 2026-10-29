import { Image } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useState } from 'react';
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

import { GlassSurface, supportsLiquidGlass } from '@/components/glass-surface';
import { MiniPlayer, useListBottomPadding } from '@/components/mini-player';
import { PlaylistImportSheet } from '@/components/playlist-import-sheet';
import { ProgressRing } from '@/components/progress-ring';
import { ProfileButton } from '@/components/profile-button';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useAuth } from '@/lib/auth';
import { useDownloads } from '@/hooks/use-downloads';
import { playlistDownloadState } from '@/lib/downloads';
import { useTheme } from '@/hooks/use-theme';
import { friendlyError } from '@/lib/friendly-error';
import { createPlaylist, listPlaylists, type Playlist } from '@/lib/playlists';
import { ErrorBanner } from '@/components/error-banner';
import { SkeletonTrackRows } from '@/components/skeleton';

export default function LibraryScreen() {
  const theme = useTheme();
  const { session, ready, signOut } = useAuth();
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
  const [menuOpen, setMenuOpen] = useState(false);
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

  // No "Library" heading here: signed out there is no library yet, and the
  // form's own headline is the page. Centred and scrollable so it sits properly
  // on a tall screen and still reaches its button on a short one.
  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <FlatList
          data={playlists ?? []}
          keyExtractor={(item) => item.id}
          style={styles.list}
          contentContainerStyle={{ paddingBottom: listBottomPadding }}
          refreshing={refreshing}
          onRefresh={refresh}
          keyboardShouldPersistTaps="handled"
          // In the list rather than above it: iOS only shrinks the tab bar on
          // scroll when a scroll view is the first thing on the page.
          ListHeaderComponent={
            <>
            <View style={styles.header}>
              <ThemedText style={styles.title}>Library</ThemedText>

              <View style={styles.headerButtons}>
                <GlassSurface style={styles.circle}>
                  <Pressable
                    onPress={() => {
                      setName('');
                      setNaming(true);
                    }}
                    hitSlop={10}
                    accessibilityLabel="New playlist"
                    style={({ pressed }) => [styles.circleFill, pressed && styles.pressed]}>
                    <SymbolView
                      name={{ ios: 'plus', android: 'add', web: 'add' }}
                      size={20}
                      tintColor={theme.text}
                      fallback={<ThemedText>+</ThemedText>}
                    />
                  </Pressable>
                </GlassSurface>

                {/* Everything that is not making a playlist lives behind this:
                    importing one, and signing out. */}
                <GlassSurface style={styles.circle}>
                  <Pressable
                    onPress={() => setMenuOpen(true)}
                    hitSlop={10}
                    accessibilityLabel="More"
                    style={({ pressed }) => [styles.circleFill, pressed && styles.pressed]}>
                    <SymbolView
                      name={{ ios: 'ellipsis', android: 'more_horiz', web: 'more_horiz' }}
                      size={20}
                      tintColor={theme.text}
                      fallback={<ThemedText>···</ThemedText>}
                    />
                  </Pressable>
                </GlassSurface>
                <ProfileButton />
              </View>
            </View>

            <ErrorBanner message={error} onRetry={refresh} />
            </>
          }
          ItemSeparatorComponent={() => (
            <View style={[styles.separator, { backgroundColor: theme.backgroundSelected }]} />
          )}
          ListEmptyComponent={
            playlists ? (
              <ThemedText themeColor="textSecondary" style={styles.empty}>
                No playlists yet
              </ThemedText>
            ) : (
              <SkeletonTrackRows count={6} />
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
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
              {item.imageUrl ? (
                <Image source={{ uri: item.imageUrl }} contentFit="cover" style={styles.cover} />
              ) : (
                <View style={[styles.cover, { backgroundColor: theme.backgroundElement }]} />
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
                size={14}
                tintColor={theme.textSecondary}
                fallback={<ThemedText themeColor="textSecondary">›</ThemedText>}
              />
            </Pressable>
          )}
        />
      </SafeAreaView>

      <Modal
        visible={menuOpen}
        animationType="fade"
        transparent
        onRequestClose={() => setMenuOpen(false)}>
        <Pressable
          style={[styles.scrim, supportsLiquidGlass && styles.scrimUnderGlass]}
          onPress={() => setMenuOpen(false)}
        />
        <View style={styles.menuWrap} pointerEvents="box-none">
          <GlassSurface style={styles.menu}>
            <Pressable
              onPress={() => {
                setMenuOpen(false);
                setImporting(true);
              }}
              style={({ pressed }) => [styles.menuRow, pressed && styles.pressed]}>
              <SymbolView
                name={{ ios: 'square.and.arrow.down', android: 'download', web: 'download' }}
                size={20}
                tintColor={theme.text}
                fallback={<ThemedText>↓</ThemedText>}
              />
              <ThemedText style={styles.menuLabel}>Import a playlist</ThemedText>
            </Pressable>

            <View style={[styles.menuRule, { backgroundColor: theme.backgroundSelected }]} />

            <Pressable
              onPress={() => {
                setMenuOpen(false);
                signOut().catch(() => {});
              }}
              style={({ pressed }) => [styles.menuRow, pressed && styles.pressed]}>
              <SymbolView
                name={{
                  ios: 'rectangle.portrait.and.arrow.right',
                  android: 'logout',
                  web: 'logout',
                }}
                size={20}
                tintColor={theme.danger}
                fallback={<ThemedText style={{ color: theme.danger }}>→</ThemedText>}
              />
              <ThemedText style={[styles.menuLabel, { color: theme.danger }]}>Sign out</ThemedText>
            </Pressable>
          </GlassSurface>
        </View>
      </Modal>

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
          <ThemedView style={styles.dialog}>
            <ThemedText style={styles.dialogTitle}>New playlist</ThemedText>
            <TextInput
              value={name}
              onChangeText={setName}
              onSubmitEditing={onCreate}
              autoFocus
              placeholder="Name"
              placeholderTextColor={theme.textSecondary}
              returnKeyType="done"
              style={[
                styles.dialogInput,
                { backgroundColor: theme.backgroundElement, color: theme.text },
              ]}
            />
            <View style={styles.dialogButtons}>
              <Pressable onPress={() => setNaming(false)} hitSlop={10}>
                <ThemedText type="smallBold" themeColor="textSecondary">
                  Cancel
                </ThemedText>
              </Pressable>
              <Pressable onPress={onCreate} disabled={!name.trim() || creating} hitSlop={10}>
                {creating ? (
                  <ActivityIndicator size="small" color={theme.accent} />
                ) : (
                  <ThemedText
                    type="smallBold"
                    style={{ color: name.trim() ? theme.accent : theme.textSecondary }}>
                    Create
                  </ThemedText>
                )}
              </Pressable>
            </View>
          </ThemedView>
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
    gap: Spacing.two,
    alignSelf: 'center',
    width: '100%',
    maxWidth: MaxContentWidth,
  },
  headerButtons: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  circle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    overflow: 'hidden',
  },
  circleFill: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#00000080',
  },
  // Barely there under real glass, which takes its look from whatever it is
  // over: a full-strength scrim leaves nothing to refract and the menu comes
  // out flat. Without glass the menu is a solid panel and the scrim is the
  // only thing separating it from the page, so it keeps its weight.
  scrimUnderGlass: {
    backgroundColor: '#00000026',
  },
  menuWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.four,
  },
  menu: {
    width: '100%',
    maxWidth: 360,
    borderRadius: Spacing.three,
    overflow: 'hidden',
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.three,
  },
  menuRule: {
    height: StyleSheet.hairlineWidth,
  },
  menuLabel: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '500',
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
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    fontSize: 32,
    letterSpacing: -0.8,
    lineHeight: 40,
    fontWeight: '700',
    paddingTop: Spacing.two,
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
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingVertical: Spacing.three,
  },
  cover: {
    width: 48,
    height: 48,
    borderRadius: Spacing.one + 2,
  },
  rowText: {
    flex: 1,
    gap: 1,
  },
  rowTitle: {
    fontSize: 17,
    lineHeight: 22,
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
