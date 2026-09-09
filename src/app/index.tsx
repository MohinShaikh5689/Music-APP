import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { State, usePlaybackState } from 'react-native-track-player';

import { ArtistRow, ArtistScreen } from '@/components/artist-screen';
import { GlassSurface } from '@/components/glass-surface';
import { NowPlayingScreen } from '@/components/now-playing-screen';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { artworkUrl, FULL_ART_PX, THUMB_ART_PX } from '@/lib/artwork';
import { formatDuration } from '@/lib/format-duration';
import {
  searchArtists,
  searchTracks,
  type ArtistSummary,
  type TrackSummary,
} from '@/lib/music';
import {
  getQueueSnapshot,
  playTrack,
  setupPlayer,
  subscribeToQueue,
  togglePlayback,
} from '@/lib/player';

const ROW_ART_SIZE = 52;
const MINI_ART_SIZE = 44;
const MINI_PLAYER_HEIGHT = MINI_ART_SIZE + Spacing.two * 2;
/** Breathing room between the mini player and the tab bar under it. */
const MINI_PLAYER_GAP = 8;

const SCOPES = [
  { key: 'songs', label: 'Songs' },
  { key: 'artists', label: 'Artists' },
] as const;
type Scope = (typeof SCOPES)[number]['key'];

