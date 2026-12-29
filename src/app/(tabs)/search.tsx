import { Image } from 'expo-image';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { State, usePlaybackState } from 'react-native-track-player';

import { AddToPlaylistSheet } from '@/components/add-to-playlist-sheet';
import { ArtistRow } from '@/components/artist-row';
import { GlassSurface } from '@/components/glass-surface';
import { MiniPlayer, useListBottomPadding } from '@/components/mini-player';
import { OfflineBanner } from '@/components/offline-banner';
import { ErrorBanner } from '@/components/error-banner';
import { SkeletonTrackRows } from '@/components/skeleton';
import { ProfileButton } from '@/components/profile-button';
import { SwipeToQueue } from '@/components/swipe-to-queue';
import { ripple } from '@/lib/ripple';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { TrackActionsSheet, type TrackAction } from '@/components/track-actions-sheet';
import { MaxContentWidth, MaxFontScale, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { friendlyError, playbackErrorText } from '@/lib/friendly-error';
import { artworkUrl, FULL_ART_PX, THUMB_ART_PX } from '@/lib/artwork';
import { formatDuration } from '@/lib/format-duration';
import { openTrackArtist } from '@/lib/open-artist';
import { shareTrack } from '@/lib/share';
import {
  getSearchSuggestions,
  searchArtists,
  searchSongs,
  type ArtistSummary,
  type TrackSummary,
} from '@/lib/music';
import {
  addToQueue,
  getQueueSnapshot,
  playNext,
  playTrack,
  setupPlayer,
  subscribeToQueue,
} from '@/lib/player';
import {
  clearRecentSearches,
  forgetSearch,
  getRecentSearches,
  rememberSearch,
} from '@/lib/recent-searches';

const ROW_ART_SIZE = 52;
const SEARCH_BAR_HEIGHT = 40;
/**
 * How long typing has to pause before suggestions are asked for. Short enough
 * to feel like they follow the text, long enough that a word typed quickly is
 * one request rather than one per letter.
 */
const SUGGEST_DELAY_MS = 250;
/** A longer pause for songs, which are a heavier request than suggestions. */
const LIVE_SONGS_DELAY_MS = 450;
/** Songs shown over the suggestions while typing. */
const MAX_LIVE_SONGS = 4;

const SCOPES = [
  { key: 'songs', label: 'Songs' },
  { key: 'artists', label: 'Artists' },
] as const;
type Scope = (typeof SCOPES)[number]['key'];

export default function SearchScreen() {
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<Scope>('songs');
  const [results, setResults] = useState<TrackSummary[]>([]);
  const [artists, setArtists] = useState<ArtistSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState(getRecentSearches);
  /** The text the results on screen were searched for. */
  const [searched, setSearched] = useState('');
  // Keyed by the text they answer, so a slow reply for an older prefix can
  // never be shown under what has been typed since.
  const [suggestionsFor, setSuggestionsFor] = useState<{ text: string; items: string[] } | null>(
    null
  );
  const [actionsFor, setActionsFor] = useState<TrackSummary | null>(null);
  // Kept apart from actionsFor: the menu closes as the picker opens, so one
  // piece of state cannot hold both.
  const [savingToPlaylist, setSavingToPlaylist] = useState<TrackSummary | null>(null);
  const playbackState = usePlaybackState();
  // Derived from the queue rather than set when a row is tapped: auto-advance
  // at the end of a track and the remote/Dynamic Island skip buttons change
  // the track without going through this screen, and the mini player was left
  // showing whatever was last tapped here.
  const queue = useSyncExternalStore(subscribeToQueue, getQueueSnapshot, getQueueSnapshot);
  const activeTrack = queue.tracks[queue.index] ?? null;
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
  // The player's code and message stay in the log above; on screen it is only
  // ever "this song did not play".
  const displayedError = playbackErrorMessage ? playbackErrorText() : error;

  const runSearch = useCallback(
    // The text is passed in by a recent search, which is set into the field in
    // the same tap and so is not in `query` yet.
    async (searchScope: Scope = scope, text: string = query) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      setRecent(rememberSearch(trimmed));
      setSearched(trimmed);
      setLoading(true);
      setError(null);
      try {
        if (searchScope === 'artists') {
          setArtists(await searchArtists(trimmed));
        } else {
          setResults(await searchSongs(trimmed));
        }
      } catch (err) {
        setError(friendlyError(err, 'Search failed'));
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

  const onPickRecent = useCallback(
    (text: string) => {
      // A tap on a suggestion or a recent search is the search being made, the
      // same as pressing the keyboard's search key - which is what put the
      // keyboard away, and a tap here never did.
      Keyboard.dismiss();
      setQuery(text);
      runSearch(scope, text);
    },
    [scope, runSearch]
  );

  // Suggestions follow the text while it is being typed, and give way to the
  // results once it is searched for.
  const typed = query.trim();
  const typing = !!typed && typed !== searched;
  useEffect(() => {
    if (!typing) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      getSearchSuggestions(typed)
        .then((items) => {
          if (!cancelled) setSuggestionsFor({ text: typed, items });
        })
        .catch(() => {
          // A suggestion is a shortcut, not the search; typing still works.
        });
    }, SUGGEST_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [typed, typing]);
  const suggestions = typing && suggestionsFor?.text === typed ? suggestionsFor.items : [];

  // The songs themselves, while still typing: the one being looked for is
  // usually there after a word or two, with no need to press search.
  const [liveFor, setLiveFor] = useState<{ text: string; items: TrackSummary[] } | null>(null);
  useEffect(() => {
    if (!typing || scope !== 'songs' || typed.length < 2) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      searchSongs(typed)
        .then((items) => {
          if (!cancelled) setLiveFor({ text: typed, items });
        })
        .catch(() => {
          // Pressing search still works, and reports its own errors.
        });
    }, LIVE_SONGS_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [typed, typing, scope]);
  // Kept through the next few letters rather than blinking away on each one.
  const liveSongs =
    typing &&
    scope === 'songs' &&
    liveFor &&
    (typed.startsWith(liveFor.text) || liveFor.text.startsWith(typed))
      ? liveFor.items
      : [];

  const onSelectTrack = useCallback(
    async (track: TrackSummary, index: number, queueTracks: TrackSummary[]) => {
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
        setError(friendlyError(err, 'Playback failed'));
      }
    },
    []
  );

  /** The row menu. Closed before anything happens, so nothing acts behind it. */
  const trackActions: TrackAction[] = [
    {
      key: 'next',
      label: 'Play next',
      icon: { ios: 'text.insert', android: 'playlist_play', web: 'playlist_play' },
      onPress: (song) => {
        setActionsFor(null);
        playNext(song).catch(() => setError('Could not add that song to the queue'));
      },
    },
    {
      key: 'queue',
      label: 'Add to queue',
      icon: { ios: 'text.append', android: 'queue_music', web: 'queue_music' },
      onPress: (song) => {
        setActionsFor(null);
        addToQueue(song).catch(() => setError('Could not add that song to the queue'));
      },
    },
    {
      key: 'playlist',
      label: 'Save to playlist',
      icon: { ios: 'plus.rectangle.on.folder', android: 'playlist_add', web: 'playlist_add' },
      onPress: (song) => {
        setActionsFor(null);
        setSavingToPlaylist(song);
      },
    },
    {
      key: 'artist',
      label: 'Go to the artist',
      icon: { ios: 'person', android: 'person', web: 'person' },
      onPress: (song) => {
        setActionsFor(null);
        openTrackArtist(song)
          .then((opened) => {
            if (!opened) setError('Could not find this artist');
          })
          .catch(() => setError('Could not find this artist'));
      },
    },
    {
      key: 'share',
      label: 'Share',
      icon: { ios: 'square.and.arrow.up', android: 'share', web: 'share' },
      onPress: (song) => {
        setActionsFor(null);
        shareTrack(song).catch(() => {});
      },
    },
  ];

  // Nothing reserves space for the tab bar or the mini player in the layout:
  // the list runs to the bottom of the screen and scrolls behind them, and
  // only its *content* is padded so the last row can still be scrolled up.
  const listBottomPadding = useListBottomPadding();
  const insets = useSafeAreaInsets();
  /** The fixed header's height, which the lists start below. */
  const [headerHeight, setHeaderHeight] = useState(180);

  return (
    <ThemedView style={styles.container}>
      {/* No top edge here: the fixed header below takes the status bar's
          height itself, and the lists start under the header. */}
      <SafeAreaView style={styles.safeArea} edges={['left', 'right']}>
        {/* An empty field is someone about to search, and most searches are
            ones made before - so that is when the last few are offered. */}
        {suggestions.length || liveSongs.length ? (
          <FlatList
            data={suggestions}
            ListHeaderComponent={
              liveSongs.length ? (
                <View>
                  {liveSongs.slice(0, MAX_LIVE_SONGS).map((item, index) => (
                    <Pressable
                      key={item.videoId}
                      android_ripple={ripple(theme.text + '1F')}
                      onPress={() => {
                        Keyboard.dismiss();
                        setRecent(rememberSearch(typed));
                        onSelectTrack(item, index, liveSongs);
                      }}
                      onLongPress={() => setActionsFor(item)}
                      style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
                      <Image
                        source={{ uri: artworkUrl(item.thumbnailUrl, THUMB_ART_PX) }}
                        contentFit="cover"
                        style={[styles.thumbnail, { backgroundColor: theme.backgroundElement }]}
                      />
                      <View style={styles.rowText}>
                        <ThemedText numberOfLines={1} style={styles.rowTitle}>
                          {item.title}
                        </ThemedText>
                        <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                          {item.artist}
                        </ThemedText>
                      </View>
                    </Pressable>
                  ))}
                </View>
              ) : null
            }
            keyExtractor={(item) => item}
            style={styles.list}
            contentContainerStyle={{ paddingTop: headerHeight, paddingBottom: listBottomPadding }}
            scrollIndicatorInsets={{ top: headerHeight }}
            keyboardShouldPersistTaps="handled"
            renderItem={({ item }) => (
              <Pressable
                onPress={() => onPickRecent(item)}
                style={({ pressed }) => [styles.recentRow, pressed && styles.pressed]}>
                <SymbolView
                  name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
                  size={17}
                  tintColor={theme.textSecondary}
                  fallback={<ThemedText themeColor="textSecondary">⌕</ThemedText>}
                />
                <ThemedText numberOfLines={1} style={styles.recentText}>
                  {item}
                </ThemedText>
                {/* Into the field without searching, to keep typing from it -
                    the same arrow every search box uses for that. */}
                <Pressable
                  onPress={() => setQuery(`${item} `)}
                  hitSlop={10}
                  accessibilityLabel={`Fill in ${item}`}
                  style={({ pressed }) => pressed && styles.pressed}>
                  <SymbolView
                    name={{ ios: 'arrow.up.left', android: 'north_west', web: 'north_west' }}
                    size={15}
                    tintColor={theme.textSecondary}
                    fallback={<ThemedText themeColor="textSecondary">↖</ThemedText>}
                  />
                </Pressable>
              </Pressable>
            )}
          />
        ) : !query.trim() && recent.length ? (
          <FlatList
            data={recent}
            keyExtractor={(item) => item}
            style={styles.list}
            contentContainerStyle={{ paddingTop: headerHeight, paddingBottom: listBottomPadding }}
            scrollIndicatorInsets={{ top: headerHeight }}
            keyboardShouldPersistTaps="handled"
            ListHeaderComponent={
              <View style={styles.recentHeader}>
                <ThemedText type="smallBold" themeColor="textSecondary">
                  Recent searches
                </ThemedText>
                <Pressable
                  onPress={() => setRecent(clearRecentSearches())}
                  hitSlop={10}
                  accessibilityLabel="Clear recent searches"
                  style={({ pressed }) => pressed && styles.pressed}>
                  <ThemedText type="small" themeColor="accent">
                    Clear
                  </ThemedText>
                </Pressable>
              </View>
            }
            renderItem={({ item }) => (
              <Pressable
                onPress={() => onPickRecent(item)}
                style={({ pressed }) => [styles.recentRow, pressed && styles.pressed]}>
                <SymbolView
                  name={{ ios: 'clock.arrow.circlepath', android: 'history', web: 'history' }}
                  size={17}
                  tintColor={theme.textSecondary}
                  fallback={<ThemedText themeColor="textSecondary">↺</ThemedText>}
                />
                <ThemedText numberOfLines={1} style={styles.recentText}>
                  {item}
                </ThemedText>
                <Pressable
                  onPress={() => setRecent(forgetSearch(item))}
                  hitSlop={10}
                  accessibilityLabel={`Remove ${item} from recent searches`}
                  style={({ pressed }) => pressed && styles.pressed}>
                  <SymbolView
                    name={{ ios: 'xmark', android: 'close', web: 'close' }}
                    size={14}
                    tintColor={theme.textSecondary}
                    fallback={<ThemedText themeColor="textSecondary">✕</ThemedText>}
                  />
                </Pressable>
              </Pressable>
            )}
          />
        ) : scope === 'artists' ? (
          <FlatList
            data={artists}
            keyExtractor={(item) => item.id}
            style={styles.list}
            contentContainerStyle={{ paddingTop: headerHeight, paddingBottom: listBottomPadding }}
            scrollIndicatorInsets={{ top: headerHeight }}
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
              ) : (
                <SkeletonTrackRows art={ROW_ART_SIZE} />
              )
            }
            renderItem={({ item }) => (
              <ArtistRow
                artist={item}
                // Name and artwork travel with the push so the page can draw
                // its header immediately instead of after the fetch lands.
                onPress={() =>
                  router.push({
                    pathname: '/artist/[id]',
                    params: {
                      id: item.id,
                      name: item.name,
                      thumbnailUrl: item.thumbnailUrl ?? '',
                    },
                  })
                }
              />
            )}
          />
        ) : (
          <FlatList
            data={results}
            keyExtractor={(item) => item.videoId}
            style={styles.list}
            contentContainerStyle={{ paddingTop: headerHeight, paddingBottom: listBottomPadding }}
            scrollIndicatorInsets={{ top: headerHeight }}
            keyboardShouldPersistTaps="handled"
            ItemSeparatorComponent={() => (
              <View style={[styles.separator, { backgroundColor: theme.backgroundSelected }]} />
            )}
            ListEmptyComponent={
              !loading ? (
                <View style={styles.emptyState}>
                  <ThemedText themeColor="textSecondary">
                    {query.trim()
                      ? 'No results yet - try searching'
                      : 'Search to find something to play'}
                  </ThemedText>
                </View>
              ) : (
                <SkeletonTrackRows art={ROW_ART_SIZE} />
              )
            }
            renderItem={({ item, index }) => {
              const isActive = activeTrack?.videoId === item.videoId;
              const duration = formatDuration(item.durationSeconds);
              return (
                <SwipeToQueue track={item}>
                  <Pressable
                    android_ripple={ripple(theme.text + '1F')}
onPress={() => onSelectTrack(item, index, results)}
                    onLongPress={() => setActionsFor(item)}
                    style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
                    {item.thumbnailUrl ? (
                      <Image
                        transition={180}
                        source={{
                          uri: artworkUrl(item.thumbnailUrl, THUMB_ART_PX),
                        }}
                        contentFit="cover"
                        style={styles.thumbnail}
                      />
                    ) : (
                      <View
                        style={[styles.thumbnail, { backgroundColor: theme.backgroundElement }]}
                      />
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
                    <Pressable
                      onPress={() => setActionsFor(item)}
                      hitSlop={10}
                      accessibilityLabel={`More options for ${item.title}`}
                      style={({ pressed }) => pressed && styles.pressed}>
                      <SymbolView
                        name={{ ios: 'ellipsis', android: 'more_horiz', web: 'more_horiz' }}
                        size={18}
                        tintColor={theme.textSecondary}
                        fallback={<ThemedText themeColor="textSecondary">...</ThemedText>}
                      />
                    </Pressable>
                  </Pressable>
                </SwipeToQueue>
              );
            }}
          />
        )}
        {/* Over the list rather than above it. iOS shrinks the tab bar as
            the page scrolls only when a scroll view is the first thing in
            it; with the field above the list it never saw one. Fixed, so
            the field keeps the keyboard as the results change beneath it. */}
        <View
          onLayout={(event) => setHeaderHeight(Math.round(event.nativeEvent.layout.height))}
          style={[styles.fixedHeader, { paddingTop: insets.top, backgroundColor: theme.background }]}>
          <View style={styles.titleRow}>
            <ThemedText style={styles.title}>Search</ThemedText>
            <ProfileButton />
          </View>

          <GlassSurface style={styles.searchBar}>
            <SymbolView
              name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
              size={17}
              tintColor={theme.textSecondary}
              fallback={<ThemedText themeColor="textSecondary">⌕</ThemedText>}
            />
            <TextInput
              maxFontSizeMultiplier={MaxFontScale}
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
              <Pressable onPress={() => setQuery('')} hitSlop={10} accessibilityLabel="Clear search">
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
          </GlassSurface>

          <OfflineBanner />

          <ErrorBanner
            message={displayedError}
            // Only a search that failed can be tried again from here; a song that
            // did not play is retried by playing it.
            onRetry={error && !playbackErrorMessage && typed ? () => runSearch() : undefined}
          />

          {/* One pill rather than two chips. These are two states of one
              choice, not two separate things to switch on, and a single track
              with the answer sitting inside it says that where a pair of
              buttons with a gap between them does not. */}
          <GlassSurface style={styles.scopePill}>
            <View style={styles.scopeTrack}>
              {SCOPES.map((option) => {
                const selected = option.key === scope;
                return (
                  <Pressable
                    key={option.key}
                    onPress={() => onSelectScope(option.key)}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    style={({ pressed }) => [
                      styles.scopeSegment,
                      selected && { backgroundColor: theme.accent },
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
          </GlassSurface>
        </View>
      </SafeAreaView>

      <TrackActionsSheet
        track={actionsFor}
        actions={trackActions}
        onClose={() => setActionsFor(null)}
      />

      <AddToPlaylistSheet
        visible={!!savingToPlaylist}
        track={savingToPlaylist}
        onClose={() => setSavingToPlaylist(null)}
      />

      <MiniPlayer />
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  fixedHeader: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    gap: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingBottom: Spacing.two,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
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
    letterSpacing: -0.8,
    lineHeight: 40,
    fontWeight: '700',
    paddingTop: Spacing.two,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    // A capsule, matching the scope chips below it and the mini player.
    borderRadius: SEARCH_BAR_HEIGHT / 2,
    // Wider than a square-cornered field needed: the content has to clear the
    // curve at each end rather than sitting against it.
    paddingHorizontal: Spacing.three,
    height: SEARCH_BAR_HEIGHT,
    // The glass draws its own rounded material; without this the corners of
    // whatever sits inside it square it off again.
    overflow: 'hidden',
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
  scopePill: {
    borderRadius: 999,
    overflow: 'hidden',
  },
  scopeTrack: {
    flexDirection: 'row',
    // A hair of the glass showing all round the selected segment is what makes
    // it read as sitting inside the track rather than replacing it.
    padding: 3,
  },
  // The padding lives on the pressable, so the whole segment is the tap target
  // rather than just the label, and each takes half the pill so the two are
  // the same size whichever word is longer.
  scopeSegment: {
    flex: 1,
    alignItems: 'center',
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
  recentHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: Spacing.two,
  },
  recentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingVertical: Spacing.two + 2,
  },
  recentText: {
    flex: 1,
    fontSize: 16,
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
});
