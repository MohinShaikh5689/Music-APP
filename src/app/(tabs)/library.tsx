import { Image } from 'expo-image';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AuthPanel } from '@/components/auth-panel';
import { MiniPlayer, useListBottomPadding } from '@/components/mini-player';
import { PlaylistImportSheet } from '@/components/playlist-import-sheet';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useAuth } from '@/lib/auth';
import { useTheme } from '@/hooks/use-theme';
import { createPlaylist, listPlaylists, type Playlist } from '@/lib/playlists';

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
  const [error, setError] = useState<string | null>(null);
  const listBottomPadding = useListBottomPadding();
  const userId = session?.user.id;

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
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load playlists');
      })
      .finally(() => {
        if (!cancelled) setRefreshing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [userId, reloadToken]);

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
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the playlist');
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

  if (!session) {
    return (
      <ThemedView style={styles.container}>
        <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
          <ThemedText style={styles.title}>Library</ThemedText>
          <AuthPanel />
        </SafeAreaView>
        <MiniPlayer />
      </ThemedView>
    );
  }

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <View style={styles.header}>
          <ThemedText style={styles.title}>Library</ThemedText>
          <Pressable
            onPress={() => signOut().catch(() => {})}
            hitSlop={10}
            style={({ pressed }) => pressed && styles.pressed}>
            <ThemedText type="smallBold" style={{ color: theme.accent }}>
              Sign out
            </ThemedText>
          </Pressable>
        </View>
        <ThemedText type="small" themeColor="textSecondary" style={styles.account}>
          {session.user.email}
        </ThemedText>

        <Pressable
          onPress={() => setImporting(true)}
          style={({ pressed }) => [
            styles.importRow,
            { backgroundColor: theme.backgroundElement },
            pressed && styles.pressed,
          ]}>
          <SymbolView
            name={{ ios: 'square.and.arrow.down', android: 'download', web: 'download' }}
            size={18}
            tintColor={theme.text}
            fallback={<ThemedText>↓</ThemedText>}
          />
          <ThemedText type="smallBold">Import a playlist</ThemedText>
        </Pressable>

        <View style={[styles.newRow, { backgroundColor: theme.backgroundElement }]}>
          <TextInput
            value={name}
            onChangeText={setName}
            onSubmitEditing={onCreate}
            placeholder="New playlist"
            placeholderTextColor={theme.textSecondary}
            returnKeyType="done"
            style={[styles.input, { color: theme.text }]}
          />
          <Pressable
            onPress={onCreate}
            disabled={!name.trim() || creating}
            hitSlop={10}
            accessibilityLabel="Create playlist"
            style={({ pressed }) => pressed && styles.pressed}>
            {creating ? (
              <ActivityIndicator size="small" color={theme.text} />
            ) : (
              <SymbolView
                name={{ ios: 'plus', android: 'add', web: 'add' }}
                size={20}
                tintColor={name.trim() ? theme.accent : theme.textSecondary}
                fallback={<ThemedText>+</ThemedText>}
              />
            )}
          </Pressable>
        </View>

        {error ? (
          <View style={[styles.errorBanner, { backgroundColor: theme.danger + '1A' }]}>
            <ThemedText type="small" style={{ color: theme.danger }}>
              {error}
            </ThemedText>
          </View>
        ) : null}

        <FlatList
          data={playlists ?? []}
          keyExtractor={(item) => item.id}
          style={styles.list}
          contentContainerStyle={{ paddingBottom: listBottomPadding }}
          refreshing={refreshing}
          onRefresh={refresh}
          keyboardShouldPersistTaps="handled"
          ItemSeparatorComponent={() => (
            <View style={[styles.separator, { backgroundColor: theme.backgroundSelected }]} />
          )}
          ListEmptyComponent={
            playlists ? (
              <ThemedText themeColor="textSecondary" style={styles.empty}>
                No playlists yet
              </ThemedText>
            ) : (
              <ActivityIndicator color={theme.text} style={styles.empty} />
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
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    fontSize: 32,
    lineHeight: 40,
    fontWeight: '700',
    paddingTop: Spacing.two,
  },
  account: {
    marginTop: -Spacing.two,
  },
  importRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderRadius: Spacing.two + 2,
    paddingHorizontal: Spacing.three,
    height: 44,
  },
  newRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderRadius: Spacing.two + 2,
    paddingHorizontal: Spacing.three,
    height: 44,
  },
  input: {
    flex: 1,
    fontSize: 17,
    height: '100%',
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
