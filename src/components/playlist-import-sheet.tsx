import { useCallback, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { getYouTubePlaylist, searchTracks, type TrackSummary } from '@/lib/music';
import {
  addTrackToPlaylist,
  createPlaylist,
  setPlaylistImage,
  type Playlist,
} from '@/lib/playlists';
import { fetchSpotifyPlaylist, parsePlaylistId, type SpotifyTrack } from '@/lib/spotify';

/** YouTube's own links, in the shapes people actually paste. */
function parseYouTubePlaylistId(input: string): string | null {
  const trimmed = input.trim();
  if (!/youtube\.com|youtu\.be/i.test(trimmed)) return null;
  return trimmed.match(/[?&]list=([A-Za-z0-9_-]+)/)?.[1] ?? null;
}

interface PlaylistImportSheetProps {
  visible: boolean;
  onClose: () => void;
  userId?: string;
  onImported: (playlist: Playlist) => void;
}

interface Progress {
  name: string;
  done: number;
  total: number;
  missed: number;
}

/**
 * Rebuilds someone else's playlist here.
 *
 * A YouTube link is a straight copy: those are already this app's songs, ids
 * and all. A Spotify one cannot be - there is no id shared between the two -
 * so each track is searched for by name and the closest result is taken. Some
 * will miss, and the count of those is reported rather than hidden.
 */
export function PlaylistImportSheet({
  visible,
  onClose,
  userId,
  onImported,
}: PlaylistImportSheetProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [link, setLink] = useState('');
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Progress | null>(null);

  const run = useCallback(async () => {
    if (!userId) return;
    const youtubeId = parseYouTubePlaylistId(link);
    const spotifyId = youtubeId ? null : parsePlaylistId(link);
    if (!youtubeId && !spotifyId) {
      setError('That does not look like a Spotify or YouTube playlist link');
      return;
    }

    setError(null);
    setDone(null);
    try {
      // Written out so the loop below can tell the two apart by their shape:
      // a YouTube track carries an id, a Spotify one carries only names.
      const source: { name: string; imageUrl?: string; tracks: (TrackSummary | SpotifyTrack)[] } =
        youtubeId ? await getYouTubePlaylist(youtubeId) : await fetchSpotifyPlaylist(spotifyId!);
      if (!source.tracks.length) throw new Error('That playlist looks empty');

      const playlist = await createPlaylist(source.name, userId);
      if (source.imageUrl) {
        // Its cover comes over too, as a link - the same way covers work here.
        playlist.imageUrl = await setPlaylistImage(playlist.id, source.imageUrl).catch(
          () => undefined
        );
      }

      let missed = 0;
      const total = source.tracks.length;
      for (const [index, wanted] of source.tracks.entries()) {
        setProgress({ name: source.name, done: index, total, missed });
        try {
          // A YouTube track is already the thing to save - it has an id here.
          // A Spotify one is a title and an artist to go looking for.
          const found =
            'videoId' in wanted
              ? wanted
              : (await searchTracks(`${wanted.title} ${wanted.artist}`.trim()))[0];
          if (found) await addTrackToPlaylist(playlist.id, found);
          else missed++;
        } catch {
          missed++;
        }
      }

      playlist.trackCount = total - missed;
      setDone({ name: source.name, done: total, total, missed });
      setProgress(null);
      setLink('');
      onImported(playlist);
    } catch (err) {
      setProgress(null);
      setError(err instanceof Error ? err.message : 'Could not import that playlist');
    }
  }, [link, userId, onImported]);

  const busy = !!progress;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={busy ? undefined : onClose}
      onShow={() => {
        setError(null);
        setDone(null);
      }}>
      <Pressable style={styles.scrim} onPress={busy ? undefined : onClose} />
      <ThemedView style={[styles.sheet, { paddingBottom: insets.bottom + Spacing.three }]}>
        <View style={styles.grabber} />

        <View style={styles.header}>
          <ThemedText style={styles.title}>Import a playlist</ThemedText>
          <Pressable onPress={onClose} disabled={busy} hitSlop={10}>
            <ThemedText
              type="smallBold"
              style={{ color: busy ? theme.textSecondary : theme.accent }}>
              Done
            </ThemedText>
          </Pressable>
        </View>

        <ThemedText type="small" themeColor="textSecondary">
          Paste a link to a public Spotify playlist. Songs are matched by name on YouTube Music, and
          the first fifty are read.
        </ThemedText>

        <TextInput
          value={link}
          onChangeText={setLink}
          onSubmitEditing={run}
          editable={!busy}
          placeholder="Spotify or YouTube playlist link"
          placeholderTextColor={theme.textSecondary}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          returnKeyType="go"
          style={[styles.input, { backgroundColor: theme.backgroundElement, color: theme.text }]}
        />

        {error ? (
          <ThemedText type="small" style={{ color: theme.danger }}>
            {error}
          </ThemedText>
        ) : null}

        {progress ? (
          <View style={styles.status}>
            <ActivityIndicator size="small" color={theme.text} />
            <ThemedText type="small" themeColor="textSecondary">
              {progress.name}: matching {progress.done + 1} of {progress.total}
            </ThemedText>
          </View>
        ) : null}

        {done ? (
          <ThemedText type="small" themeColor="textSecondary">
            {done.missed
              ? `Added ${done.total - done.missed} of ${done.total}. ${done.missed} could not be found.`
              : `Added all ${done.total} songs.`}
          </ThemedText>
        ) : null}

        <Pressable
          onPress={run}
          disabled={busy || !link.trim()}
          style={({ pressed }) => [
            styles.submit,
            { backgroundColor: theme.accent, opacity: busy || !link.trim() ? 0.5 : 1 },
            pressed && styles.pressed,
          ]}>
          <ThemedText type="smallBold" style={{ color: theme.accentText }}>
            {busy ? 'Importing' : 'Import'}
          </ThemedText>
        </Pressable>
      </ThemedView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: {
    flex: 1,
    backgroundColor: '#00000080',
  },
  sheet: {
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
  input: {
    borderRadius: Spacing.two + 2,
    paddingHorizontal: Spacing.three,
    height: 44,
    fontSize: 16,
  },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  submit: {
    borderRadius: Spacing.two + 2,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: Spacing.one,
  },
  pressed: {
    opacity: 0.6,
  },
});
