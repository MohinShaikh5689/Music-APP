import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from 'react';
import { Dimensions, Pressable, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  measure,
  runOnJS,
  scrollTo,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useFrameCallback,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated';

import { ProgressRing } from '@/components/progress-ring';
import { SwipeToQueue } from '@/components/swipe-to-queue';
import { ThemedText } from '@/components/themed-text';
import { MATERIAL, ripple } from '@/lib/ripple';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { artworkUrl, THUMB_ART_PX } from '@/lib/artwork';
import { formatDuration } from '@/lib/format-duration';
import { selectionFeedback, tapFeedback } from '@/lib/haptics';
import type { TrackSummary } from '@/lib/music';

const ART = 52;
const NARROW = Dimensions.get('window').width < 380;
/** Every row is this tall, which is what makes the drag arithmetic possible. */
export const ROW_HEIGHT = ART + Spacing.two * 2;
/** Held this long before a drag starts, so a tap still plays the song. */
const HOLD_MS = 220;
/** How close to an edge the finger has to be before the list starts moving. */
const EDGE_ZONE = 96;
/** The fastest the list scrolls itself, in points per frame. */
const MAX_SCROLL_STEP = 14;

interface DraggableTrackListProps {
  tracks: TrackSummary[];
  onPlay: (index: number) => void;
  /**
   * Opens whatever menu the screen wants to offer for one song. Left out where
   * a list has nothing to offer, and then no button is drawn at all.
   */
  onShowActions?: (track: TrackSummary, index: number) => void;
  /** The row that is playing, marked as such. -1 or absent for none. */
  currentIndex?: number;
  /** Songs already on the phone, marked so offline listening is visible at a glance. */
  downloadedIds?: ReadonlySet<string>;
  /** Songs being fetched right now, if any are in this list, each 0 to 1. */
  downloadProgress?: Readonly<Record<string, number>>;
  /**
   * The row to open the list at, so a long queue arrives with the song that is
   * playing under the eye rather than somewhere below a screenful of songs
   * already played. Only read on mount - the list is not to be yanked around
   * under someone who has since scrolled it themselves.
   */
  initialIndex?: number;
  /**
   * Called once a drag settles, with the list in its new order and the move
   * that produced it - the indices matter to a caller tracking a position
   * within the list, such as the queue and the song playing from it.
   */
  onReorder: (tracks: TrackSummary[], from: number, to: number) => void;
  /**
   * False while the list is showing only some of its songs: a drag among the
   * visible ones would land a song somewhere relative to ones that are hidden.
   */
  reorderable?: boolean;
  /**
   * Swipe a row right to play it next, left to add it to the queue. Off for
   * the queue itself, where both would only move a song within the list.
   */
  swipeToQueue?: boolean;
  /** With no connection, songs that are not on the phone are dimmed - they cannot play. */
  offline?: boolean;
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
 * Carrying a row to either edge scrolls the list, so a song can be moved
 * further than one screenful without being put down. The list's own scrolling
 * is off for the duration, which leaves the drag as the only thing moving it.
 */
export function DraggableTrackList({
  tracks,
  onPlay,
  onShowActions,
  currentIndex = -1,
  downloadedIds,
  downloadProgress,
  initialIndex,
  onReorder,
  ListHeaderComponent,
  ListEmptyComponent,
  contentContainerStyle,
  refreshing,
  onRefresh,
  reorderable = true,
  swipeToQueue = false,
  offline = false,
}: DraggableTrackListProps) {
  const theme = useTheme();
  const listRef = useAnimatedRef<Animated.FlatList<TrackSummary>>();
  // Read once: a later change is a track change, and re-opening the list is
  // what re-centres it, not the song moving on while someone is reading it.
  const [openAt] = useState(() =>
    initialIndex != null && initialIndex > 0 && initialIndex < tracks.length ? initialIndex : 0
  );
  /** The row being carried, or -1. */
  const fromIndex = useSharedValue(-1);
  /** How far the finger has moved since the row was picked up, in points. */
  const dragY = useSharedValue(0);
  /**
   * How far the row has travelled through the list: the finger's movement plus
   * anything the list has scrolled underneath it. Written outright rather than
   * derived from the parts, so the row's own position and the slot it is
   * heading for are always the same number.
   */
  const carried = useSharedValue(0);
  /**
   * Live scroll position, kept on the UI thread so a drag can read it. Seeded
   * from the row the list opens at: the initial offset is applied natively
   * without an onScroll to report it, and a drag that started from a stale 0
   * would snap the list back to the top the moment it auto-scrolled.
   */
  const scrollOffset = useSharedValue(openAt * ROW_HEIGHT);
  /** Where the list was scrolled to when the row was picked up. */
  const scrollAtStart = useSharedValue(0);
  /** The slot the carried row is currently over, so each crossing ticks once. */
  const slot = useSharedValue(-1);
  /** The finger's position on screen, for deciding when to scroll the list. */
  const fingerY = useSharedValue(0);
  const contentHeight = useSharedValue(0);
  // Mirrored into React state only to stop the list scrolling mid-drag.
  const [dragging, setDragging] = useState(false);
  const count = tracks.length;
  /**
   * The same number on the UI thread, so the gestures need not close over it.
   * A gesture that captured the count had to be rebuilt whenever the list
   * changed, and rebuilding one per row on every render is what made a long
   * playlist scroll badly.
   */
  const countValue = useSharedValue(count);
  // After the render, not during it: Reanimated warns on a write mid-render.
  useEffect(() => {
    countValue.set(count);
  }, [count, countValue]);
  /**
   * Likewise the songs themselves, so committing a move reads the latest list
   * without the commit itself having to change when the list does - which
   * would take every gesture with it.
   */
  const tracksRef = useRef(tracks);
  useEffect(() => {
    tracksRef.current = tracks;
  }, [tracks]);

  const onScroll = useAnimatedScrollHandler((event) => {
    scrollOffset.set(event.contentOffset.y);
  });

  /**
   * A tick for every slot the carried row passes over, so the reorder is felt
   * as it happens rather than only seen. Lighter than the one for picking the
   * row up: that one is announcing that the touch now means something else,
   * this is just counting. Called from the gesture and from the auto-scroll,
   * because the row moves through the list under either of them.
   */
  const noteSlot = useCallback(() => {
    'worklet';
    const from = fromIndex.get();
    if (from < 0) return;
    const over = Math.min(
      countValue.get() - 1,
      Math.max(0, from + Math.round(carried.get() / ROW_HEIGHT))
    );
    if (over === slot.get()) return;
    slot.set(over);
    runOnJS(selectionFeedback)();
  }, [fromIndex, carried, slot, countValue]);

  const autoScroll = useFrameCallback(() => {
    if (fromIndex.get() < 0) return;
    const box = measure(listRef);
    if (!box) return;

    const top = box.pageY;
    const bottom = top + box.height;
    // Faster the deeper into the edge the finger is, so easing towards the
    // edge creeps and pushing right up against it moves properly.
    let step = 0;
    if (fingerY.get() < top + EDGE_ZONE) {
      step = -MAX_SCROLL_STEP * Math.min(1, (top + EDGE_ZONE - fingerY.get()) / EDGE_ZONE);
    } else if (fingerY.get() > bottom - EDGE_ZONE) {
      step = MAX_SCROLL_STEP * Math.min(1, (fingerY.get() - (bottom - EDGE_ZONE)) / EDGE_ZONE);
    }
    if (!step) return;

    const furthest = Math.max(0, contentHeight.get() - box.height);
    const next = Math.min(furthest, Math.max(0, scrollOffset.get() + step));
    if (next === scrollOffset.get()) return;
    scrollTo(listRef, 0, next, false);
    // The finger has not moved, but the row has: keep it under the finger and
    // keep the slot it is heading for in step with where it now sits.
    scrollOffset.set(next);
    carried.set(dragY.get() + next - scrollAtStart.get());
    noteSlot();
  }, false);

  // The frame callback only needs to run while something is being carried, and
  // this is already the one hop to the JS thread that a drag makes.
  const setDragActive = useCallback(
    (active: boolean) => {
      setDragging(active);
      autoScroll.setActive(active);
      // Both ends of the drag: one for the row coming up under the finger, one
      // for it being put back down.
      tapFeedback();
    },
    [autoScroll]
  );

  const commit = useCallback(
    (from: number, to: number) => {
      const current = tracksRef.current;
      if (from === to || from < 0 || from >= current.length) return;
      const next = [...current];
      next.splice(to, 0, next.splice(from, 1)[0]);
      onReorder(next, from, to);
    },
    [onReorder]
  );

  /**
   * Everything a row needs to run its own drag, in one object that only
   * changes when it has to.
   *
   * The gestures used to be built here, one per row per render. A gesture is
   * not free to make, and handing a new one to a detector every time makes it
   * tear down and re-attach the native handler - for every visible row, on
   * every frame that anything on the screen changed, a download ticking over
   * included. That was most of the scrolling cost. Each row now builds its own
   * once and keeps it, which it can only do if what it builds from holds
   * still, which is what this is for.
   */
  const drag = useMemo(
    () => ({
      fromIndex,
      dragY,
      carried,
      scrollAtStart,
      scrollOffset,
      slot,
      fingerY,
      countValue,
      noteSlot,
      setDragActive,
      commit,
    }),
    [
      fromIndex,
      dragY,
      carried,
      scrollAtStart,
      scrollOffset,
      slot,
      fingerY,
      countValue,
      noteSlot,
      setDragActive,
      commit,
    ]
  );

  const renderRow = useCallback(
    ({ item, index }: { item: TrackSummary; index: number }) => {
      // Worked out here rather than in the row so that what the row receives
      // is a word and a number. A row handed the whole download store would
      // re-render on every tick of every other song's progress.
      const fraction = downloadProgress?.[item.videoId];
      const download: DownloadMark =
        fraction !== undefined ? 'fetching' : downloadedIds?.has(item.videoId) ? 'saved' : 'none';
      return (
        <Row
          track={item}
          index={index}
          count={count}
          drag={drag}
          onPlay={onPlay}
          onShowActions={onShowActions}
          isCurrent={index === currentIndex}
          download={download}
          downloadProgress={fraction ?? 0}
          reorderable={reorderable}
          swipeToQueue={swipeToQueue}
          dimmed={offline && download !== 'saved'}
          theme={theme}
        />
      );
    },
    [
      count,
      drag,
      onPlay,
      onShowActions,
      currentIndex,
      downloadedIds,
      downloadProgress,
      reorderable,
      swipeToQueue,
      offline,
      theme,
    ]
  );

  return (
    <Animated.FlatList
      ref={listRef}
      data={tracks}
      keyExtractor={(item) => item.videoId}
      scrollEnabled={!dragging}
      initialScrollIndex={openAt || undefined}
      // getItemLayout above means this should not be reachable, but a failure
      // here is a red screen, and landing at the top is only a cosmetic loss.
      onScrollToIndexFailed={() => {}}
      onScroll={onScroll}
      scrollEventThrottle={16}
      style={styles.list}
      contentContainerStyle={contentContainerStyle}
      onContentSizeChange={(_width, height) => contentHeight.set(height)}
      refreshing={refreshing}
      onRefresh={onRefresh}
      ListHeaderComponent={ListHeaderComponent}
      ListEmptyComponent={ListEmptyComponent}
      getItemLayout={(_data, index) => ({
        length: ROW_HEIGHT,
        offset: ROW_HEIGHT * index,
        index,
      })}
      renderItem={renderRow}
      // With every row the same height the list knows exactly where it is, so
      // it can keep far less of the rest mounted. Deliberately without
      // removeClippedSubviews: a carried row travels well outside its own cell,
      // which is exactly what that setting clips away.
      initialNumToRender={12}
      maxToRenderPerBatch={8}
      windowSize={7}
    />
  );
}

/** The shared state of a drag, owned by the list and written by whichever row is carried. */
interface DragContext {
  fromIndex: SharedValue<number>;
  dragY: SharedValue<number>;
  carried: SharedValue<number>;
  scrollAtStart: SharedValue<number>;
  scrollOffset: SharedValue<number>;
  slot: SharedValue<number>;
  fingerY: SharedValue<number>;
  countValue: SharedValue<number>;
  noteSlot: () => void;
  setDragActive: (active: boolean) => void;
  commit: (from: number, to: number) => void;
}

/** What one song's download looks like: nothing, arriving, or here. */
export type DownloadMark = 'none' | 'fetching' | 'saved';

interface RowProps {
  track: TrackSummary;
  index: number;
  count: number;
  drag: DragContext;
  onPlay: (index: number) => void;
  onShowActions?: (track: TrackSummary, index: number) => void;
  isCurrent: boolean;
  download: DownloadMark;
  downloadProgress: number;
  reorderable: boolean;
  swipeToQueue: boolean;
  dimmed: boolean;
  theme: ReturnType<typeof useTheme>;
}

/**
 * One song.
 *
 * Memoised, and that is the whole reason the list scrolls: every row's
 * animated style subscribes to the drag's shared values, so a row that
 * re-renders rebuilds that subscription, and without this every row on screen
 * did so whenever anything above the list changed - a download ticking over,
 * a second of playback. VirtualizedList says as much in its own words when it
 * happens: a large list that is slow to update.
 */
const Row = memo(function Row({
  track,
  index,
  count,
  drag,
  onPlay,
  onShowActions,
  isCurrent,
  download,
  downloadProgress,
  reorderable,
  swipeToQueue,
  dimmed,
  theme,
}: RowProps) {
  const { fromIndex, carried } = drag;

  const gesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(reorderable)
        .activateAfterLongPress(HOLD_MS)
        .onStart((event) => {
          drag.fromIndex.set(index);
          drag.dragY.set(0);
          drag.carried.set(0);
          drag.scrollAtStart.set(drag.scrollOffset.get());
          drag.slot.set(index);
          drag.fingerY.set(event.absoluteY);
          runOnJS(drag.setDragActive)(true);
        })
        .onUpdate((event) => {
          drag.dragY.set(event.translationY);
          drag.carried.set(event.translationY + drag.scrollOffset.get() - drag.scrollAtStart.get());
          drag.fingerY.set(event.absoluteY);
          drag.noteSlot();
        })
        .onEnd(() => {
          const moved = Math.round(drag.carried.get() / ROW_HEIGHT);
          const to = Math.min(drag.countValue.get() - 1, Math.max(0, index + moved));
          runOnJS(drag.commit)(index, to);
        })
        .onFinalize(() => {
          drag.fromIndex.set(-1);
          drag.dragY.set(0);
          drag.carried.set(0);
          drag.slot.set(-1);
          runOnJS(drag.setDragActive)(false);
        }),
    [drag, index, reorderable]
  );

  const style = useAnimatedStyle(() => {
    if (fromIndex.value < 0) return { transform: [{ translateY: 0 }], zIndex: 0, opacity: 1 };

    // The row being carried follows the finger.
    if (fromIndex.value === index) {
      return { transform: [{ translateY: carried.value }], zIndex: 2, opacity: 0.94 };
    }

    // Everything between where it came from and where it is heading steps out
    // of the way by exactly one row.
    const target = Math.min(
      count - 1,
      Math.max(0, fromIndex.value + Math.round(carried.value / ROW_HEIGHT))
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
        {/* Sideways for the queue, held for reordering: the swipe claims only
            a clearly horizontal drag, and the reorder waits for a hold. */}
        <SwipeToQueue track={track} enabled={swipeToQueue}>
          <Pressable
            onPress={() => onPlay(index)}
            android_ripple={ripple(theme.text + '1F')}
            style={({ pressed }) => [
              styles.row,
              dimmed && styles.dimmed,
              pressed && !MATERIAL && styles.pressed,
            ]}>
            <Image
              transition={180}
              source={{ uri: artworkUrl(track.thumbnailUrl, THUMB_ART_PX) }}
              contentFit="cover"
              style={[styles.art, { backgroundColor: theme.backgroundElement }]}
            />
            <View style={styles.text}>
              {/* In front of the name rather than off at the end of the row:
                  whether a song will play with no signal belongs with the song,
                  and the end of the row already carries its length. */}
              <View style={styles.titleLine}>
                {download === 'fetching' ? (
                  <ProgressRing
                    fraction={downloadProgress}
                    size={13}
                    thickness={1.5}
                    colour={theme.accent}
                    trackColour={theme.accent + '33'}
                  />
                ) : download === 'saved' ? (
                  <SymbolView
                    name={{
                      ios: 'arrow.down.circle.fill',
                      android: 'download_done',
                      web: 'download_done',
                    }}
                    size={13}
                    tintColor={theme.accent}
                    fallback={<ThemedText style={{ color: theme.accent }}>↓</ThemedText>}
                  />
                ) : null}
                <ThemedText
                  numberOfLines={1}
                  style={styles.title}
                  themeColor={isCurrent ? 'accent' : 'text'}>
                  {track.title}
                </ThemedText>
              </View>
              <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                {track.artist}
              </ThemedText>
            </View>
            {isCurrent && (
              <SymbolView
                name={{ ios: 'speaker.wave.2.fill', android: 'volume_up', web: 'volume_up' }}
                size={16}
                tintColor={theme.accent}
                fallback={<ThemedText style={{ color: theme.accent }}>▶</ThemedText>}
              />
            )}
            {/* Left out on a small phone when the row also carries a grip and a
                menu: between the three, the song's own name was cut short. */}
            {!(reorderable && NARROW) && formatDuration(track.durationSeconds) ? (
              <ThemedText type="small" themeColor="textSecondary">
                {formatDuration(track.durationSeconds)}
              </ThemedText>
            ) : null}
            {/* Nothing else on the row says it can be moved, and a gesture that
                has to be held is the one kind nobody discovers by accident. The
                grip is the sign everyone already reads as "drag me"; it is not a
                button, because the hold works anywhere on the row and pressing
                only the handle would make the row harder to move, not easier. */}
            {reorderable && (
              <SymbolView
                name={{ ios: 'line.3.horizontal', android: 'drag_handle', web: 'drag_handle' }}
                size={18}
                tintColor={theme.textSecondary}
                fallback={<ThemedText themeColor="textSecondary">≡</ThemedText>}
              />
            )}
            {/* A menu rather than the remove button that used to sit here: this
                is next to the row you tap to play a song, and a mistaken tap
                should not be able to take the song away. */}
            {onShowActions && (
            <Pressable
              onPress={() => onShowActions(track, index)}
              hitSlop={10}
              accessibilityLabel={`More options for ${track.title}`}
              style={({ pressed }) => pressed && styles.pressed}>
              <SymbolView
                name={{ ios: 'ellipsis', android: 'more_horiz', web: 'more_horiz' }}
                size={20}
                tintColor={theme.textSecondary}
                fallback={<ThemedText themeColor="textSecondary">···</ThemedText>}
              />
            </Pressable>
            )}
          </Pressable>
        </SwipeToQueue>
      </Animated.View>
    </GestureDetector>
  );
});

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
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
  },
  title: {
    // Shrinks rather than pushing the mark off the row on a long title.
    flexShrink: 1,
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.6,
  },
  dimmed: {
    opacity: 0.4,
  },
});
