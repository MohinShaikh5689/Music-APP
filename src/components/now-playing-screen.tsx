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

import { Slider } from '@/components/slider';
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
  skipToNextTrack,
  skipToPreviousTrack,
  subscribeToQueue,
  togglePlayback,
} from '@/lib/player';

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

  const [showLyrics, setShowLyrics] = useState(false);
  // Keyed by video id rather than cleared in an effect, so lyrics from the
  // previous track can never be shown against the current one and every
  // setState happens in an async callback.
  const [lyricsFor, setLyricsFor] = useState<{ videoId: string; lyrics: Lyrics | null } | null>(
    null
  );
  const [scrubRatio, setScrubRatio] = useState<number | null>(null);
  const lyricsScrollRef = useRef<ScrollView>(null);
  const lineOffsets = useRef<number[]>([]);
  const [volume, setVolume] = useState(1);
  const lastSentVolume = useRef(1);
  const { hasPrevious, hasNext } = useSyncExternalStore(
    subscribeToQueue,
    getQueueSnapshot,
    getQueueSnapshot
  );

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

  // Applied continuously while dragging, not just on release - otherwise the
  // bar moves under your finger with no audible change until you let go, which
  // reads as a broken control. Quantised so a drag doesn't fire a bridge call
  // per pixel.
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

  const artSize = Math.min(width - Spacing.four * 2, height * 0.44, 420);
  const fullArt = artworkUrl(track?.artwork as string | undefined, FULL_ART_PX);
  const thumbArt = artworkUrl(track?.artwork as string | undefined, THUMB_ART_PX);

  const shownPosition =
    scrubRatio != null ? scrubRatio * progress.duration : progress.position;
  const remaining = Math.max(progress.duration - shownPosition, 0);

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
        {/* Ambient wash from the artwork, as music players tend to do. The
            scrim is the theme background rather than a fixed dark colour, so
            text stays readable in either theme. */}
        {thumbArt && (
          <>
            <Image
              source={{ uri: thumbArt }}
              blurRadius={64}
              contentFit="cover"
              style={StyleSheet.absoluteFill}
            />
            <View
              style={[StyleSheet.absoluteFill, { backgroundColor: theme.background, opacity: 0.86 }]}
            />
          </>
        )}

        <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right', 'bottom']}>
          <Pressable onPress={onClose} accessibilityLabel="Close now playing" hitSlop={16}>
            <View style={[styles.grabber, { backgroundColor: theme.textSecondary }]} />
          </Pressable>

          {showLyrics && lyrics ? (
            <Animated.View
              key="lyrics"
              style={styles.lyricsArea}
              entering={FadeIn.duration(240)}
              exiting={FadeOut.duration(160)}>
              {/* Compact header while the lyrics have the stage. */}
              <View style={styles.lyricsHeader}>
                {thumbArt ? (
                  <Image source={{ uri: thumbArt }} contentFit="cover" style={styles.lyricsArt} />
                ) : (
                  <View style={[styles.lyricsArt, { backgroundColor: theme.backgroundElement }]} />
                )}
                <View style={styles.rowText}>
                  <ThemedText numberOfLines={1} style={styles.lyricsHeaderTitle}>
                    {track?.title ?? ''}
                  </ThemedText>
                  <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                    {track?.artist ?? ''}
                  </ThemedText>
                </View>
              </View>
              <ScrollView
                ref={lyricsScrollRef}
                style={styles.lyricsScroll}
                contentContainerStyle={styles.lyricsContent}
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
                  <ThemedText style={styles.lyricsText}>{lyrics.text}</ThemedText>
                )}
                {lyrics.source ? (
                  <ThemedText type="small" themeColor="textSecondary" style={styles.lyricsSource}>
                    {lyrics.source}
                    {syncedLines ? '' : ' · not time-synced'}
                  </ThemedText>
                ) : null}
              </ScrollView>
            </Animated.View>
          ) : (
          <Animated.View
            key="artwork"
            style={styles.artworkArea}
            entering={FadeIn.duration(240)}
            exiting={FadeOut.duration(160)}>
            {fullArt ? (
              <Image
                source={{ uri: fullArt }}
                // The list/mini-bar rendition is already on disk, so it paints
                // immediately and the full-size image (~400KB) fades in over
                // it rather than leaving the screen blank while it downloads.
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
          </Animated.View>
          )}

          {!(showLyrics && lyrics) && (
          <View style={styles.meta}>
            <ThemedText style={styles.trackTitle} numberOfLines={1}>
              {track?.title ?? 'Nothing playing'}
            </ThemedText>
            <ThemedText style={styles.trackArtist} themeColor="accent" numberOfLines={1}>
              {track?.artist ?? ''}
            </ThemedText>
          </View>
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
                !hasPrevious && styles.controlDisabled,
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
              style={({ pressed }) => [!hasNext && styles.controlDisabled, pressed && styles.pressed]}>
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
              fallback={<ThemedText type="small" themeColor="textSecondary">🔈</ThemedText>}
            />
            <View style={styles.volumeSlider}>
              <Slider value={volume} onDrag={onVolumeDrag} onComplete={onVolumeComplete} />
            </View>
            <SymbolView
              name={{ ios: 'speaker.wave.3.fill', android: 'volume_up', web: 'volume_up' }}
              size={14}
              tintColor={theme.textSecondary}
              fallback={<ThemedText type="small" themeColor="textSecondary">🔊</ThemedText>}
            />
          </View>

          {/* Only offered when there are lyrics to show: YouTube Music has
              none for plenty of tracks, and a dead button is worse than none.
              They arrive as plain text with no timestamps, so they can be read
              but not highlighted line-by-line against playback. */}
          <View style={styles.footerRow}>
            {lyricsPending ? (
              <ActivityIndicator size="small" color={theme.textSecondary} />
            ) : lyrics ? (
              <Pressable
                onPress={() => setShowLyrics((shown) => !shown)}
                hitSlop={12}
                accessibilityLabel={showLyrics ? 'Hide lyrics' : 'Show lyrics'}
                style={({ pressed }) => [
                  styles.footerButton,
                  { backgroundColor: showLyrics ? theme.accent : theme.backgroundElement },
                  pressed && styles.pressed,
                ]}>
                <SymbolView
                  name={{ ios: 'quote.bubble.fill', android: 'lyrics', web: 'lyrics' }}
                  size={18}
                  tintColor={showLyrics ? theme.accentText : theme.text}
                  fallback={
                    <ThemedText type="small" style={{ color: showLyrics ? theme.accentText : theme.text }}>
                      ❝
                    </ThemedText>
                  }
                />
              </Pressable>
            ) : null}
          </View>

          {errorMessage && (
            <View style={[styles.errorBanner, { backgroundColor: theme.danger + '1A' }]}>
              <ThemedText type="small" style={{ color: theme.danger }}>
                {errorMessage}
              </ThemedText>
            </View>
          )}
        </SafeAreaView>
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
    paddingVertical: Spacing.four,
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
    paddingBottom: Spacing.four,
  },
  volumeSlider: {
    flex: 1,
  },
  rowText: {
    flex: 1,
    gap: 1,
  },
  lyricsArea: {
    flex: 1,
    paddingTop: Spacing.three,
  },
  lyricsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingBottom: Spacing.three,
  },
  lyricsArt: {
    width: 56,
    height: 56,
    borderRadius: Spacing.one + 2,
  },
  lyricsHeaderTitle: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '700',
  },
  lyricsScroll: {
    flex: 1,
  },
  lyricsContent: {
    paddingBottom: Spacing.four,
  },
  lyricsText: {
    fontSize: 22,
    lineHeight: 32,
    fontWeight: '700',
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
  lyricsSource: {
    paddingTop: Spacing.four,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 36,
    paddingBottom: Spacing.two,
  },
  footerButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorBanner: {
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    marginBottom: Spacing.three,
  },
});
