import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import TrackPlayer, {
  State,
  useActiveTrack,
  usePlaybackState,
  useProgress,
} from 'react-native-track-player';

import { ArtworkBackdrop } from '@/components/artwork-backdrop';
import { Slider } from '@/components/slider';
import { AddToPlaylistSheet } from '@/components/add-to-playlist-sheet';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { artworkUrl, FULL_ART_PX, THUMB_ART_PX } from '@/lib/artwork';
import { formatDuration } from '@/lib/format-duration';
import { activeLineIndex } from '@/lib/lyrics';
import { fetchLyrics, type Lyrics } from '@/lib/music';
import {
  getQueueSnapshot,
  playQueueIndex,
  skipToNextTrack,
  skipToPreviousTrack,
  subscribeToQueue,
  togglePlayback,
} from '@/lib/player';

type PanelMode = 'artwork' | 'lyrics' | 'queue';

interface NowPlayingScreenProps {
  visible: boolean;
  onClose: () => void;
}

export function NowPlayingScreen({ visible, onClose }: NowPlayingScreenProps) {
  const theme = useTheme();
  const track = useActiveTrack();
  const progress = useProgress(250);
  const playbackState = usePlaybackState();
  const { width, height } = useWindowDimensions();
  const queue = useSyncExternalStore(subscribeToQueue, getQueueSnapshot, getQueueSnapshot);

  const [mode, setMode] = useState<PanelMode>('artwork');
  const [addingToPlaylist, setAddingToPlaylist] = useState(false);
  // The player's own track carries only what the lock screen needs; the queue
  // holds the full record, which is what a playlist row is made of.
  const queuedTrack = queue.tracks[queue.index] ?? null;
  // Keyed by video id rather than cleared in an effect, so lyrics from the
  // previous track can never be shown against the current one and every
  // setState happens in an async callback.
  const [lyricsFor, setLyricsFor] = useState<{ videoId: string; lyrics: Lyrics | null } | null>(
    null
  );
  const [scrubRatio, setScrubRatio] = useState<number | null>(null);
  const [volume, setVolume] = useState(1);
  const lastSentVolume = useRef(1);
  const lyricsScrollRef = useRef<ScrollView>(null);
  const lineOffsets = useRef<number[]>([]);

  const isPlaying = playbackState.state === State.Playing;
  const isBusy = playbackState.state === State.Buffering || playbackState.state === State.Loading;
  const errorMessage = playbackState.state === State.Error ? playbackState.error.message : null;

  const videoId = track?.videoId as string | undefined;
  const lyrics = lyricsFor && lyricsFor.videoId === videoId ? lyricsFor.lyrics : null;
  const lyricsPending = !!videoId && lyricsFor?.videoId !== videoId;

  const title = track?.title;
  const artist = track?.artist;
  const album = track?.album;
  const trackDuration = track?.duration;

  useEffect(() => {
    if (!visible || !videoId) return;
    let cancelled = false;
    fetchLyrics({
      videoId,
      title: title ?? '',
      artist: artist ?? '',
      album,
      durationSeconds: trackDuration,
    })
      .then((result) => {
        if (!cancelled) setLyricsFor({ videoId, lyrics: result });
      })
      .catch(() => {
        if (!cancelled) setLyricsFor({ videoId, lyrics: null });
      });
    return () => {
      cancelled = true;
    };
  }, [visible, videoId, title, artist, album, trackDuration]);

  const syncedLines = lyrics?.lines;
  const activeLine = syncedLines ? activeLineIndex(syncedLines, progress.position) : -1;
  const showLyrics = mode === 'lyrics' && !!lyrics;
  const showQueue = mode === 'queue';
  const compact = showLyrics || showQueue;

  // Keep the current line in view. Offsets are captured per line on layout, so
  // this works with wrapped lines of differing heights.
  useEffect(() => {
    if (!showLyrics || activeLine < 0) return;
    const offset = lineOffsets.current[activeLine];
    if (offset == null) return;
    lyricsScrollRef.current?.scrollTo({ y: Math.max(offset - 140, 0), animated: true });
  }, [showLyrics, activeLine]);

  useEffect(() => {
    if (!visible) return;
    TrackPlayer.getVolume()
      .then((current) => {
        setVolume(current);
        lastSentVolume.current = current;
      })
      .catch(() => {});
  }, [visible]);

  // Applied straight to the player while dragging, without touching React
  // state: the Slider already tracks the finger internally, so re-rendering
  // this screen on every move only made the drag stutter.
  const onVolumeDrag = useCallback((ratio: number | null) => {
    if (ratio == null) return;
    if (Math.abs(ratio - lastSentVolume.current) < 0.01) return;
    lastSentVolume.current = ratio;
    TrackPlayer.setVolume(ratio).catch(() => {});
  }, []);

  const onVolumeComplete = useCallback((ratio: number) => {
    lastSentVolume.current = ratio;
    setVolume(ratio);
    TrackPlayer.setVolume(ratio).catch(() => {});
  }, []);

  const onSeekComplete = useCallback(
    (ratio: number) => {
      TrackPlayer.seekTo(ratio * progress.duration).catch(() => {});
    },
    [progress.duration]
  );

  const artSize = Math.min(width - Spacing.four * 2, height * 0.34, 320);
  const fullArt = artworkUrl(track?.artwork as string | undefined, FULL_ART_PX);
  const thumbArt = artworkUrl(track?.artwork as string | undefined, THUMB_ART_PX);

  const shownPosition = scrubRatio != null ? scrubRatio * progress.duration : progress.position;
  const remaining = Math.max(progress.duration - shownPosition, 0);

  const togglePanel = (panel: PanelMode) =>
    setMode((current) => (current === panel ? 'artwork' : panel));

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle={Platform.OS === 'ios' ? 'pageSheet' : 'fullScreen'}
      // Without this UIKit marks the sheet as non-dismissable, so a swipe down
      // rubber-bands back and the screen appears to ignore you. onRequestClose
      // is what receives that gesture; onDismiss covers the older iOS path.
      allowSwipeDismissal
      onRequestClose={onClose}
      onDismiss={onClose}>
      <ThemedView style={styles.container}>
        <ArtworkBackdrop uri={thumbArt} />

        <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right', 'bottom']}>
          <Pressable onPress={onClose} accessibilityLabel="Close now playing" hitSlop={16}>
            <View style={[styles.grabber, { backgroundColor: theme.textSecondary }]} />
          </Pressable>

          {compact && (
            <View style={styles.compactHeader}>
              {thumbArt ? (
                <Image source={{ uri: thumbArt }} contentFit="cover" style={styles.compactArt} />
              ) : (
                <View style={[styles.compactArt, { backgroundColor: theme.backgroundElement }]} />
              )}
              <View style={styles.flexText}>
                <ThemedText numberOfLines={1} style={styles.compactTitle}>
                  {title ?? ''}
                </ThemedText>
                <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                  {artist ?? ''}
                </ThemedText>
              </View>
            </View>
          )}

          {showLyrics ? (
            <Animated.View
              key="lyrics"
              style={styles.panel}
              entering={FadeIn.duration(240)}
              exiting={FadeOut.duration(160)}>
              <ScrollView
                ref={lyricsScrollRef}
                contentContainerStyle={styles.panelContent}
                showsVerticalScrollIndicator={false}>
                {syncedLines ? (
                  syncedLines.map((line, index) => (
                    <Pressable
                      key={`${line.timeSec}-${index}`}
                      onLayout={(event) => {
                        lineOffsets.current[index] = event.nativeEvent.layout.y;
                      }}
                      onPress={() => TrackPlayer.seekTo(line.timeSec).catch(() => {})}>
                      <ThemedText
                        style={[
                          styles.lyricsLine,
                          index === activeLine ? styles.lyricsLineActive : styles.lyricsLineIdle,
                        ]}>
                        {line.text || '♪'}
                      </ThemedText>
                    </Pressable>
                  ))
                ) : (
                  <ThemedText style={styles.lyricsPlain}>{lyrics.text}</ThemedText>
                )}
                {lyrics.source ? (
                  <ThemedText type="small" themeColor="textSecondary" style={styles.lyricsSource}>
                    {lyrics.source}
                    {syncedLines ? '' : ' · not time-synced'}
                  </ThemedText>
                ) : null}
              </ScrollView>
            </Animated.View>
          ) : showQueue ? (
            <Animated.View
              key="queue"
              style={styles.panel}
              entering={FadeIn.duration(240)}
              exiting={FadeOut.duration(160)}>
              <ScrollView
                contentContainerStyle={styles.panelContent}
                showsVerticalScrollIndicator={false}>
                {queue.tracks.length === 0 ? (
                  <ThemedText themeColor="textSecondary">Nothing queued</ThemedText>
                ) : (
                  queue.tracks.map((item, index) => {
                    const isCurrent = index === queue.index;
                    return (
                      <Pressable
                        key={item.videoId}
                        onPress={() => playQueueIndex(index).catch(() => {})}
                        style={({ pressed }) => [styles.queueRow, pressed && styles.pressed]}>
                        <Image
                          source={{ uri: artworkUrl(item.thumbnailUrl, THUMB_ART_PX) }}
                          contentFit="cover"
                          style={styles.queueArt}
                        />
                        <View style={styles.flexText}>
                          <ThemedText
                            numberOfLines={1}
                            style={styles.queueTitle}
                            themeColor={isCurrent ? 'accent' : 'text'}>
                            {item.title}
                          </ThemedText>
                          <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                            {item.artist}
                          </ThemedText>
                        </View>
                        {isCurrent && (
                          <SymbolView
                            name={{
                              ios: 'speaker.wave.2.fill',
                              android: 'volume_up',
                              web: 'volume_up',
                            }}
                            size={16}
                            tintColor={theme.accent}
                            fallback={
                              <ThemedText type="small" style={{ color: theme.accent }}>
                                ▶
                              </ThemedText>
                            }
                          />
                        )}
                      </Pressable>
                    );
                  })
                )}
              </ScrollView>
            </Animated.View>
          ) : (
            <Animated.View
              key="artwork"
              style={styles.panel}
              entering={FadeIn.duration(240)}
              exiting={FadeOut.duration(160)}>
              <View style={styles.artworkArea}>
                {fullArt ? (
                  <Image
                    source={{ uri: fullArt }}
                    // The list/mini-bar rendition is already on disk, so it
                    // paints immediately and the full-size image (~400KB) fades
                    // in over it rather than leaving the screen blank.
                    placeholder={{ uri: thumbArt }}
                    placeholderContentFit="cover"
                    contentFit="cover"
                    transition={200}
                    style={[styles.artwork, { width: artSize, height: artSize }]}
                  />
                ) : (
                  <View
                    style={[
                      styles.artwork,
                      { width: artSize, height: artSize, backgroundColor: theme.backgroundElement },
                    ]}
                  />
                )}
              </View>
              <View style={styles.meta}>
                <ThemedText style={styles.trackTitle} numberOfLines={1}>
                  {title ?? 'Nothing playing'}
                </ThemedText>
                <ThemedText style={styles.trackArtist} themeColor="accent" numberOfLines={1}>
                  {artist ?? ''}
                </ThemedText>
              </View>
            </Animated.View>
          )}

          <View style={styles.progressBlock}>
            <Slider
              value={progress.duration > 0 ? progress.position / progress.duration : 0}
              buffered={progress.duration > 0 ? progress.buffered / progress.duration : 0}
              disabled={progress.duration <= 0}
              onDrag={setScrubRatio}
              onComplete={onSeekComplete}
            />
            <View style={styles.timeRow}>
              <ThemedText type="small" themeColor="textSecondary">
                {formatDuration(shownPosition) ?? '0:00'}
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                -{formatDuration(remaining) ?? '0:00'}
              </ThemedText>
            </View>
          </View>

          <View style={styles.controls}>
            <Pressable
              onPress={() => skipToPreviousTrack().catch(() => {})}
              hitSlop={16}
              accessibilityLabel="Previous"
              style={({ pressed }) => [
                !queue.hasPrevious && styles.controlDisabled,
                pressed && styles.pressed,
              ]}>
              <SymbolView
                name={{ ios: 'backward.fill', android: 'fast_rewind', web: 'fast_rewind' }}
                size={34}
                tintColor={theme.text}
                fallback={<ThemedText style={styles.glyphFallback}>⏮</ThemedText>}
              />
            </Pressable>

            <Pressable
              onPress={() => togglePlayback().catch(() => {})}
              hitSlop={16}
              accessibilityLabel={isPlaying ? 'Pause' : 'Play'}
              style={({ pressed }) => [styles.playButton, pressed && styles.pressed]}>
              {isBusy ? (
                <ActivityIndicator color={theme.text} />
              ) : (
                <SymbolView
                  name={{
                    ios: isPlaying ? 'pause.fill' : 'play.fill',
                    android: isPlaying ? 'pause' : 'play_arrow',
                    web: isPlaying ? 'pause' : 'play_arrow',
                  }}
                  size={52}
                  tintColor={theme.text}
                  fallback={
                    <ThemedText style={styles.glyphFallback}>{isPlaying ? '❚❚' : '▶'}</ThemedText>
                  }
                />
              )}
            </Pressable>

            <Pressable
              onPress={() => skipToNextTrack().catch(() => {})}
              hitSlop={16}
              accessibilityLabel="Next"
              style={({ pressed }) => [
                !queue.hasNext && styles.controlDisabled,
                pressed && styles.pressed,
              ]}>
              <SymbolView
                name={{ ios: 'forward.fill', android: 'fast_forward', web: 'fast_forward' }}
                size={34}
                tintColor={theme.text}
                fallback={<ThemedText style={styles.glyphFallback}>⏭</ThemedText>}
              />
            </Pressable>
          </View>

          {/* Player volume, not system volume: TrackPlayer.setVolume maps to
              AVPlayer.volume, a gain on our own output. It does not move the
              iOS volume HUD, and the hardware buttons stay independent of it. */}
          <View style={styles.volumeRow}>
            <SymbolView
              name={{ ios: 'speaker.fill', android: 'volume_mute', web: 'volume_mute' }}
              size={14}
              tintColor={theme.textSecondary}
              fallback={
                <ThemedText type="small" themeColor="textSecondary">
                  🔈
                </ThemedText>
              }
            />
            <View style={styles.volumeSlider}>
              <Slider value={volume} onDrag={onVolumeDrag} onComplete={onVolumeComplete} />
            </View>
            <SymbolView
              name={{ ios: 'speaker.wave.3.fill', android: 'volume_up', web: 'volume_up' }}
              size={14}
              tintColor={theme.textSecondary}
              fallback={
                <ThemedText type="small" themeColor="textSecondary">
                  🔊
                </ThemedText>
              }
            />
          </View>

          {/* Plain glyphs rather than buttons: these switch what the panel above
              shows, they don't perform an action. Lyrics only appears when the
              track has some - neither source has them for plenty of tracks, and
              a dead toggle is worse than no toggle. */}
          <View style={styles.footerRow}>
            <Pressable
              onPress={() => setAddingToPlaylist(true)}
              disabled={!queuedTrack}
              hitSlop={16}
              accessibilityLabel="Add to a playlist"
              style={({ pressed }) => pressed && styles.pressed}>
              <SymbolView
                name={{ ios: 'plus.circle', android: 'playlist_add', web: 'playlist_add' }}
                size={28}
                tintColor={theme.textSecondary}
                fallback={<ThemedText themeColor="textSecondary">＋</ThemedText>}
              />
            </Pressable>

            {lyricsPending ? (
              <ActivityIndicator size="small" color={theme.textSecondary} />
            ) : lyrics ? (
              <Pressable
                onPress={() => togglePanel('lyrics')}
                hitSlop={16}
                accessibilityLabel={showLyrics ? 'Hide lyrics' : 'Show lyrics'}
                style={({ pressed }) => pressed && styles.pressed}>
                <SymbolView
                  name={{ ios: 'quote.bubble.fill', android: 'lyrics', web: 'lyrics' }}
                  size={28}
                  tintColor={showLyrics ? theme.accent : theme.textSecondary}
                  fallback={
                    <ThemedText style={{ color: showLyrics ? theme.accent : theme.textSecondary }}>
                      ❝
                    </ThemedText>
                  }
                />
              </Pressable>
            ) : null}

            <Pressable
              onPress={() => togglePanel('queue')}
              hitSlop={16}
              accessibilityLabel={showQueue ? 'Hide queue' : 'Show queue'}
              style={({ pressed }) => pressed && styles.pressed}>
              <SymbolView
                name={{ ios: 'list.bullet', android: 'queue_music', web: 'queue_music' }}
                size={28}
                tintColor={showQueue ? theme.accent : theme.textSecondary}
                fallback={
                  <ThemedText style={{ color: showQueue ? theme.accent : theme.textSecondary }}>
                    ☰
                  </ThemedText>
                }
              />
            </Pressable>
          </View>

          {errorMessage && (
            <View style={[styles.errorBanner, { backgroundColor: theme.danger + '1A' }]}>
              <ThemedText type="small" style={{ color: theme.danger }}>
                {errorMessage}
              </ThemedText>
            </View>
          )}
        </SafeAreaView>

        <AddToPlaylistSheet
          visible={addingToPlaylist}
          onClose={() => setAddingToPlaylist(false)}
          track={queuedTrack}
        />
      </ThemedView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
    paddingHorizontal: Spacing.four,
    alignSelf: 'center',
    width: '100%',
    maxWidth: MaxContentWidth,
  },
  grabber: {
    alignSelf: 'center',
    width: 36,
    height: 5,
    borderRadius: 2.5,
    opacity: 0.5,
    marginTop: Spacing.two,
  },
  compactHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingTop: Spacing.three,
  },
  compactArt: {
    width: 56,
    height: 56,
    borderRadius: Spacing.one + 2,
  },
  compactTitle: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '700',
  },
  flexText: {
    flex: 1,
    gap: 1,
  },
  panel: {
    flex: 1,
  },
  panelContent: {
    paddingVertical: Spacing.three,
  },
  artworkArea: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  artwork: {
    borderRadius: Spacing.three,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: 14 },
    elevation: 14,
  },
  meta: {
    gap: 2,
    paddingBottom: Spacing.two,
  },
  trackTitle: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '700',
  },
  trackArtist: {
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '500',
  },
  lyricsLine: {
    fontSize: 24,
    lineHeight: 34,
    fontWeight: '700',
    paddingVertical: Spacing.one,
  },
  lyricsLineActive: {
    opacity: 1,
  },
  lyricsLineIdle: {
    opacity: 0.32,
  },
  lyricsPlain: {
    fontSize: 22,
    lineHeight: 32,
    fontWeight: '700',
  },
  lyricsSource: {
    paddingTop: Spacing.four,
  },
  queueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingVertical: Spacing.two,
  },
  queueArt: {
    width: 44,
    height: 44,
    borderRadius: Spacing.one + 2,
  },
  queueTitle: {
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '500',
  },
  progressBlock: {
    paddingTop: Spacing.two,
  },
  timeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: -Spacing.one,
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-evenly',
    paddingVertical: Spacing.three,
  },
  playButton: {
    width: 60,
    height: 60,
    alignItems: 'center',
    justifyContent: 'center',
  },
  glyphFallback: {
    fontSize: 28,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.5,
  },
  controlDisabled: {
    opacity: 0.3,
  },
  volumeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
  },
  volumeSlider: {
    flex: 1,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    // Centred so the pair stays balanced whether or not the track has lyrics.
    justifyContent: 'center',
    gap: Spacing.six,
    minHeight: 44,
    paddingTop: Spacing.two,
    paddingBottom: Spacing.three,
  },
  errorBanner: {
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    marginBottom: Spacing.three,
  },
});
