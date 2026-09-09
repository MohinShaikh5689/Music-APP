import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { State, usePlaybackState } from 'react-native-track-player';

import { NowPlayingScreen } from '@/components/now-playing-screen';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { artworkUrl, FULL_ART_PX, THUMB_ART_PX } from '@/lib/artwork';
import { formatDuration } from '@/lib/format-duration';
import { searchTracks, type TrackSummary } from '@/lib/music';
import { playTrack, setupPlayer, togglePlayback } from '@/lib/player';

export default function HomeScreen() {
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<TrackSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTrack, setActiveTrack] = useState<TrackSummary | null>(null);
  const [buffering, setBuffering] = useState(false);
  const [diagnostic, setDiagnostic] = useState<string | null>(null);
  const [playerVisible, setPlayerVisible] = useState(false);
  const playbackState = usePlaybackState();
  const isPlaying = playbackState.state === State.Playing;
  const playbackErrorMessage =
    playbackState.state === State.Error
      ? `${playbackState.error.code}: ${playbackState.error.message}`
      : null;

  useEffect(() => {
    setupPlayer().catch((err) => console.warn('Player setup failed', err));
  }, []);

  // TrackPlayer.play() resolving only means "the command was accepted," not
  // "audio is actually flowing" - a bad/expired URL or unsupported format
  // fails asynchronously afterward with no thrown exception, so the player's
  // own state is the only place that failure ever surfaces.
  useEffect(() => {
    if (playbackErrorMessage) console.error('Playback error:', playbackErrorMessage);
  }, [playbackErrorMessage]);

  // Derived rather than mirrored into state via an effect: the player's error
  // clears itself once the service recovers onto a fresh stream URL, so a
  // copy would have to be manually un-set again and could linger stale.
  const displayedError = playbackErrorMessage ?? error;

  const runSearch = useCallback(async () => {
    const trimmed = query.trim();
    if (!trimmed) return;
    setLoading(true);
    setError(null);
    try {
      const tracks = await searchTracks(trimmed);
      setResults(tracks);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Search failed');
    } finally {
      setLoading(false);
    }
  }, [query]);

  const onSelectTrack = useCallback(async (track: TrackSummary) => {
    setActiveTrack(track);
    setBuffering(true);
    setError(null);
    setDiagnostic(null);
    // Warm the full-size artwork while the stream resolves, so opening the
    // now playing screen isn't the moment a ~400KB download starts.
    const fullArt = artworkUrl(track.thumbnailUrl, FULL_ART_PX);
    if (fullArt) Image.prefetch(fullArt).catch(() => {});
    try {
      await playTrack(track, (message) => {
        console.log('Playback diagnostic:', message);
        setDiagnostic(message);
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Playback failed');
    } finally {
      setBuffering(false);
    }
  }, []);

  const togglePlayPause = useCallback(async () => {
    await togglePlayback();
  }, []);

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <View style={styles.header}>
          <ThemedText type="title" style={styles.title}>
            Music
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Search anything, play it instantly
          </ThemedText>
        </View>

        <View style={[styles.searchBar, { backgroundColor: theme.backgroundElement }]}>
          <SymbolView
            name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
            size={18}
            tintColor={theme.textSecondary}
            fallback={<ThemedText themeColor="textSecondary">⌕</ThemedText>}
          />
          <TextInput
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={runSearch}
            placeholder="Search songs, artists…"
            placeholderTextColor={theme.textSecondary}
            returnKeyType="search"
            style={[styles.input, { color: theme.text }]}
          />
          {loading && <ActivityIndicator size="small" color={theme.accent} />}
        </View>

        {displayedError && (
          <View style={[styles.errorBanner, { backgroundColor: theme.danger + '1A' }]}>
            <ThemedText type="small" style={{ color: theme.danger }}>
              {displayedError}
            </ThemedText>
          </View>
        )}

        {diagnostic && (
          <View style={[styles.errorBanner, { backgroundColor: theme.accent + '1A' }]}>
            <ThemedText type="small" style={{ color: theme.accent }} selectable>
              {diagnostic}
            </ThemedText>
          </View>
        )}

        <FlatList
          data={results}
          keyExtractor={(item) => item.videoId}
          style={styles.list}
          contentContainerStyle={styles.listContent}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={
            !loading ? (
              <View style={styles.emptyState}>
                <ThemedText themeColor="textSecondary">
                  {query.trim() ? 'No results yet - try searching' : 'Search to find something to play'}
                </ThemedText>
              </View>
            ) : null
          }
          renderItem={({ item }) => {
            const isActive = activeTrack?.videoId === item.videoId;
            const duration = formatDuration(item.durationSeconds);
            return (
              <Pressable
                onPress={() => onSelectTrack(item)}
                style={({ pressed }) => [
                  styles.row,
                  isActive && { backgroundColor: theme.backgroundSelected },
                  pressed && styles.rowPressed,
                ]}>
                {item.thumbnailUrl ? (
                  <Image
                    source={{ uri: artworkUrl(item.thumbnailUrl, THUMB_ART_PX) }}
                    contentFit="cover"
                    style={styles.thumbnail}
                  />
                ) : (
                  <View style={[styles.thumbnail, { backgroundColor: theme.backgroundElement }]} />
                )}
                <View style={styles.rowText}>
                  <ThemedText
                    type="smallBold"
                    numberOfLines={1}
                    themeColor={isActive ? 'accent' : 'text'}>
                    {item.title}
                  </ThemedText>
                  <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                    {item.artist}
                  </ThemedText>
                </View>
                {duration && (
                  <ThemedText type="small" themeColor="textSecondary">
                    {duration}
                  </ThemedText>
                )}
              </Pressable>
            );
          }}
        />

        {activeTrack && (
          <Pressable
            onPress={() => setPlayerVisible(true)}
            accessibilityLabel="Open now playing"
            style={[styles.nowPlaying, { backgroundColor: theme.backgroundElement }]}>
            {activeTrack.thumbnailUrl ? (
              <Image
                source={{ uri: artworkUrl(activeTrack.thumbnailUrl, THUMB_ART_PX) }}
                contentFit="cover"
                style={styles.nowPlayingArt}
              />
            ) : (
              <View
                style={[styles.nowPlayingArt, { backgroundColor: theme.backgroundSelected }]}
              />
            )}
            <View style={styles.rowText}>
              <ThemedText type="smallBold" numberOfLines={1}>
                {activeTrack.title}
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                {activeTrack.artist}
              </ThemedText>
            </View>
            <Pressable
              onPress={togglePlayPause}
              accessibilityLabel={isPlaying ? 'Pause' : 'Play'}
              style={[styles.playButton, { backgroundColor: theme.accent }]}>
              {buffering ? (
                <ActivityIndicator size="small" color={theme.accentText} />
              ) : (
                <SymbolView
                  name={{
                    ios: isPlaying ? 'pause.fill' : 'play.fill',
                    android: isPlaying ? 'pause' : 'play_arrow',
                    web: isPlaying ? 'pause' : 'play_arrow',
                  }}
                  size={18}
                  tintColor={theme.accentText}
                  fallback={
                    <ThemedText style={{ color: theme.accentText }}>
                      {isPlaying ? '❚❚' : '▶'}
                    </ThemedText>
                  }
                />
              )}
            </Pressable>
          </Pressable>
        )}

        <NowPlayingScreen visible={playerVisible} onClose={() => setPlayerVisible(false)} />
      </SafeAreaView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
    paddingHorizontal: Spacing.four,
    gap: Spacing.three,
    paddingBottom: BottomTabInset + Spacing.three,
    alignSelf: 'center',
    width: '100%',
    maxWidth: MaxContentWidth,
  },
  header: {
    gap: Spacing.half,
    paddingTop: Spacing.two,
  },
  title: {
    fontSize: 34,
    lineHeight: 40,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderRadius: 999,
    paddingHorizontal: Spacing.three,
    height: 46,
  },
  input: {
    flex: 1,
    fontSize: 16,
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
  listContent: {
    gap: Spacing.half,
    paddingBottom: Spacing.two,
  },
  emptyState: {
    paddingTop: Spacing.six,
    alignItems: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    borderRadius: Spacing.two,
    padding: Spacing.two,
  },
  rowPressed: {
    opacity: 0.6,
  },
  thumbnail: {
    width: 52,
    height: 52,
    borderRadius: Spacing.two,
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  nowPlaying: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    borderRadius: Spacing.four,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.two,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  nowPlayingArt: {
    width: 44,
    height: 44,
    borderRadius: Spacing.two,
  },
  playButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
