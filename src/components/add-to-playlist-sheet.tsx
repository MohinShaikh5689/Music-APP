import { Image } from 'expo-image';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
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

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MaxContentWidth, MaxFontScale, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { friendlyError } from '@/lib/friendly-error';
import { useAuth } from '@/lib/auth';
import type { TrackSummary } from '@/lib/music';
import { addTrackToPlaylist, createPlaylist, listPlaylists, type Playlist } from '@/lib/playlists';

interface AddToPlaylistSheetProps {
  visible: boolean;
  onClose: () => void;
  track: TrackSummary | null;
}

/**
 * Picks a playlist for the song that is playing, or makes one on the spot.
 * Signed out it shows the sign in form instead - playlists live in the
 * account, so there is nowhere to put the song until there is one.
 */
export function AddToPlaylistSheet({ visible, onClose, track }: AddToPlaylistSheetProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  // Null while loading, so the empty state waits for the answer.
  const [playlists, setPlaylists] = useState<Playlist[] | null>(null);
  const [savingTo, setSavingTo] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ name: string; added: boolean } | null>(null);
  const userId = session?.user.id;

  useEffect(() => {
    if (!visible || !userId) return;
    let cancelled = false;
    listPlaylists()
      .then((result) => {
        if (!cancelled) setPlaylists(result);
      })
      .catch((err) => {
        if (!cancelled) setError(friendlyError(err, 'Could not load playlists'));
      });
    return () => {
      cancelled = true;
    };
  }, [visible, userId]);

  const add = useCallback(
    async (playlist: Playlist) => {
      if (!track) return;
      setSavingTo(playlist.id);
      setError(null);
      try {
        const added = await addTrackToPlaylist(playlist.id, track);
        setSaved({ name: playlist.name, added });
        // Counted here rather than listed again: the number moves as the song
        // lands, without a second round trip.
        if (added) {
          setPlaylists(
            (current) =>
              current?.map((item) =>
                item.id === playlist.id
                  ? { ...item, trackCount: (item.trackCount ?? 0) + 1 }
                  : item
              ) ?? null
          );
        }
      } catch (err) {
        setError(friendlyError(err, 'Could not add the song'));
      } finally {
        setSavingTo(null);
      }
    },
    [track]
  );

  const onCreate = useCallback(async () => {
    const trimmed = name.trim();
    if (!trimmed || !userId) return;
    setSavingTo('new');
    setError(null);
    try {
      const playlist = await createPlaylist(trimmed, userId);
      setPlaylists((current) => [playlist, ...(current ?? [])]);
      setName('');
      await add(playlist);
    } catch (err) {
      setError(friendlyError(err, 'Could not create the playlist'));
    } finally {
      setSavingTo(null);
    }
  }, [name, userId, add]);

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      {/* Lifted clear of the keyboard, which arrives exactly where this sits. */}
      <KeyboardAvoidingView
        style={styles.fill}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <Pressable style={styles.scrim} onPress={onClose} />
        <ThemedView style={[styles.sheet, { paddingBottom: insets.bottom + Spacing.three }]}>
          <View style={styles.grabber} />

          <View style={styles.header}>
            <ThemedText style={styles.title}>Add to playlist</ThemedText>
            <Pressable onPress={onClose} hitSlop={10}>
              <ThemedText type="smallBold" style={{ color: theme.accent }}>
                Done
              </ThemedText>
            </Pressable>
          </View>

          {track ? (
            <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
              {track.title} · {track.artist}
            </ThemedText>
          ) : null}

          <View style={[styles.newRow, { backgroundColor: theme.backgroundElement }]}>
            <TextInput
              maxFontSizeMultiplier={MaxFontScale}
              value={name}
              onChangeText={setName}
              onSubmitEditing={onCreate}
              placeholder="New playlist"
              placeholderTextColor={theme.textSecondary}
              returnKeyType="done"
              style={[styles.input, { color: theme.text }]}
            />
            <Pressable onPress={onCreate} disabled={!name.trim()} hitSlop={10}>
              <ThemedText
                type="smallBold"
                style={{ color: name.trim() ? theme.accent : theme.textSecondary }}>
                Create
              </ThemedText>
            </Pressable>
          </View>

          {error ? (
            <ThemedText type="small" style={{ color: theme.danger }}>
              {error}
            </ThemedText>
          ) : saved ? (
            <ThemedText type="small" themeColor="textSecondary">
              {saved.added ? `Added to ${saved.name}` : `Already in ${saved.name}`}
            </ThemedText>
          ) : null}

          {!playlists ? (
            <ActivityIndicator color={theme.text} style={styles.loader} />
          ) : (
            <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
              {playlists.length === 0 ? (
                <ThemedText themeColor="textSecondary" style={styles.empty}>
                  No playlists yet
                </ThemedText>
              ) : (
                playlists.map((playlist) => (
                  <Pressable
                    key={playlist.id}
                    onPress={() => add(playlist)}
                    style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
                    {playlist.imageUrl ? (
                      <Image
                        source={{ uri: playlist.imageUrl }}
                        contentFit="cover"
                        style={styles.cover}
                      />
                    ) : (
                      <View
                        style={[styles.cover, { backgroundColor: theme.backgroundElement }]}
                      />
                    )}
                    <ThemedText style={styles.rowTitle} numberOfLines={1}>
                      {playlist.name}
                    </ThemedText>
                    {savingTo === playlist.id ? (
                      <ActivityIndicator size="small" color={theme.textSecondary} />
                    ) : (
                      <ThemedText type="small" themeColor="textSecondary">
                        {playlist.trackCount === 1
                          ? '1 song'
                          : `${playlist.trackCount ?? 0} songs`}
                      </ThemedText>
                    )}
                  </Pressable>
                ))
              )}
            </ScrollView>
          )}
        </ThemedView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: {
    flex: 1,
    backgroundColor: '#00000080',
  },
  fill: {
    flex: 1,
  },
  sheet: {
    maxHeight: '72%',
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    borderTopLeftRadius: Spacing.four,
    borderTopRightRadius: Spacing.four,
    paddingHorizontal: Spacing.three,
    gap: Spacing.two,
  },
  grabber: {
    width: 36,
    height: 5,
    borderRadius: 3,
    backgroundColor: '#8888',
    alignSelf: 'center',
    marginTop: Spacing.two,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: Spacing.two,
  },
  title: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '700',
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
  loader: {
    paddingVertical: Spacing.five,
  },
  list: {
    flexGrow: 0,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.three,
    paddingVertical: Spacing.three,
  },
  cover: {
    width: 40,
    height: 40,
    borderRadius: Spacing.one + 2,
  },
  rowTitle: {
    flex: 1,
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '500',
  },
  empty: {
    textAlign: 'center',
    paddingVertical: Spacing.five,
  },
  pressed: {
    opacity: 0.6,
  },
});
