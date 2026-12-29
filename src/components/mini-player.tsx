import { Image } from 'expo-image';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { State, usePlaybackState, useProgress } from 'react-native-track-player';

import { NativeTabs } from 'expo-router/unstable-native-tabs';

import { GlassSurface, supportsLiquidGlass } from '@/components/glass-surface';
import { NowPlayingScreen } from '@/components/now-playing-screen';
import { FilledIcon } from '@/components/filled-icon';
import { ThemedText } from '@/components/themed-text';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import { ThemeOverride, useTheme } from '@/hooks/use-theme';
import { averageArtworkColor } from '@/lib/artwork-color';
import { playerPalette } from '@/lib/player-palette';
import { lightFeedback } from '@/lib/haptics';
import { openNowPlaying } from '@/lib/now-playing-visibility';
import { artworkUrl, THUMB_ART_PX } from '@/lib/artwork';
import {
  getQueueSnapshot,
  skipToNextTrack,
  skipToPreviousTrack,
  subscribeToQueue,
  togglePlayback,
  trustedDuration,
} from '@/lib/player';

/**
 * Whether the tabs carry the mini player docked in the tab bar, as Apple
 * Music does on iOS 26 and later: the system's own bottom accessory, glass
 * and all, which shrinks into the bar alongside it on scroll. Everywhere else
 * - Android, older iOS, and the pushed pages that cover the tab bar - it is
 * the floating bar below.
 */
export const DOCKED_MINI_PLAYER = Platform.OS === 'ios' && supportsLiquidGlass;

const MINI_ART_SIZE = 44;
export const MINI_PLAYER_HEIGHT = MINI_ART_SIZE + Spacing.two * 2;
/** Breathing room between the mini player and whatever is under it. */
export const MINI_PLAYER_GAP = 8;

/**
 * How far, or how fast, the bar has to be swiped to change track. A fixed
 * distance rather than a share of the width: the bar is the same small target
 * on every screen size, and the thumb travels the same short way across it.
 */
const SWIPE_DISTANCE = 56;
const SWIPE_VELOCITY = 500;
/** How much of a swipe survives when there is no track that way to go to. */
const END_RESISTANCE = 0.2;
/** How far the title slides out before the next one slides in. */
const SWIPE_TRAVEL = 120;

/**
 * Space at the bottom of a screen that the tab bar covers.
 *
 * On iOS the tab bar belongs to a UITabBarController, and UIKit already
 * reports its height (plus the home indicator) in a tab screen's safe area
 * inset - so adding BottomTabInset as well counted the tab bar twice and
 * pushed the mini player far above it. Android's tab bar is an ordinary view
 * that the inset knows nothing about, so there it still has to be added.
 * `hasTabBar` is false on pushed pages, which cover the tab bar entirely.
 */
export function useTabClearance(hasTabBar = true): number {
  const insets = useSafeAreaInsets();
  return insets.bottom + (hasTabBar && Platform.OS === 'android' ? BottomTabInset : 0);
}

/** Padding a scrollable needs so its last row clears the bar and tab bar. */
export function useListBottomPadding(hasTabBar = true): number {
  const clearance = useTabClearance(hasTabBar);
  const queue = useSyncExternalStore(subscribeToQueue, getQueueSnapshot, getQueueSnapshot);
  // Docked, the bar is part of the tab bar and UIKit counts it in the inset.
  const active = !!queue.tracks[queue.index] && !(DOCKED_MINI_PLAYER && hasTabBar);
  return clearance + (active ? MINI_PLAYER_HEIGHT + MINI_PLAYER_GAP * 2 : MINI_PLAYER_GAP);
}

/**
 * The now playing bar, plus the full screen player it opens. Rendered per
 * screen rather than once at the root: the amount of space the tab bar takes
 * differs between a tab and a pushed page, and only the screen itself knows
 * which it is.
 */