export default function HomeScreen() {
  const theme = useTheme();
  const safeAreaInsets = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<Scope>('songs');
  const [results, setResults] = useState<TrackSummary[]>([]);
  const [artists, setArtists] = useState<ArtistSummary[]>([]);
  const [openArtist, setOpenArtist] = useState<ArtistSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);
  const [playerVisible, setPlayerVisible] = useState(false);
  const playbackState = usePlaybackState();
  const isPlaying = playbackState.state === State.Playing;
  // Derived from the queue rather than set when a row is tapped: auto-advance
  // at the end of a track and the remote/Dynamic Island skip buttons change
  // the track without going through this screen, and the mini player was left
  // showing whatever was last tapped here.
  const queue = useSyncExternalStore(subscribeToQueue, getQueueSnapshot, getQueueSnapshot);
  const activeTrack = queue.tracks[queue.index] ?? null;
  const isBusy =
    playbackState.state === State.Buffering || playbackState.state === State.Loading;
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

  const runSearch = useCallback(
    async (searchScope: Scope = scope) => {
      const trimmed = query.trim();
      if (!trimmed) return;
      setLoading(true);
      setError(null);
      try {
        if (searchScope === 'artists') {
          setArtists(await searchArtists(trimmed));
        } else {
          setResults(await searchTracks(trimmed));
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Search failed');
      } finally {
        setLoading(false);
      }
    },
    [query, scope]
  );

  // Switching scope re-runs the current query rather than leaving the previous
  // scope's results on screen under the wrong heading.
  const onSelectScope = useCallback(
    (next: Scope) => {
      setScope(next);
      if (query.trim()) runSearch(next);
    },
    [query, runSearch]
  );

  const onSelectTrack = useCallback(
    async (track: TrackSummary, index: number, queueTracks: TrackSummary[]) => {
    // Covers the stretch before the player has a track at all: resolving the
    // stream takes a moment, and the player's own state is still whatever the
    // previous track left behind until then.
      setResolving(true);
      setError(null);
      // Warm the full-size artwork while the stream resolves, so opening the
      // now playing screen isn't the moment a ~400KB download starts.
      const fullArt = artworkUrl(track.thumbnailUrl, FULL_ART_PX);
      if (fullArt) Image.prefetch(fullArt).catch(() => {});
      try {
      await playTrack(track, {
        queue: queueTracks,
        index,
          onDiagnostic: (message) => console.log('Playback diagnostic:', message),
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Playback failed');
      } finally {
        setResolving(false);
      }
    },
    []
  );

  // On iOS the tab bar belongs to a UITabBarController, and UIKit already
  // reports its height (plus the home indicator) in this screen's safe area
  // inset - so adding BottomTabInset as well counted the tab bar twice and
  // pushed the mini player far above it. Android's tab bar is an ordinary
  // view that the inset knows nothing about, so there it still has to be
  // added. Nothing reserves this space in the layout: the list runs to the
  // bottom of the screen and scrolls behind the tab bar, and only its
  // *content* is padded so the last row can still be scrolled into view.
  const tabClearance =
    safeAreaInsets.bottom + (Platform.OS === 'android' ? BottomTabInset : 0);
  const listBottomPadding =
    tabClearance +
    (activeTrack ? MINI_PLAYER_HEIGHT + MINI_PLAYER_GAP * 2 : MINI_PLAYER_GAP);

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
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
            onSubmitEditing={() => runSearch()}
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

        <View style={styles.scopeRow}>
          {SCOPES.map((option) => {
            const selected = option.key === scope;
            return (
              <Pressable
                key={option.key}
                onPress={() => onSelectScope(option.key)}
                style={({ pressed }) => [
                  styles.scopeChip,
                  {
                    backgroundColor: selected ? theme.accent : theme.backgroundElement,
                  },
                  pressed && styles.pressed,
                ]}>
                <ThemedText
                  type="smallBold"
                  style={{ color: selected ? theme.accentText : theme.text }}>
                  {option.label}
                </ThemedText>
              </Pressable>
            );
          })}
        </View>

        {scope === 'artists' ? (
          <FlatList
            data={artists}
            keyExtractor={(item) => item.id}
            style={styles.list}
            contentContainerStyle={{ paddingBottom: listBottomPadding }}
            keyboardShouldPersistTaps="handled"
            ItemSeparatorComponent={() => (
              <View style={[styles.separator, { backgroundColor: theme.backgroundSelected }]} />
            )}
            ListEmptyComponent={
              !loading ? (
                <View style={styles.emptyState}>
                  <ThemedText themeColor="textSecondary">
                    {query.trim() ? 'No artists found' : 'Search for an artist'}
                  </ThemedText>
                </View>
              ) : null
            }
            renderItem={({ item }) => (
              <ArtistRow artist={item} onPress={() => setOpenArtist(item)} />
            )}
          />
        ) : (
        <FlatList
          data={results}
          keyExtractor={(item) => item.videoId}
          style={styles.list}
          contentContainerStyle={{ paddingBottom: listBottomPadding }}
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
          renderItem={({ item, index }) => {
            const isActive = activeTrack?.videoId === item.videoId;
            const duration = formatDuration(item.durationSeconds);
            return (
              <Pressable
                onPress={() => onSelectTrack(item, index, results)}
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
        )}
      </SafeAreaView>

      {activeTrack && (
        <View style={[styles.miniPlayerWrap, { bottom: tabClearance + MINI_PLAYER_GAP }]}>
          <GlassSurface style={styles.miniPlayer}>
          <Pressable
            onPress={() => setPlayerVisible(true)}
            accessibilityLabel="Open now playing"
            style={({ pressed }) => [styles.miniPlayerInner, pressed && styles.pressed]}>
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
              {resolving || isBusy ? (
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
          </GlassSurface>
        </View>
      )}

      <ArtistScreen
        artist={openArtist}
        onClose={() => setOpenArtist(null)}
        onSelectTrack={onSelectTrack}
      />

      <NowPlayingScreen visible={playerVisible} onClose={() => setPlayerVisible(false)} />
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
  scopeRow: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  scopeChip: {
    borderRadius: 999,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one + 2,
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
  miniPlayerWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    paddingHorizontal: Spacing.three,
    alignItems: 'center',
  },
  miniPlayer: {
    width: '100%',
    maxWidth: MaxContentWidth,
    borderRadius: Spacing.three,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  miniPlayerInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    padding: Spacing.two,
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
