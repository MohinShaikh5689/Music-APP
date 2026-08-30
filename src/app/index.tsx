import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import TrackPlayer, { State, usePlaybackState } from 'react-native-track-player';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import { searchTracks, type TrackSummary } from '@/lib/music';
import { playTrack, setupPlayer } from '@/lib/player';

export default function HomeScreen() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<TrackSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTrack, setActiveTrack] = useState<TrackSummary | null>(null);
  const playbackState = usePlaybackState();

  useEffect(() => {
    setupPlayer().catch((err) => console.warn('Player setup failed', err));
  }, []);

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
    try {
      await playTrack(track);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Playback failed');
    }
  }, []);

  const togglePlayPause = useCallback(async () => {
    if (playbackState.state === State.Playing) {
      await TrackPlayer.pause();
    } else {
      await TrackPlayer.play();
    }
  }, [playbackState.state]);

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <ThemedText type="title" style={styles.title}>
          Music-app
        </ThemedText>

        <TextInput
          value={query}
          onChangeText={setQuery}
          onSubmitEditing={runSearch}
          placeholder="Search songs, artists…"
          placeholderTextColor="#8A8A8E"
          returnKeyType="search"
          style={styles.input}
        />

        {loading && <ActivityIndicator style={styles.spinner} />}
        {error && (
          <ThemedText type="small" style={styles.error}>
            {error}
          </ThemedText>
        )}

        <FlatList
          data={results}
          keyExtractor={(item) => item.videoId}
          style={styles.list}
          contentContainerStyle={styles.listContent}
          renderItem={({ item }) => (
            <Pressable style={styles.row} onPress={() => onSelectTrack(item)}>
              {item.thumbnailUrl && (
                <Image source={{ uri: item.thumbnailUrl }} style={styles.thumbnail} />
              )}
              <View style={styles.rowText}>
                <ThemedText type="smallBold" numberOfLines={1}>
                  {item.title}
                </ThemedText>
                <ThemedText type="small" numberOfLines={1}>
                  {item.artist}
                </ThemedText>
              </View>
            </Pressable>
          )}
        />

        {activeTrack && (
          <Pressable style={styles.nowPlaying} onPress={togglePlayPause}>
            <View style={styles.rowText}>
              <ThemedText type="smallBold" numberOfLines={1}>
                {activeTrack.title}
              </ThemedText>
              <ThemedText type="small" numberOfLines={1}>
                {activeTrack.artist}
              </ThemedText>
            </View>
            <ThemedText type="smallBold">
              {playbackState.state === State.Playing ? 'Pause' : 'Play'}
            </ThemedText>
          </Pressable>
        )}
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
  title: {
    fontSize: 28,
    lineHeight: 34,
  },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#8A8A8E',
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    fontSize: 16,
  },
  spinner: {
    marginTop: Spacing.two,
  },
  error: {
    color: '#E04F4F',
  },
  list: {
    flex: 1,
  },
  listContent: {
    gap: Spacing.two,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
  },
  thumbnail: {
    width: 48,
    height: 48,
    borderRadius: Spacing.two,
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  nowPlaying: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: Spacing.three,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.three,
    backgroundColor: 'rgba(120,120,128,0.16)',
  },
});