export function MiniPlayer({ hasTabBar = true }: { hasTabBar?: boolean }) {
  const baseTheme = useTheme();
  const clearance = useTabClearance(hasTabBar);
  const [playerVisible, setPlayerVisible] = useState(false);
  const playbackState = usePlaybackState();
  const isPlaying = playbackState.state === State.Playing;
  // Derived from the queue rather than set when a row is tapped: auto-advance
  // at the end of a track and the remote/Dynamic Island skip buttons change
  // the track without going through any screen, and the mini player was left
  // showing whatever was last tapped.
  const queue = useSyncExternalStore(subscribeToQueue, getQueueSnapshot, getQueueSnapshot);
  const track = queue.tracks[queue.index] ?? null;
  const isBusy =
    queue.resolving ||
    playbackState.state === State.Buffering ||
    playbackState.state === State.Loading;

  /** How far the title has been swiped sideways, in points. */
  const swipeX = useSharedValue(0);
  const skip = useCallback((forward: boolean) => {
    lightFeedback();
    (forward ? skipToNextTrack() : skipToPreviousTrack()).catch(() => {});
  }, []);

  // Swiping across the bar to change track, the same gesture the artwork takes
  // in the full player. It only claims a drag that is clearly sideways, so a
  // tap still opens the player and a vertical scroll still reaches the list.
  const hasNext = queue.hasNext;
  const hasPrevious = queue.hasPrevious;
  const trackSwipe = Gesture.Pan()
    .activeOffsetX([-12, 12])
    .failOffsetY([-12, 12])
    .onUpdate((event) => {
      const forward = event.translationX < 0;
      const allowed = forward ? hasNext : hasPrevious;
      swipeX.set(allowed ? event.translationX : event.translationX * END_RESISTANCE);
    })
    .onEnd((event) => {
      const forward = event.translationX < 0;
      const allowed = forward ? hasNext : hasPrevious;
      const decisive =
        Math.abs(event.translationX) > SWIPE_DISTANCE ||
        Math.abs(event.velocityX) > SWIPE_VELOCITY;
      if (!allowed || !decisive) {
        swipeX.set(withSpring(0, { damping: 22, stiffness: 240 }));
        return;
      }
      runOnJS(skip)(forward);
      // Out the way it was going, then back in from the far side, so the change
      // reads as one song replacing another.
      swipeX.set(
        withTiming(forward ? -SWIPE_TRAVEL : SWIPE_TRAVEL, { duration: 140 }, (done?: boolean) => {
          if (!done) return;
          swipeX.set(forward ? SWIPE_TRAVEL : -SWIPE_TRAVEL);
          swipeX.set(withTiming(0, { duration: 200 }));
        })
      );
    });

  const trackStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: swipeX.value }],
    opacity: 1 - Math.min(Math.abs(swipeX.value) / SWIPE_TRAVEL, 1) * 0.6,
  }));

  // Android has no glass to pick up the page's colours, and a flat grey bar in
  // its place. It takes the cover's own colour instead, as the player it opens.
  const cover = artworkUrl(track?.thumbnailUrl, THUMB_ART_PX);
  const [tintFor, setTintFor] = useState<{ cover: string; colour: string | null } | null>(null);
  useEffect(() => {
    if (Platform.OS !== 'android' || !cover) return;
    let cancelled = false;
    averageArtworkColor(cover).then((colour) => {
      if (!cancelled) setTintFor({ cover, colour });
    });
    return () => {
      cancelled = true;
    };
  }, [cover]);
  const colour = tintFor?.cover === cover ? tintFor?.colour : null;
  const palette = useMemo(() => (colour ? playerPalette(colour) : null), [colour]);
  const theme = palette ?? baseTheme;

  if (!track || (DOCKED_MINI_PLAYER && hasTabBar)) return null;

  return (
    <>
      <View style={[styles.wrap, { bottom: clearance + MINI_PLAYER_GAP }]}>
        <ThemeOverride value={theme}>
        <GlassSurface style={styles.bar} tintColor={palette?.background}>
          <GestureDetector gesture={trackSwipe}>
            <View collapsable={false}>
              <Pressable
                onPress={() => setPlayerVisible(true)}
                accessibilityLabel="Open now playing"
                accessibilityHint="Swipe left or right to change track"
                style={({ pressed }) => [styles.inner, pressed && styles.pressed]}>
                <Animated.View style={[styles.track, trackStyle]}>
                  {track.thumbnailUrl ? (
                    <Image
                      source={{ uri: artworkUrl(track.thumbnailUrl, THUMB_ART_PX) }}
                      // The bar keeps one image view across every track that plays, so
                      // without this a slow or failed load leaves the last track's
                      // artwork showing beside the new track's name.
                      recyclingKey={track.videoId}
                      contentFit="cover"
                      style={styles.art}
                    />
                  ) : (
                    <View style={[styles.art, { backgroundColor: theme.backgroundSelected }]} />
                  )}
                  <View style={styles.text}>
                    <ThemedText numberOfLines={1} style={styles.title}>
                      {track.title}
                    </ThemedText>
                    <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                      {track.artist}
                    </ThemedText>
                  </View>
                </Animated.View>
                <Pressable
                  onPress={() => {
                    lightFeedback();
                    togglePlayback().catch(() => {});
                  }}
                  hitSlop={12}
                  accessibilityLabel={isPlaying ? 'Pause' : 'Play'}
                  style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
                  {isBusy ? (
                    <ActivityIndicator size="small" color={theme.text} />
                  ) : (
                    <FilledIcon
                      name={isPlaying ? 'pause' : 'play'}
                      size={24}
                      color={theme.text}
                    />
                  )}
                </Pressable>
                <Pressable
                  onPress={() => {
                    lightFeedback();
                    skipToNextTrack().catch(() => {});
                  }}
                  disabled={!queue.hasNext}
                  hitSlop={8}
                  accessibilityLabel="Next"
                  style={({ pressed }) => [
                    styles.button,
                    styles.nextButton,
                    { opacity: queue.hasNext ? 1 : 0.35 },
                    pressed && styles.pressed,
                  ]}>
                  <FilledIcon name="next" size={24} color={theme.text} />
                </Pressable>
              </Pressable>
            </View>
          </GestureDetector>
          <MiniProgress knownDuration={track.durationSeconds} />
        </GlassSurface>
        </ThemeOverride>
      </View>

      <NowPlayingScreen visible={playerVisible} onClose={() => setPlayerVisible(false)} />
    </>
  );
}

