import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { State, usePlaybackState } from 'react-native-track-player';

import { GlassSurface } from '@/components/glass-surface';
import { NowPlayingScreen } from '@/components/now-playing-screen';
import { ThemedText } from '@/components/themed-text';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { artworkUrl, THUMB_ART_PX } from '@/lib/artwork';
import { getQueueSnapshot, subscribeToQueue, togglePlayback } from '@/lib/player';

const MINI_ART_SIZE = 44;
export const MINI_PLAYER_HEIGHT = MINI_ART_SIZE + Spacing.two * 2;
/** Breathing room between the mini player and whatever is under it. */
export const MINI_PLAYER_GAP = 8;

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
  const active = !!queue.tracks[queue.index];
  return clearance + (active ? MINI_PLAYER_HEIGHT + MINI_PLAYER_GAP * 2 : MINI_PLAYER_GAP);
}

/**
 * The now playing bar, plus the full screen player it opens. Rendered per
 * screen rather than once at the root: the amount of space the tab bar takes
 * differs between a tab and a pushed page, and only the screen itself knows
 * which it is.
 */
export function MiniPlayer({ hasTabBar = true }: { hasTabBar?: boolean }) {
  const theme = useTheme();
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

  if (!track) return null;

  return (
    <>
      <View style={[styles.wrap, { bottom: clearance + MINI_PLAYER_GAP }]}>
        <GlassSurface style={styles.bar}>
          <Pressable
            onPress={() => setPlayerVisible(true)}
            accessibilityLabel="Open now playing"
            style={({ pressed }) => [styles.inner, pressed && styles.pressed]}>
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
            <Pressable
              onPress={() => togglePlayback().catch(() => {})}
              hitSlop={12}
              accessibilityLabel={isPlaying ? 'Pause' : 'Play'}
              style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
              {isBusy ? (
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

      <NowPlayingScreen visible={playerVisible} onClose={() => setPlayerVisible(false)} />
    </>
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
  pressed: {
    opacity: 0.6,
  },
});
