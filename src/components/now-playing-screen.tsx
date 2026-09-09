import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { useCallback } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import TrackPlayer, { State, useActiveTrack, usePlaybackState, useProgress } from 'react-native-track-player';

import { SeekBar } from '@/components/seek-bar';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { artworkUrl, FULL_ART_PX, THUMB_ART_PX } from '@/lib/artwork';
import { togglePlayback } from '@/lib/player';

const SKIP_SECONDS = 10;

interface NowPlayingScreenProps {
  visible: boolean;
  onClose: () => void;
}

export function NowPlayingScreen({ visible, onClose }: NowPlayingScreenProps) {
  const theme = useTheme();
  const track = useActiveTrack();
  const progress = useProgress(500);
  const playbackState = usePlaybackState();
  const { width, height } = useWindowDimensions();

  const isPlaying = playbackState.state === State.Playing;
  const isBusy = playbackState.state === State.Buffering || playbackState.state === State.Loading;
  const errorMessage =
    playbackState.state === State.Error ? playbackState.error.message : null;

  // The queue holds a single track, so there is nothing to skip *to*; ±15s is
  // the honest equivalent and is what the controls actually do.
  const skipBy = useCallback(
    (seconds: number) => {
      const target = Math.min(
        Math.max(progress.position + seconds, 0),
        progress.duration || Number.MAX_SAFE_INTEGER
      );
      TrackPlayer.seekTo(target).catch(() => {});
    },
    [progress.position, progress.duration]
  );

  const artSize = Math.min(width - Spacing.four * 2, height * 0.42, 420);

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
        <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right', 'bottom']}>
          <View style={styles.header}>
            <Pressable
              onPress={onClose}
              hitSlop={12}
              accessibilityLabel="Close now playing"
              style={({ pressed }) => pressed && styles.pressed}>
              <SymbolView
                name={{ ios: 'chevron.down', android: 'expand_more', web: 'expand_more' }}
                size={22}
                tintColor={theme.textSecondary}
                fallback={<ThemedText themeColor="textSecondary">▾</ThemedText>}
              />
            </Pressable>
            <ThemedText type="small" themeColor="textSecondary">
              Now Playing
            </ThemedText>
            {/* Keeps the label centred against the close button. */}
            <View style={styles.headerSpacer} />
          </View>

          <View style={styles.artworkArea}>
            {track?.artwork ? (
              <Image
                source={{ uri: artworkUrl(track.artwork as string, FULL_ART_PX) }}
                // The list/mini-bar rendition is already on disk, so it paints
                // immediately and the full-size image (~400KB) fades in over
                // it rather than leaving the screen blank while it downloads.
                placeholder={{ uri: artworkUrl(track.artwork as string, THUMB_ART_PX) }}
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
            <ThemedText type="title" numberOfLines={2} style={styles.trackTitle}>
              {track?.title ?? 'Nothing playing'}
            </ThemedText>
            <ThemedText themeColor="textSecondary" numberOfLines={1}>
              {track?.artist ?? ''}
            </ThemedText>
            {track?.album ? (
              <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                {track.album}
              </ThemedText>
            ) : null}
          </View>

          <SeekBar
            position={progress.position}
            duration={progress.duration}
            buffered={progress.buffered}
            onSeek={(seconds) => TrackPlayer.seekTo(seconds).catch(() => {})}
          />

          <View style={styles.controls}>
            <Pressable
              onPress={() => skipBy(-SKIP_SECONDS)}
              hitSlop={12}
              accessibilityLabel={`Back ${SKIP_SECONDS} seconds`}
              style={({ pressed }) => pressed && styles.pressed}>
              <SymbolView
                name={{ ios: 'gobackward.10', android: 'replay_10', web: 'replay_10' }}
                size={32}
                tintColor={theme.text}
                fallback={<ThemedText type="title">↺</ThemedText>}
              />
            </Pressable>

            <Pressable
              onPress={() => togglePlayback().catch(() => {})}
              accessibilityLabel={isPlaying ? 'Pause' : 'Play'}
              style={({ pressed }) => [
                styles.playButton,
                { backgroundColor: theme.accent },
                pressed && styles.pressed,
              ]}>
              {isBusy ? (
                <ActivityIndicator color={theme.accentText} />
              ) : (
                <SymbolView
                  name={{
                    ios: isPlaying ? 'pause.fill' : 'play.fill',
                    android: isPlaying ? 'pause' : 'play_arrow',
                    web: isPlaying ? 'pause' : 'play_arrow',
                  }}
                  size={30}
                  tintColor={theme.accentText}
                  fallback={
                    <ThemedText type="title" style={{ color: theme.accentText }}>
                      {isPlaying ? '❚❚' : '▶'}
                    </ThemedText>
                  }
                />
              )}
            </Pressable>

            <Pressable
              onPress={() => skipBy(SKIP_SECONDS)}
              hitSlop={12}
              accessibilityLabel={`Forward ${SKIP_SECONDS} seconds`}
              style={({ pressed }) => pressed && styles.pressed}>
              <SymbolView
                name={{ ios: 'goforward.10', android: 'forward_10', web: 'forward_10' }}
                size={32}
                tintColor={theme.text}
                fallback={<ThemedText type="title">↻</ThemedText>}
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
    gap: Spacing.four,
    alignSelf: 'center',
    width: '100%',
    maxWidth: MaxContentWidth,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: Spacing.three,
  },
  headerSpacer: {
    width: 22,
  },
  artworkArea: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  artwork: {
    borderRadius: Spacing.four,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 12 },
    elevation: 12,
  },
  meta: {
    gap: Spacing.one,
  },
  trackTitle: {
    fontSize: 26,
    lineHeight: 32,
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.five,
    paddingBottom: Spacing.three,
  },
  playButton: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.6,
  },
  errorBanner: {
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    marginBottom: Spacing.three,
  },
});
