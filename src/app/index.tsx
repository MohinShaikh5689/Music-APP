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
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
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

const ROW_ART_SIZE = 52;
const MINI_ART_SIZE = 44;

export default function HomeScreen() {
  const theme = useTheme();
  const safeAreaInsets = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<TrackSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTrack, setActiveTrack] = useState<TrackSummary | null>(null);
  const [buffering, setBuffering] = useState(false);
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
      setResults(await searchTracks(trimmed));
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
    // Warm the full-size artwork while the stream resolves, so opening the
    // now playing screen isn't the moment a ~400KB download starts.
    const fullArt = artworkUrl(track.thumbnailUrl, FULL_ART_PX);
    if (fullArt) Image.prefetch(fullArt).catch(() => {});
    try {
      await playTrack(track, (message) => console.log('Playback diagnostic:', message));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Playback failed');
    } finally {
      setBuffering(false);
    }
  }, []);

  return (
    <ThemedView style={styles.container}>
      {/* The bottom edge is excluded from SafeAreaView and reserved manually,
          because the tab bar sits *below* the home indicator: the mini player
          has to clear both, not just one. Same convention as explore.tsx. */}
      <SafeAreaView
        style={[
          styles.safeArea,
          { paddingBottom: safeAreaInsets.bottom + BottomTabInset + Spacing.two },
        ]}
        edges={['top', 'left', 'right']}>
        <ThemedText style={styles.title}>Search</ThemedText>

        <View style={[styles.searchBar, { backgroundColor: theme.backgroundElement }]}>
          <SymbolView
            name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
            size={17}
            tintColor={theme.textSecondary}
            fallback={<ThemedText themeColor="textSecondary">⌕</ThemedText>}
          />
          <TextInput
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={runSearch}
            placeholder="Songs, artists"
            placeholderTextColor={theme.textSecondary}
            returnKeyType="search"
            clearButtonMode="never"
            style={[styles.input, { color: theme.text }]}
          />
          {loading ? (
            <ActivityIndicator size="small" color={theme.textSecondary} />
          ) : query.length > 0 ? (
            <Pressable
              onPress={() => setQuery('')}
              hitSlop={10}
              accessibilityLabel="Clear search">
              <SymbolView
                name={{
                  ios: 'xmark.circle.fill',
                  android: 'cancel',
                  web: 'cancel',
                }}
                size={17}
                tintColor={theme.textSecondary}
                fallback={<ThemedText themeColor="textSecondary">✕</ThemedText>}
              />
            </Pressable>
          ) : null}
        </View>

        {displayedError && (
          <View style={[styles.errorBanner, { backgroundColor: theme.danger + '1A' }]}>
            <ThemedText type="small" style={{ color: theme.danger }}>
              {displayedError}
            </ThemedText>
          </View>
        )}

        <FlatList
          data={results}
          keyExtractor={(item) => item.videoId}
          style={styles.list}
          contentContainerStyle={styles.listContent}
          keyboardShouldPersistTaps="handled"
          ItemSeparatorComponent={() => (
            <View style={[styles.separator, { backgroundColor: theme.backgroundSelected }]} />
          )}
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
                style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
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
                    numberOfLines={1}
                    style={styles.rowTitle}
                    themeColor={isActive ? 'accent' : 'text'}>
                    {item.title}
                  </ThemedText>
                  <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                    {item.album ? `${item.artist} · ${item.album}` : item.artist}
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
            style={({ pressed }) => [
              styles.miniPlayer,
              { backgroundColor: theme.backgroundElement },
              pressed && styles.pressed,
            ]}>
            {activeTrack.thumbnailUrl ? (
              <Image
                source={{ uri: artworkUrl(activeTrack.thumbnailUrl, THUMB_ART_PX) }}
                contentFit="cover"
                style={styles.miniArt}
              />
            ) : (
              <View style={[styles.miniArt, { backgroundColor: theme.backgroundSelected }]} />
            )}
            <View style={styles.rowText}>
              <ThemedText numberOfLines={1} style={styles.miniTitle}>
                {activeTrack.title}
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                {activeTrack.artist}
              </ThemedText>
            </View>
            <Pressable
              onPress={() => togglePlayback().catch(() => {})}
              hitSlop={12}
              accessibilityLabel={isPlaying ? 'Pause' : 'Play'}
              style={({ pressed }) => [styles.miniButton, pressed && styles.pressed]}>
              {buffering ? (
                <ActivityIndicator size="small" color={theme.text} />
              ) : (
                <SymbolView
                  name={{
                    ios: isPlaying ? 'pause.fill' : 'play.fill',
                    android: isPlaying ? 'pause' : 'play_arrow',
                    web: isPlaying ? 'pause' : 'play_arrow',
                  }}
                  size={24}
                  tintColor={theme.text}
                  fallback={<ThemedText>{isPlaying ? '❚❚' : '▶'}</ThemedText>}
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
    paddingHorizontal: Spacing.three,
    gap: Spacing.two,
    alignSelf: 'center',
    width: '100%',
    maxWidth: MaxContentWidth,
  },
  title: {
    fontSize: 32,
    lineHeight: 40,
    fontWeight: '700',
    paddingTop: Spacing.two,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderRadius: Spacing.two + 2,
    paddingHorizontal: Spacing.two + 2,
    height: 40,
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
  listContent: {
    paddingBottom: Spacing.two,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    // Inset so the rule starts under the text, not under the artwork.
    marginLeft: ROW_ART_SIZE + Spacing.three,
  },
  emptyState: {
    paddingTop: Spacing.six,
    alignItems: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingVertical: Spacing.two,
  },
  pressed: {
    opacity: 0.6,
  },
  thumbnail: {
    width: ROW_ART_SIZE,
    height: ROW_ART_SIZE,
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
  miniPlayer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    borderRadius: Spacing.three,
    padding: Spacing.two,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  miniArt: {
    width: MINI_ART_SIZE,
    height: MINI_ART_SIZE,
    borderRadius: Spacing.one + 2,
  },
  miniTitle: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '500',
  },
  miniButton: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
