import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { useCallback, useState, type ReactElement } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { artworkUrl, THUMB_ART_PX } from '@/lib/artwork';
import { formatDuration } from '@/lib/format-duration';
import type { TrackSummary } from '@/lib/music';

const ART = 52;
/** Every row is this tall, which is what makes the drag arithmetic possible. */
export const ROW_HEIGHT = ART + Spacing.two * 2;
/** Held this long before a drag starts, so a tap still plays the song. */
const HOLD_MS = 220;

interface DraggableTrackListProps {
  tracks: TrackSummary[];
  onPlay: (index: number) => void;
  onRemove: (videoId: string) => void;
  /** Called with the whole list in its new order, once a drag settles. */
  onReorder: (tracks: TrackSummary[]) => void;
  ListHeaderComponent?: ReactElement;
  ListEmptyComponent?: ReactElement;
  contentContainerStyle?: object;
  refreshing?: boolean;
  onRefresh?: () => void;
}

/**
 * The playlist's songs, reorderable by holding one and dragging it.
 *
 * Written here rather than pulled in: the drag-and-drop list everyone uses is
 * built on an animation API Reanimated 4 removed, so it does not run on this
 * version. What it needs is small anyway, because every row is the same
 * height - a drag is one number, and which row sits where follows from it.
 *
 * The list does not scroll while dragging. Reaching past a screenful means
 * letting go, scrolling, and picking the song up again.
 */
export function DraggableTrackList({
  tracks,
  onPlay,
  onRemove,
  onReorder,
  ListHeaderComponent,
  ListEmptyComponent,
  contentContainerStyle,
  refreshing,
  onRefresh,
}: DraggableTrackListProps) {
  const theme = useTheme();
  /** The row being carried, or -1. */
  const fromIndex = useSharedValue(-1);
  /** How far it has been carried, in points. */
  const dragY = useSharedValue(0);
  // Mirrored into React state only to stop the list scrolling mid-drag.
  const [dragging, setDragging] = useState(false);

  const commit = useCallback(
    (from: number, to: number) => {
      if (from === to || from < 0) return;
      const next = [...tracks];
      next.splice(to, 0, next.splice(from, 1)[0]);
      onReorder(next);
    },
    [tracks, onReorder]
  );

  // Built here rather than in the row: these write to the drag, and a value
  // handed to a component as a prop is not that component's to modify.
  const gestureFor = (index: number) =>
    Gesture.Pan()
      .activateAfterLongPress(HOLD_MS)
      .onStart(() => {
        fromIndex.value = index;
        dragY.value = 0;
        runOnJS(setDragging)(true);
      })
      .onUpdate((event) => {
        dragY.value = event.translationY;
      })
      .onEnd(() => {
        const moved = Math.round(dragY.value / ROW_HEIGHT);
        const to = Math.min(tracks.length - 1, Math.max(0, index + moved));
        runOnJS(commit)(index, to);
      })
      .onFinalize(() => {
        fromIndex.value = -1;
        dragY.value = 0;
        runOnJS(setDragging)(false);
      });

  return (
    <FlatList
      data={tracks}
      keyExtractor={(item) => item.videoId}
      scrollEnabled={!dragging}
      style={styles.list}
      contentContainerStyle={contentContainerStyle}
      refreshing={refreshing}
      onRefresh={onRefresh}
      ListHeaderComponent={ListHeaderComponent}
      ListEmptyComponent={ListEmptyComponent}
      getItemLayout={(_data, index) => ({
        length: ROW_HEIGHT,
        offset: ROW_HEIGHT * index,
        index,
      })}
      renderItem={({ item, index }) => (
        <Row
          track={item}
          index={index}
          count={tracks.length}
          gesture={gestureFor(index)}
          fromIndex={fromIndex}
          dragY={dragY}
          onPlay={onPlay}
          onRemove={onRemove}
          theme={theme}
        />
      )}
    />
  );
}

interface RowProps {
  track: TrackSummary;
  index: number;
  count: number;
  gesture: ReturnType<typeof Gesture.Pan>;
  /** Read only here; the gesture that writes to them lives in the parent. */
  fromIndex: SharedValue<number>;
  dragY: SharedValue<number>;
  onPlay: (index: number) => void;
  onRemove: (videoId: string) => void;
  theme: ReturnType<typeof useTheme>;
}

function Row({
  track,
  index,
  count,
  gesture,
  fromIndex,
  dragY,
  onPlay,
  onRemove,
  theme,
}: RowProps) {
  const style = useAnimatedStyle(() => {
    if (fromIndex.value < 0) return { transform: [{ translateY: 0 }], zIndex: 0, opacity: 1 };

    // The row being carried follows the finger.
    if (fromIndex.value === index) {
      return { transform: [{ translateY: dragY.value }], zIndex: 2, opacity: 0.94 };
    }

    // Everything between where it came from and where it is heading steps out
    // of the way by exactly one row.
    const target = Math.min(
      count - 1,
      Math.max(0, fromIndex.value + Math.round(dragY.value / ROW_HEIGHT))
    );
    const shiftUp = index > fromIndex.value && index <= target;
    const shiftDown = index < fromIndex.value && index >= target;
    const offset = shiftUp ? -ROW_HEIGHT : shiftDown ? ROW_HEIGHT : 0;
    return {
      transform: [{ translateY: withSpring(offset, { damping: 20, stiffness: 220 }) }],
      zIndex: 0,
      opacity: 1,
    };
  });

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View style={style}>
        <Pressable
          onPress={() => onPlay(index)}
          style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
          <Image
            source={{ uri: artworkUrl(track.thumbnailUrl, THUMB_ART_PX) }}
            contentFit="cover"
            style={[styles.art, { backgroundColor: theme.backgroundElement }]}
          />
          <View style={styles.text}>
            <ThemedText numberOfLines={1} style={styles.title}>
              {track.title}
            </ThemedText>
            <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
              {track.artist}
            </ThemedText>
          </View>
          {formatDuration(track.durationSeconds) ? (
            <ThemedText type="small" themeColor="textSecondary">
              {formatDuration(track.durationSeconds)}
            </ThemedText>
          ) : null}
          <Pressable
            onPress={() => onRemove(track.videoId)}
            hitSlop={10}
            accessibilityLabel={`Remove ${track.title}`}
            style={({ pressed }) => pressed && styles.pressed}>
            <SymbolView
              name={{ ios: 'minus.circle', android: 'remove_circle', web: 'remove_circle' }}
              size={20}
              tintColor={theme.textSecondary}
              fallback={<ThemedText themeColor="textSecondary">−</ThemedText>}
            />
          </Pressable>
        </Pressable>
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  list: {
    flex: 1,
  },
  row: {
    height: ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
  },
  art: {
    width: ART,
    height: ART,
    borderRadius: Spacing.one + 2,
  },
  text: {
    flex: 1,
    gap: 1,
  },
  title: {
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '500',
  },
  pressed: {
    opacity: 0.6,
  },
});