/**
 * The mini player docked in the tab bar (iOS 26+). The system draws the glass
 * capsule around it; this is only what goes inside.
 *
 * Rendered twice by iOS, once per placement: "regular" above the full tab bar
 * and "inline" squeezed in beside the shrunk one. Holds no state of its own
 * for that reason - opening the player goes through a shared store.
 */
export function DockedMiniPlayer() {
  const theme = useTheme();
  const placement = NativeTabs.BottomAccessory.usePlacement();
  const inline = placement === 'inline';
  const playbackState = usePlaybackState();
  const isPlaying = playbackState.state === State.Playing;
  const queue = useSyncExternalStore(subscribeToQueue, getQueueSnapshot, getQueueSnapshot);
  const track = queue.tracks[queue.index] ?? null;
  const isBusy =
    queue.resolving ||
    playbackState.state === State.Buffering ||
    playbackState.state === State.Loading;
  if (!track) return null;
  const art = inline ? 26 : 34;

  return (
    <Pressable
      onPress={openNowPlaying}
      accessibilityLabel="Open now playing"
      style={({ pressed }) => [styles.docked, pressed && styles.pressed]}>
      {track.thumbnailUrl ? (
        <Image
          source={{ uri: artworkUrl(track.thumbnailUrl, THUMB_ART_PX) }}
          recyclingKey={track.videoId}
          contentFit="cover"
          style={{ width: art, height: art, borderRadius: 6 }}
        />
      ) : (
        <View
          style={{ width: art, height: art, borderRadius: 6, backgroundColor: theme.backgroundSelected }}
        />
      )}
      <View style={styles.text}>
        <ThemedText numberOfLines={1} style={styles.dockedTitle}>
          {track.title}
        </ThemedText>
        {inline ? null : (
          <ThemedText type="small" themeColor="textSecondary" numberOfLines={1} style={styles.dockedArtist}>
            {track.artist}
          </ThemedText>
        )}
      </View>
      <Pressable
        onPress={() => {
                    lightFeedback();
                    togglePlayback().catch(() => {});
                  }}
        hitSlop={10}
        accessibilityLabel={isPlaying ? 'Pause' : 'Play'}
        style={({ pressed }) => [styles.dockedButton, pressed && styles.pressed]}>
        {isBusy ? (
          <ActivityIndicator size="small" color={theme.text} />
        ) : (
          <FilledIcon
            name={isPlaying ? 'pause' : 'play'}
            size={inline ? 18 : 22}
            color={theme.text}
          />
        )}
      </Pressable>
      {inline ? null : (
        <Pressable
          onPress={() => {
            lightFeedback();
            skipToNextTrack().catch(() => {});
          }}
          disabled={!queue.hasNext}
          hitSlop={10}
          accessibilityLabel="Next"
          style={({ pressed }) => [
            styles.dockedButton,
            { opacity: queue.hasNext ? 1 : 0.35 },
            pressed && styles.pressed,
          ]}>
          <FilledIcon name="next" size={22} color={theme.text} />
        </Pressable>
      )}
    </Pressable>
  );
}

