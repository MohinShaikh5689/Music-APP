import { useCallback, useState } from 'react';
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

import { GlassSurface } from '@/components/glass-surface';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MaxContentWidth, MaxFontScale, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { getYouTubePlaylist, searchTracks, type TrackSummary } from '@/lib/music';
import {
  addTracksToPlaylist,
  createPlaylist,
  setPlaylistImage,
  type Playlist,
} from '@/lib/playlists';
import {
  fetchSpotifyPlaylist,
  getSpotifyCredentials,
  parsePlaylistId,
  setSpotifyCredentials,
  type SpotifyTrack,
} from '@/lib/spotify';

/** Rows written per request while saving an import. */
const SAVE_CHUNK = 100;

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
  phase: 'reading' | 'matching' | 'saving';
  name: string;
  done: number;
  total: number;
  missed: number;
  note?: string;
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
  const [showKeys, setShowKeys] = useState(false);
  const [clientId, setClientId] = useState(getSpotifyCredentials()?.clientId ?? '');
  const [clientSecret, setClientSecret] = useState(getSpotifyCredentials()?.clientSecret ?? '');
  const [keysSaved, setKeysSaved] = useState(!!getSpotifyCredentials());

  const saveKeys = useCallback(() => {
    const id = clientId.trim();
    const secret = clientSecret.trim();
    setSpotifyCredentials(id && secret ? { clientId: id, clientSecret: secret } : null);
    setKeysSaved(!!(id && secret));
    setShowKeys(false);
  }, [clientId, clientSecret]);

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
      const source: {
        name: string;
        imageUrl?: string;
        note?: string;
        tracks: (TrackSummary | SpotifyTrack)[];
      } = youtubeId
        ? await getYouTubePlaylist(youtubeId, (loaded) =>
            setProgress({ phase: 'reading', name: 'YouTube', done: loaded, total: 0, missed: 0 })
          )
        : await fetchSpotifyPlaylist(spotifyId!, (loaded, total) =>
            setProgress({ phase: 'reading', name: 'Spotify', done: loaded, total, missed: 0 })
          );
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
      const found: TrackSummary[] = [];

      for (const [index, wanted] of source.tracks.entries()) {
        setProgress({ phase: 'matching', name: source.name, done: index, total, missed });
        try {
          // A YouTube track is already the thing to save - it has an id here.
          // A Spotify one is a title and an artist to go looking for.
          const match =
            'videoId' in wanted
              ? wanted
              : (await searchTracks(`${wanted.title} ${wanted.artist}`.trim()))[0];
          if (match) found.push(match);
          else missed++;
        } catch {
          missed++;
        }
      }

      // Saved in blocks rather than a row at a time: a few hundred round
      // trips would be most of the wait on a long playlist.
      setProgress({ phase: 'saving', name: source.name, done: found.length, total, missed });
      for (let offset = 0; offset < found.length; offset += SAVE_CHUNK) {
        await addTracksToPlaylist(playlist.id, found.slice(offset, offset + SAVE_CHUNK), offset);
      }

      playlist.trackCount = total - missed;
      setDone({
        phase: 'saving',
        name: source.name,
        done: total,
        total,
        missed,
        note: source.note,
      });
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
      {/* The sheet sits on the bottom edge, which is exactly where the
          keyboard arrives, so it has to be lifted out of the way. */}
      <KeyboardAvoidingView
        style={styles.fill}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <Pressable style={styles.scrim} onPress={busy ? undefined : onClose} />
        <ThemedView style={[styles.sheet, { paddingBottom: insets.bottom + Spacing.three }]}>
          <View style={styles.grabber} />
          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.sheetBody}>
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
              Paste a link to a public playlist. YouTube playlists copy across as they are; Spotify
              ones are matched by name, which takes a while for a long one.
            </ThemedText>

            {/* The field's own fill is the glass. A TextInput cannot be one
                itself - the effect is a view, and the text has to sit on top
                of it - so the glass is the frame and the input inside it is
                left transparent. */}
            <GlassSurface style={styles.field}>
              <TextInput
                maxFontSizeMultiplier={MaxFontScale}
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
                style={[styles.input, { color: theme.text }]}
              />
            </GlassSurface>

            {error ? (
              <ThemedText type="small" style={{ color: theme.danger }}>
                {error}
              </ThemedText>
            ) : null}

            {progress ? (
              <View style={styles.status}>
                <ActivityIndicator size="small" color={theme.text} />
                <ThemedText type="small" themeColor="textSecondary">
                  {progress.phase === 'reading'
                    ? `Reading ${progress.name}: ${progress.done}${
                        progress.total ? ` of ${progress.total}` : ' songs'
                      }`
                    : progress.phase === 'saving'
                      ? `Saving ${progress.done} songs`
                      : `${progress.name}: matching ${progress.done + 1} of ${progress.total}`}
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

            {/* Spotify's embed page carries fifty songs and no more. Its API has
                no such limit, but wants an app of your own to ask with. The
                same keys also identify the song that is playing far faster
                than the free register does, which is what Music Haptics runs
                on - so they are worth setting even for someone who never
                imports anything. */}
            <Pressable
              onPress={() => setShowKeys((value) => !value)}
              hitSlop={8}
              style={({ pressed }) => pressed && styles.pressed}>
              <ThemedText type="small" style={{ color: theme.accent }}>
                {keysSaved
                  ? 'Spotify keys saved - whole playlists, and faster haptics'
                  : 'Spotify playlists stop at 50 songs. Fix that'}
              </ThemedText>
            </Pressable>

            {showKeys ? (
              <View style={styles.keys}>
                <ThemedText type="small" themeColor="textSecondary">
                  Make an app at developer.spotify.com/dashboard, then paste its client ID and
                  secret here. They stay on this device and only read public catalogue data - they
                  give nothing access to your Spotify account. They also speed up identifying the
                  song that is playing, which is what Music Haptics needs.
                </ThemedText>
                <GlassSurface style={styles.field}>
                  <TextInput
                    maxFontSizeMultiplier={MaxFontScale}
                    value={clientId}
                    onChangeText={setClientId}
                    placeholder="Client ID"
                    placeholderTextColor={theme.textSecondary}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[styles.input, { color: theme.text }]}
                  />
                </GlassSurface>
                <GlassSurface style={styles.field}>
                  <TextInput
                    maxFontSizeMultiplier={MaxFontScale}
                    value={clientSecret}
                    onChangeText={setClientSecret}
                    placeholder="Client secret"
                    placeholderTextColor={theme.textSecondary}
                    autoCapitalize="none"
                    autoCorrect={false}
                    secureTextEntry
                    style={[styles.input, { color: theme.text }]}
                  />
                </GlassSurface>
                <Pressable
                  onPress={saveKeys}
                  hitSlop={8}
                  style={({ pressed }) => pressed && styles.pressed}>
                  <ThemedText type="smallBold" style={{ color: theme.accent }}>
                    {clientId.trim() && clientSecret.trim() ? 'Save keys' : 'Clear keys'}
                  </ThemedText>
                </Pressable>
              </View>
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
          </ScrollView>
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
  sheetBody: {
    gap: Spacing.two,
    paddingBottom: Spacing.two,
  },
  sheet: {
    maxHeight: '86%',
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
  field: {
    borderRadius: Spacing.two + 2,
    // The glass draws to its own bounds; without this the text would sit on
    // top of square corners.
    overflow: 'hidden',
  },
  input: {
    paddingHorizontal: Spacing.three,
    height: 44,
    fontSize: 16,
  },
  keys: {
    gap: Spacing.two,
    paddingBottom: Spacing.one,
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