/**
 * How far into the song, as a hairline along the bottom of the bar.
 *
 * Its own component so the once-a-second tick re-renders this line and nothing
 * else. The length is the one the full player believes, not the player's raw
 * reading, which puts a downloaded song at twice its length.
 */
function MiniProgress({ knownDuration }: { knownDuration?: number }) {
  const theme = useTheme();
  const progress = useProgress(1000);
  const queue = useSyncExternalStore(subscribeToQueue, getQueueSnapshot, getQueueSnapshot);
  // Nothing is loaded into the player on a cold start, so the restored
  // position stands in until the first play, as it does in the full player.
  const loaded = progress.duration > 0;
  const duration = loaded
    ? trustedDuration(progress.duration, knownDuration)
    : (knownDuration ?? 0);
  const position = loaded ? progress.position : queue.pendingPositionSec;
  const ratio = duration > 0 ? Math.min(Math.max(position / duration, 0), 1) : 0;

  return (
    <View
      pointerEvents="none"
      style={[styles.progressTrack, { backgroundColor: theme.backgroundSelected }]}>
      <View
        style={[styles.progressFill, { width: `${ratio * 100}%`, backgroundColor: theme.accent }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    paddingHorizontal: Spacing.three,
    alignItems: 'center',
  },
  bar: {
    width: '100%',
    maxWidth: MaxContentWidth,
    // A capsule rather than a rounded rectangle. Half the bar's own height, so
    // it stays a true capsule if the artwork size ever changes.
    borderRadius: MINI_PLAYER_HEIGHT / 2,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  inner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    padding: Spacing.two,
  },
  track: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
  },
  art: {
    width: MINI_ART_SIZE,
    height: MINI_ART_SIZE,
    // Circular, which is what a capsule wants at its ends: with the bar's
    // padding either side, the artwork ends up concentric with the capsule's
    // own arc instead of having its corners clipped by it.
    borderRadius: MINI_ART_SIZE / 2,
  },
  text: {
    flex: 1,
    gap: 1,
  },
  title: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '500',
  },
  button: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Closer to play than the bar's own spacing, so the two read as a pair.
  nextButton: {
    marginLeft: -Spacing.two,
  },
  pressed: {
    opacity: 0.6,
  },
  docked: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two + 2,
    paddingHorizontal: Spacing.three - 2,
  },
  dockedTitle: {
    fontSize: 15,
    lineHeight: 19,
    fontWeight: '600',
  },
  dockedArtist: {
    fontSize: 13,
    lineHeight: 16,
  },
  dockedButton: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Inset by the capsule's radius at each end, so the line runs along the flat
  // part of the bar instead of being clipped away by its curves.
  progressTrack: {
    position: 'absolute',
    left: MINI_PLAYER_HEIGHT / 2,
    right: MINI_PLAYER_HEIGHT / 2,
    bottom: 3,
    height: 2,
    borderRadius: 1,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
  },
});
