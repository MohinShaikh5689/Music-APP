import { Image } from 'expo-image';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  ActivityIndicator,
  Linking,
  Modal,
  StatusBar,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  FadeIn,
  FadeOut,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  State,
  useActiveTrack,
  usePlaybackState,
  useProgress,
} from 'react-native-track-player';

import { ArtworkBackdrop } from '@/components/artwork-backdrop';
import { DraggableTrackList } from '@/components/draggable-track-list';
import { LyricCardSheet, type LyricCardRequest } from '@/components/lyric-card-sheet';
import { KaraokeSheet } from '@/components/karaoke-sheet';
import { SongCardSheet } from '@/components/song-card-sheet';
import { Slider } from '@/components/slider';
import { AddToPlaylistSheet } from '@/components/add-to-playlist-sheet';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { ThemeOverride, useTheme } from '@/hooks/use-theme';
import { averageArtworkColor } from '@/lib/artwork-color';
import { heroFadeColour, playerPalette } from '@/lib/player-palette';
import { artworkUrl, FULL_ART_PX, THUMB_ART_PX } from '@/lib/artwork';
import { formatDuration } from '@/lib/format-duration';
import { lightFeedback, selectionFeedback, tapFeedback } from '@/lib/haptics';
import { activeLineIndex } from '@/lib/lyrics';
import { fetchLyrics, getTrackArtist, type Lyrics, type TrackSummary } from '@/lib/music';
import { SleepTimerSheet } from '@/components/sleep-timer-sheet';
import { TrackActionsSheet, type TrackAction } from '@/components/track-actions-sheet';
import { useAuth } from '@/lib/auth';
import { getLikedSnapshot, subscribeToLikes, toggleLike } from '@/lib/likes';
import { toggleTrackDownload } from '@/lib/toggle-download';
import { getHapticsState, hapticsLabel, subscribeToHaptics } from '@/lib/music-haptics';
import { shareTrack } from '@/lib/share';
import { translateLyrics, type LyricsTranslation } from '@/lib/translate';
import { playbackErrorText } from '@/lib/friendly-error';
import { FilledIcon } from '@/components/filled-icon';
import { useDownloads } from '@/hooks/use-downloads';
import { countIsrcCandidates, tryNextIsrcCandidate } from '@/lib/isrc';
import {
  cycleRepeat,
  getQueueSnapshot,
  playQueueIndex,
  skipToNextTrack,
  removeFromQueue,
  reorderQueue,
  seekTo,
  skipToPreviousTrack,
  subscribeToQueue,
  togglePlayback,
  toggleAutoplayRadio,
  trustedDuration,
  toggleShuffle,
} from '@/lib/player';
import {
  commitSystemVolume,
  getSystemVolume,
  pushSystemVolume,
  subscribeToSystemVolume,
} from '@/lib/system-volume';
import {
  canPickOutput,
  getOutputRoute,
  isPrivateListening,
  showOutputPicker,
  subscribeToOutputRoute,
} from '@/lib/output-route';
import type { OutputKind } from '../../modules/system-volume';

type PanelMode = 'artwork' | 'lyrics' | 'queue';

/** How far above the panel's top edge the current lyric line is parked. */
const LYRICS_LEAD = 140;

/** How far down, or how fast, the player has to be dragged to close it. */
const DISMISS_DISTANCE = 120;
const DISMISS_VELOCITY = 900;
/** How round the sheet's top corners get once it is pulled clear of the edge. */
const SHEET_RADIUS = 28;

/**
 * How far across the screen, or how fast, a swipe has to be to change track.
 * A share of the width rather than a fixed distance, so the gesture asks the
 * same of a phone as it does of a tablet.
 */
const SWIPE_SHARE = 0.22;
const SWIPE_VELOCITY = 500;
/** How much of a swipe survives when there is no track that way to go to. */
const END_RESISTANCE = 0.2;
/** How far the artwork dims as it leaves. */
const SWIPE_DIM = 0.4;

/**
 * Whether to dress this screen as Material rather than as a UIKit sheet.
 *
 * The two platforms disagree about what a player looks like, and following
 * neither of them is what makes an app feel ported. iOS wants a grabber, bare
 * glyphs and size for emphasis; Android wants a top bar, a filled container
 * around the one primary action, tonal containers around the rest, and a
 * ripple when any of them is touched. Only the dressing differs - the layout,
 * the gestures and everything the screen can do are the same on both.
 */
const MATERIAL = Platform.OS === 'android';

/** Pink rather than the player's white accent, so a liked song is unmistakable. */
const LIKED_COLOUR = '#FF4A6B';

/** Below this window height, Android's transport controls take a smaller size. */
const SHORT_SCREEN = 720;
/** And below this width, for the same reason sideways. */
const NARROW_SCREEN = 350;
/** How long the name of a changed mode stays up between the two times. */
const MODE_NOTE_MS = 1800;

/**
 * Material's own touch feedback, which replaces dimming on Android.
 *
 * Borderless for a bare glyph, where the ripple is allowed to spread past the
 * icon because there is no edge for it to respect. Bounded for anything drawn
 * inside a container, so it is clipped to that container's shape instead of
 * washing over it.
 */
const RIPPLE = { color: '#8080807F', borderless: true } as const;
const RIPPLE_BOUNDED = { color: '#8080807F', borderless: false } as const;

interface NowPlayingScreenProps {
  visible: boolean;
  onClose: () => void;
}

/**
 * Roughly how long the sheet takes to slide away, after which it can go.
 *
 * A little longer than the animation rather than exactly it: overrunning costs
 * one idle tree for a fraction of a second, where coming up short snatches the
 * sheet off the screen mid-slide.
 */
const CLOSE_ANIMATION_MS = 400;

/**
 * The player, kept out of the tree until it is opened.
 *
 * Every screen that shows the mini player renders one of these, and the tab
 * screens all stay mounted behind whatever is on top - so a closed player was
 * being rendered five or six times over. That would be affordable if it were
 * static, but the sheet below follows the playback position four times a
 * second, so every copy rebuilt a thousand-line tree that often to move a
 * clock nobody could see. It was the largest thing the app did while
 * apparently sitting still.
 *
 * It stays for a moment after closing so the dismissal still animates instead
 * of the sheet vanishing on the spot.
 */
export function NowPlayingScreen({ visible, onClose }: NowPlayingScreenProps) {
  const [present, setPresent] = useState(visible);

  // Opening is immediate, and said during the render rather than after it, so
  // the sheet is in the tree in time for the Modal to animate it in.
  if (visible && !present) setPresent(true);

  useEffect(() => {
    if (visible) return;
    const timer = setTimeout(() => setPresent(false), CLOSE_ANIMATION_MS);
    return () => clearTimeout(timer);
  }, [visible]);

  if (!present) return null;
  return <CoverThemedPlayer visible={visible} onClose={onClose} />;
}

/** Cover colours already read, so going back to a song is instant. */
const coverColours = new Map<string, string | null>();

/**
 * The player in its cover's colours. The colour is read from the small
 * rendition the mini player has already loaded, and the last cover's colour
 * stays until the new one is in, so a track change shades over rather than
 * flashing through a fallback.
 */
function CoverThemedPlayer({ visible, onClose }: NowPlayingScreenProps) {
  const track = useActiveTrack();
  const queue = useSyncExternalStore(subscribeToQueue, getQueueSnapshot, getQueueSnapshot);
  const source =
    (track?.artwork as string | undefined) ?? queue.tracks[queue.index]?.thumbnailUrl;
  const art = artworkUrl(source, THUMB_ART_PX);
  const [colour, setColour] = useState<string | null>(() =>
    art ? (coverColours.get(art) ?? null) : null
  );

  useEffect(() => {
    if (!art) return;
    let cancelled = false;
    const known = coverColours.get(art);
    (known !== undefined ? Promise.resolve(known) : averageArtworkColor(art)).then((next) => {
      coverColours.set(art, next);
      if (!cancelled && next) setColour(next);
    });
    return () => {
      cancelled = true;
    };
  }, [art]);

  const palette = useMemo(() => playerPalette(colour), [colour]);
  const heroFade = useMemo(() => heroFadeColour(colour), [colour]);
  return (
    <ThemeOverride value={palette}>
      <HeroFade value={heroFade}>
        <PlayerSheet visible={visible} onClose={onClose} />
      </HeroFade>
    </ThemeOverride>
  );
}

/** The colour the full-bleed cover dissolves into; see heroFadeColour. */
const HeroFade = createContext('#2A2A30');

function PlayerSheet({ visible, onClose }: NowPlayingScreenProps) {
  const theme = useTheme();
  const track = useActiveTrack();
  const progress = useProgress(250);
  const downloads = useDownloads();
  /** The line someone held down, waiting to be turned into a picture. */
  const [lyricCard, setLyricCard] = useState<LyricCardRequest | null>(null);
  const [karaokeOpen, setKaraokeOpen] = useState(false);
  const [songCardOpen, setSongCardOpen] = useState(false);
  // Rebuilt only when what is on disk changes, not on every progress tick.
  const downloadedIds = useMemo(() => new Set(Object.keys(downloads.tracks)), [downloads.tracks]);
  const playbackState = usePlaybackState();
  /** "Looping this song", said for a moment as the mode changes. */
  const [modeNote, setModeNote] = useState<string | null>(null);
  const modeNoteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showModeNote = (note: string) => {
    setModeNote(note);
    if (modeNoteTimer.current) clearTimeout(modeNoteTimer.current);
    modeNoteTimer.current = setTimeout(() => setModeNote(null), MODE_NOTE_MS);
  };
  useEffect(
    () => () => {
      if (modeNoteTimer.current) clearTimeout(modeNoteTimer.current);
    },
    []
  );
  const [likeFailedFor, setLikeFailedFor] = useState<string | null>(null);
  const { width, height } = useWindowDimensions();
  const short = MATERIAL && height < SHORT_SCREEN;
  // Five controls share the transport row, so a narrow screen needs the
  // smaller sizes as much as a short one does.
  const tight = MATERIAL && (short || width < NARROW_SCREEN);
  const insets = useSafeAreaInsets();
  const outputRoute = useSyncExternalStore(subscribeToOutputRoute, getOutputRoute, getOutputRoute);
  const queue = useSyncExternalStore(subscribeToQueue, getQueueSnapshot, getQueueSnapshot);
  const liked = useSyncExternalStore(subscribeToLikes, getLikedSnapshot, getLikedSnapshot);
  const haptics = useSyncExternalStore(subscribeToHaptics, getHapticsState, getHapticsState);
  const { session } = useAuth();

  const [mode, setMode] = useState<PanelMode>('artwork');
  const [addingToPlaylist, setAddingToPlaylist] = useState(false);
  const [sleepOpen, setSleepOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // The queue row a menu was opened from. Held with its position, because a
  // queue may hold the same song twice and the title alone cannot say which
  // of them is being removed.
  const [queueRow, setQueueRow] = useState<{ track: TrackSummary; index: number } | null>(null);
  const [showRomaji, setShowRomaji] = useState(false);
  const [showTranslation, setShowTranslation] = useState(false);
  // Keyed by video id, like the lyrics, so one song's translation can never be
  // shown under another's words.
  const [translationFor, setTranslationFor] = useState<{
    videoId: string;
    result: LyricsTranslation | null;
  } | null>(null);
  // The player's own track carries only what the lock screen needs; the queue
  // holds the full record, which is what a playlist row is made of.
  const queuedTrack = queue.tracks[queue.index] ?? null;
  /** How far this song's download has got, or null when none is under way. */
  const downloadShare =
    queuedTrack &&
    (downloads.pending.includes(queuedTrack.videoId) ||
      downloads.active.some((item) => item.videoId === queuedTrack.videoId))
      ? (downloads.progress[queuedTrack.videoId] ?? 0)
      : null;
  // Keyed by video id rather than cleared in an effect, so lyrics from the
  // previous track can never be shown against the current one and every
  // setState happens in an async callback.
  const [lyricsFor, setLyricsFor] = useState<{ videoId: string; lyrics: Lyrics | null } | null>(
    null
  );
  const [scrubRatio, setScrubRatio] = useState<number | null>(null);
  const volume = useSyncExternalStore(subscribeToSystemVolume, getSystemVolume, getSystemVolume);
  /** How far the player has been dragged down, in points. */
  const dragY = useSharedValue(0);
  /** How far the artwork has been swiped sideways, in points. */
  const swipeX = useSharedValue(0);
  const lyricsScrollRef = useRef<ScrollView>(null);
  const lineOffsets = useRef<number[]>([]);
  /**
   * Set when the panel is opened, cleared once the current line has been put
   * on screen. On a fresh open no line has reported where it sits yet, so the
   * first attempt at centring had nothing to go on and the panel opened at the
   * top of the song - it only looked right the second time, off the offsets the
   * first open had left behind.
   */
  const centreOnOpen = useRef(false);

  const isPlaying = playbackState.state === State.Playing;
  const isBusy = playbackState.state === State.Buffering || playbackState.state === State.Loading;
  // The player's own message is a fixed native string; it stays in the log.
  // The toast is drawn under this Modal, so what went wrong is said in here.
  const errorMessage =
    playbackState.state === State.Error
      ? playbackErrorText()
      : queuedTrack && likeFailedFor === queuedTrack.videoId
        ? "Couldn't update your liked songs. Try again."
        : queuedTrack && downloads.failed[queuedTrack.videoId]
          ? "Couldn't download this song. Try again."
          : null;

  /** Whether the right-hand time reads as what is left or as the whole length. */
  const [showTotal, setShowTotal] = useState(false);

  // Falling back to the queued record throughout: after a restart the queue is
  // restored from the last session but nothing is loaded into the player yet,
  // so the active track is empty until the first press of play.
  const videoId = (track?.videoId as string | undefined) ?? queuedTrack?.videoId;
  const lyrics = lyricsFor && lyricsFor.videoId === videoId ? lyricsFor.lyrics : null;
  const lyricsPending = !!videoId && lyricsFor?.videoId !== videoId;

  const title = track?.title ?? queuedTrack?.title;
  const artist = track?.artist ?? queuedTrack?.artist;
  const album = track?.album ?? queuedTrack?.album;
  const trackDuration = (track?.duration as number | undefined) ?? queuedTrack?.durationSeconds;

  // On a cold start nothing is loaded into the native player until the first
  // play, so it reports a flat 0 of 0. Draw the restored track's own length
  // and the position it was left at instead, so the scrubber comes back where
  // the last session ended rather than pinned to the start.
  const loaded = progress.duration > 0;
  // Not simply the player's reading: a downloaded song is reported at twice
  // its length, which put the wrong figure on the clock and left the scrubber
  // at half way when the song ended.
  const duration = loaded ? trustedDuration(progress.duration, trackDuration) : (trackDuration ?? 0);
  const position = loaded ? progress.position : queue.pendingPositionSec;
  const buffered = loaded ? progress.buffered : 0;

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
  // Readings are only attached to Japanese lyrics, so the toggle appears with
  // them rather than sitting there dead on an English track.
  const hasRomaji = !!syncedLines?.some((line) => line.romaji);

  // Asked for once the toggle is on, and again for each song after while it
  // stays on, so a Japanese playlist reads in English all the way through.
  useEffect(() => {
    if (!showTranslation || !videoId || !syncedLines?.length) return;
    if (translationFor?.videoId === videoId) return;
    let cancelled = false;
    translateLyrics(
      videoId,
      syncedLines.map((line) => line.text)
    ).then((result) => {
      if (!cancelled) setTranslationFor({ videoId, result });
    });
    return () => {
      cancelled = true;
    };
  }, [showTranslation, videoId, syncedLines, translationFor]);

  const translation = translationFor?.videoId === videoId ? translationFor : null;
  const translating = showTranslation && !!syncedLines?.length && !translation;
  const translationFailed = showTranslation && !!translation && !translation.result;
  // Nothing to offer on a song already in English.
  const alreadyEnglish = translation?.result?.language === 'en';
  const translatedLines =
    showTranslation && !alreadyEnglish ? translation?.result?.lines : undefined;
  const onTranslationPress = () => {
    if (translationFailed) {
      // Cleared so the effect asks again.
      setTranslationFor(null);
      return;
    }
    setShowTranslation((shown) => !shown);
  };
  const activeLine = syncedLines ? activeLineIndex(syncedLines, position) : -1;
  const showLyrics = mode === 'lyrics' && !!lyrics;
  const showQueue = mode === 'queue';
  const compact = showLyrics || showQueue;

  /** Puts a line a little above the middle, where the eye expects to read it. */
  const scrollToLine = useCallback((index: number, animated: boolean) => {
    const offset = lineOffsets.current[index];
    if (offset == null) return false;
    lyricsScrollRef.current?.scrollTo({ y: Math.max(offset - LYRICS_LEAD, 0), animated });
    return true;
  }, []);

  // Keep the current line in view as the song moves on. Offsets are captured
  // per line on layout, so this works with wrapped lines of differing heights.
  useEffect(() => {
    if (!showLyrics || activeLine < 0) return;
    scrollToLine(activeLine, true);
  }, [showLyrics, activeLine, scrollToLine]);

  // Applied straight to the device while dragging, without touching React
  // state: the Slider already tracks the finger internally, so re-rendering
  // this screen on every move only made the drag stutter.
  const onVolumeDrag = useCallback((ratio: number | null) => {
    if (ratio == null) return;
    pushSystemVolume(ratio);
  }, []);

  // Dragging the player down to close it, which UIKit would otherwise do for a
  // page sheet. Ours instead of theirs because theirs is a gesture on the whole
  // sheet: it read a drag along the progress or volume bar as a dismissal too,
  // pulling the player a little way down under the finger, and no amount of
  // turning it off from JS lands before UIKit has already started. This one
  // covers the artwork and nothing else, so the bars are never in a contest.
  const dismissDrag = Gesture.Pan()
    // Only over the artwork: the lyrics and queue panels scroll, and a vertical
    // drag there belongs to the list.
    .enabled(!compact)
    .activeOffsetY(14)
    .failOffsetY(-14)
    // Positively give up on a sideways drag, which belongs to trackSwipe.
    .failOffsetX([-24, 24])
    .onUpdate((event) => {
      dragY.value = Math.max(event.translationY, 0);
    })
    .onEnd((event) => {
      if (event.translationY > DISMISS_DISTANCE || event.velocityY > DISMISS_VELOCITY) {
        // Carried the rest of the way off by the drag itself, and only then
        // closed. Handing a half-dragged sheet to the Modal's own exit made
        // two animations of one dismissal: the content stayed where the finger
        // left it while the window slid away beneath it, which is what left a
        // stray band of player behind at the bottom of the screen.
        dragY.value = withTiming(
          height,
          { duration: Math.max(140, 260 - Math.abs(event.velocityY) / 12) },
          (finished) => {
            if (finished) runOnJS(onClose)();
          }
        );
        return;
      }
      dragY.value = withSpring(0, { damping: 22, stiffness: 240 });
    });

  // The whole sheet moves - backdrop and all - so what a drag uncovers is the
  // app underneath, as with any card pulled down, rather than an empty band of
  // the player's own background. The corners round as it leaves the edges.
  const sheetStyle = useAnimatedStyle(() => {
    const radius = Math.min(dragY.value / 3, SHEET_RADIUS);
    return {
      transform: [{ translateY: dragY.value }],
      borderTopLeftRadius: radius,
      borderTopRightRadius: radius,
    };
  });

  const scrimStyle = useAnimatedStyle(() => ({
    opacity: height > 0 ? 0.45 * (1 - Math.min(dragY.value / height, 1)) : 0,
  }));

  const skipTo = useCallback((forward: boolean) => {
    lightFeedback();
    (forward ? skipToNextTrack() : skipToPreviousTrack()).catch(() => {});
  }, []);

  // Swiping the artwork across to change track. Raced against the dismiss drag
  // rather than layered over it: one is horizontal and one vertical, so
  // whichever direction the finger commits to first takes the gesture and the
  // other stands down.
  const hasNext = queue.hasNext;
  const hasPrevious = queue.hasPrevious;
  const trackSwipe = Gesture.Pan()
    .enabled(!compact)
    .activeOffsetX([-14, 14])
    .failOffsetY([-24, 24])
    .onUpdate((event) => {
      const forward = event.translationX < 0;
      const allowed = forward ? hasNext : hasPrevious;
      // The end of the queue still moves, just barely, so the swipe reads as
      // refused rather than as the screen having missed it.
      swipeX.set(allowed ? event.translationX : event.translationX * END_RESISTANCE);
    })
    .onEnd((event) => {
      const forward = event.translationX < 0;
      const allowed = forward ? hasNext : hasPrevious;
      const decisive =
        Math.abs(event.translationX) > width * SWIPE_SHARE ||
        Math.abs(event.velocityX) > SWIPE_VELOCITY;
      if (!allowed || !decisive) {
        swipeX.set(withSpring(0, { damping: 22, stiffness: 240 }));
        return;
      }
      runOnJS(skipTo)(forward);
      // Carried off the way it was going, then the next one brought in from
      // the far side, so the change reads as one artwork replacing another.
      swipeX.set(
        withTiming(forward ? -width : width, { duration: 160 }, (done?: boolean) => {
          if (!done) return;
          swipeX.set(forward ? width : -width);
          swipeX.set(withTiming(0, { duration: 220 }));
        })
      );
    });

  const artworkStyle = useAnimatedStyle(() => {
    const travelled = Math.min(Math.abs(swipeX.value) / width, 1);
    return {
      transform: [{ translateX: swipeX.value }],
      opacity: 1 - travelled * SWIPE_DIM,
    };
  });

  // The drag is left where it finished so the player slides away from under the
  // finger rather than snapping back first, which means it has to be cleared
  // before the next time the player is shown.
  useEffect(() => {
    if (!visible) return;
    dragY.set(0);
    swipeX.set(0);
  }, [visible, dragY, swipeX]);

  // The queued record carries the artist's browse id, where it has one. Tracks
  // saved to a playlist before that id was being kept have none, so it is
  // looked up from the track itself instead. Keyed by video id rather than
  // cleared in an effect, so one track's artist can never be offered under
  // another's name.
  const [lookedUpArtist, setLookedUpArtist] = useState<{
    videoId: string;
    id: string | null;
  } | null>(null);
  const storedArtistId = queuedTrack?.artistId;
  const artistId =
    storedArtistId ??
    (lookedUpArtist && lookedUpArtist.videoId === videoId ? (lookedUpArtist.id ?? undefined) : undefined);

  useEffect(() => {
    if (!visible || !videoId || storedArtistId) return;
    let cancelled = false;
    getTrackArtist(videoId)
      .then((result) => {
        if (!cancelled) setLookedUpArtist({ videoId, id: result?.id ?? null });
      })
      .catch(() => {
        if (!cancelled) setLookedUpArtist({ videoId, id: null });
      });
    return () => {
      cancelled = true;
    };
  }, [visible, videoId, storedArtistId]);

  const openArtist = useCallback(() => {
    if (!artistId) return;
    // Closed first so the artist page is pushed onto the stack behind the
    // sheet rather than underneath it.
    onClose();
    router.push({ pathname: '/artist/[id]', params: { id: artistId, name: artist ?? '' } });
  }, [artistId, artist, onClose]);

  const onSeekComplete = useCallback(
    (ratio: number) => {
      seekTo(ratio * duration).catch(() => {});
    },
    [duration]
  );

  // The cover runs the full width from the very top, as BitChord and Apple
  // Music's full-screen art do, and dissolves into the colours below it.
  // Measured from the room above the title, so the picture reaches down to
  // just behind it whatever the screen - a fixed share left a band of plain
  // colour between the two. Square until the first measurement.
  const [heroHeight, setHeroHeight] = useState(() => Math.min(width, height * 0.56));
  const heroRoom = useRef<View>(null);
  const measureHero = useCallback(() => {
    const page = pageRef.current;
    if (!page) return;
    // Relative to the sheet's own page rather than the window, so neither the
    // Modal's slide-in nor a drag in progress gets counted in.
    heroRoom.current?.measureLayout(page, (_x, y, _w, h) => {
      // The title sits on the last stretch of the fade, as in BitChord.
      const next = Math.round(y + h + Spacing.four);
      if (h > 0 && Math.abs(next - heroHeight) > 2) setHeroHeight(next);
    });
  }, [heroHeight]);
  const pageRef = useRef<View>(null);
  const heroFade = use(HeroFade);
  const artworkSource = (track?.artwork as string | undefined) ?? queuedTrack?.thumbnailUrl;
  const fullArt = artworkUrl(artworkSource, FULL_ART_PX);
  const thumbArt = artworkUrl(artworkSource, THUMB_ART_PX);

  const shownPosition = scrubRatio != null ? scrubRatio * duration : position;
  const remaining = Math.max(duration - shownPosition, 0);

  const hapticsRow = hapticsLabel(haptics);

  const playerActions: TrackAction[] = [
    {
      key: 'autoplay',
      label: queue.autoplay ? 'Autoplay is on' : 'Keep playing when the queue ends',
      icon: {
        ios: queue.autoplay ? 'infinity' : 'infinity',
        android: 'all_inclusive',
        web: 'all_inclusive',
      },
      onPress: () => {
        toggleAutoplayRadio();
        setMenuOpen(false);
      },
    },
    {
      key: 'shuffle',
      label: queue.shuffle ? 'Turn shuffle off' : 'Shuffle the queue',
      icon: { ios: 'shuffle', android: 'shuffle', web: 'shuffle' },
      onPress: () => {
        toggleShuffle();
        setMenuOpen(false);
      },
    },
    {
      key: 'sleep',
      label:
        queue.sleepAfterTrack || queue.sleepAt != null ? 'Sleep timer is on' : 'Set a sleep timer',
      icon: { ios: 'moon.zzz', android: 'bedtime', web: 'bedtime' },
      onPress: () => {
        setMenuOpen(false);
        setSleepOpen(true);
      },
    },
    // Only with timed lyrics: karaoke is the words arriving with the voice,
    // and a song with only plain text has nothing to arrive on time.
    ...(syncedLines?.length
      ? [
          {
            key: 'karaoke',
            label: 'Karaoke',
            icon: { ios: 'music.mic', android: 'mic', web: 'mic' },
            onPress: () => {
              setMenuOpen(false);
              setKaraokeOpen(true);
            },
          } as TrackAction,
        ]
      : []),
    ...(queuedTrack
      ? [
          {
            key: 'song-card',
            label: 'Share as a card',
            icon: { ios: 'photo.on.rectangle', android: 'image', web: 'image' },
            onPress: () => {
              setMenuOpen(false);
              setSongCardOpen(true);
            },
          } as TrackAction,
        ]
      : []),
    // Reported rather than offered: the system plays these, and the only thing
    // anyone can do about it is the Accessibility setting this opens. Absent
    // entirely below iOS 18, where there is nothing to say.
    ...(hapticsRow
      ? [
          {
            key: 'haptics',
            label: hapticsRow,
            icon: {
              ios: haptics === 'playing' ? 'waveform' : 'waveform.slash',
              android: 'vibration',
              web: 'vibration',
            },
            onPress: () => {
              setMenuOpen(false);
              if (haptics === 'off') Linking.openSettings().catch(() => {});
            },
          } as TrackAction,
        ]
      : []),
    // The last resort for a song that stays silent. A recording can carry a
    // dozen codes across its releases and only one of them is the one Apple
    // attached haptics to; iOS will not say which, so this steps through them
    // and the phone answers. Offered only when there is somewhere to step to.
    // Only while the menu is up: this screen re-renders on every position
    // tick, and the count is a read off the disk.
    ...(menuOpen && haptics === 'ready' && countIsrcCandidates() > 1
      ? [
          {
            key: 'next-isrc',
            label: 'No buzz? Try another code',
            icon: { ios: 'arrow.triangle.2.circlepath', android: 'refresh', web: 'refresh' },
            onPress: () => {
              setMenuOpen(false);
              tryNextIsrcCandidate();
            },
          } as TrackAction,
        ]
      : []),
    {
      key: 'playlist',
      label: 'Add to a playlist',
      icon: { ios: 'plus.circle', android: 'playlist_add', web: 'playlist_add' },
      onPress: () => {
        setMenuOpen(false);
        setAddingToPlaylist(true);
      },
    },
    ...(queuedTrack
      ? [
          {
            key: 'share',
            label: 'Share',
            icon: { ios: 'square.and.arrow.up', android: 'share', web: 'share' },
            onPress: () => {
              setMenuOpen(false);
              shareTrack(queuedTrack).catch(() => {});
            },
          } as TrackAction,
        ]
      : []),
  ];

  const queueActions: TrackAction[] = [
    {
      key: 'remove',
      label: 'Remove from the queue',
      icon: { ios: 'minus.circle', android: 'remove_circle_outline', web: 'remove_circle_outline' },
      destructive: true,
      onPress: () => {
        if (queueRow) removeFromQueue(queueRow.index);
        setQueueRow(null);
      },
    },
  ];

  const togglePanel = (panel: PanelMode) => {
    // The panel is mounted afresh each time, so last time's line positions no
    // longer describe it, and the current line has to be found again.
    if (panel === 'lyrics') {
      lineOffsets.current = [];
      centreOnOpen.current = true;
    }
    setMode((current) => (current === panel ? 'artwork' : panel));
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      // Full screen on both platforms. iOS's page sheet stopped short of the
      // top of the screen, leaving a band of the app showing above the player,
      // and pushed the screen behind it back - which then had to spring
      // forward again, under the tab bar, every time the player closed.
      // Transparent, so the window itself paints nothing: the sheet inside
      // draws its own background and is what moves when it is dragged, so
      // no stray window colour is ever let through - Android's dialog window is
      // otherwise white, and iOS's was the band left at the bottom.
      transparent
      // A transparent dialog no longer stretches under the system bars on its
      // own, and this screen is full-bleed artwork behind both of them.
      statusBarTranslucent
      navigationBarTranslucent
      // Left off deliberately: dismissDrag is the gesture, and it covers the
      // artwork alone so a drag along either bar is never read as a dismissal.
      // onRequestClose still serves Android's back gesture.
      allowSwipeDismissal={false}
      onRequestClose={onClose}>
      {/* Gesture handler does not reach into a Modal's own view hierarchy from
          the root of the app, so the sheet needs its own root. */}
      <GestureHandlerRootView style={styles.container}>
        {/* White status bar over the cover's dark colour, whatever the app's
            own light or dark setting; popped again when the player closes. */}
        <StatusBar barStyle="light-content" animated />
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, styles.scrim, scrimStyle]}
        />
        <Animated.View style={[styles.container, styles.sheet, sheetStyle]}>
          <ThemedView style={styles.container}>
            <ArtworkBackdrop uri={thumbArt} />

            {!compact ? (
              <Animated.View
                pointerEvents="none"
                entering={FadeIn.duration(240)}
                exiting={FadeOut.duration(160)}
                style={[styles.hero, { height: heroHeight * 1.35 }, artworkStyle]}>
                {fullArt ? (
                  <Image
                    source={{ uri: fullArt }}
                    // The list/mini-bar rendition is already on disk, so it
                    // paints immediately and the full-size image fades in over it.
                    placeholder={{ uri: thumbArt }}
                    placeholderContentFit="cover"
                    contentFit="cover"
                    transition={200}
                    style={{ width, height: heroHeight }}
                  />
                ) : null}
                {/* The status bar and grabber stay readable over a light cover. */}
                <View
                  style={[
                    styles.heroTopShade,
                    { experimental_backgroundImage: 'linear-gradient(180deg, #00000059, #00000000)' },
                  ]}
                />
                {/* Dissolves into the colour below, then that colour into the
                    blurred cover behind - no hard edge anywhere. */}
                <View
                  style={{
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    top: heroHeight * 0.55,
                    height: heroHeight * 0.45,
                    experimental_backgroundImage: `linear-gradient(180deg, ${heroFade}00, ${heroFade})`,
                  }}
                />
                <View
                  style={{
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    top: heroHeight,
                    height: heroHeight * 0.35,
                    experimental_backgroundImage: `linear-gradient(180deg, ${heroFade}, ${heroFade}00)`,
                  }}
                />
              </Animated.View>
            ) : null}

            <View ref={pageRef} style={styles.container}>
              {/* Insets from the app's own provider rather than a SafeAreaView:
                  inside the full-screen Modal the native view measured none,
                  which put the grabber up under the Dynamic Island and the
                  controls down on the home indicator. */}
              <View
                style={[
                  styles.safeArea,
                  {
                    paddingTop: insets.top + Spacing.one,
                    // Just clear of the home indicator, with a little room
                    // under the bottom row - not the full gutter on top of it.
                    paddingBottom: insets.bottom + Spacing.one,
                    paddingLeft: Spacing.four + insets.left,
                    paddingRight: Spacing.four + insets.right,
                  },
                ]}>
                <GestureDetector gesture={Gesture.Race(dismissDrag, trackSwipe)}>
                  <View style={styles.topArea}>
                    {/* A pill to pull, or an arrow to press. The pill is the iOS
                        sheet's own convention and means nothing on Android,
                        where a full-screen player is closed from a button in the
                        top bar - so it becomes one there. Both still answer the
                        downward drag, which is the gesture either way. */}
                    {MATERIAL ? (
                      <View style={[styles.topBar, short && styles.topBarShort]}>
                        <Pressable
                          onPress={onClose}
                          accessibilityLabel="Close now playing"
                          android_ripple={RIPPLE}
                          style={styles.iconButton}>
                          <SymbolView
                            name={{
                              ios: 'chevron.down',
                              android: 'keyboard_arrow_down',
                              web: 'keyboard_arrow_down',
                            }}
                            size={26}
                            tintColor={theme.text}
                            fallback={<ThemedText style={styles.glyphFallback}>⌄</ThemedText>}
                          />
                        </Pressable>
                      </View>
                    ) : (
                      <Pressable onPress={onClose} accessibilityLabel="Close now playing" hitSlop={16}>
                        <View style={[styles.grabber, { backgroundColor: theme.textSecondary }]} />
                      </Pressable>
                    )}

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
                        <View style={syncedLines?.length || hasRomaji ? styles.panelPills : undefined}>
                        {syncedLines?.length ? (
                          <Pressable
                            onPress={() => setKaraokeOpen(true)}
                            hitSlop={8}
                            accessibilityRole="button"
                            accessibilityLabel="Open karaoke"
                            style={({ pressed }) => [
                              styles.romajiToggle,
                              { backgroundColor: theme.backgroundSelected },
                              pressed && styles.pressed,
                            ]}>
                            <ThemedText type="small" themeColor="textSecondary">
                              Karaoke
                            </ThemedText>
                          </Pressable>
                        ) : null}
                        {hasRomaji && (
                          <Pressable
                            onPress={() => setShowRomaji((shown) => !shown)}
                            hitSlop={8}
                            accessibilityRole="switch"
                            accessibilityState={{ checked: showRomaji }}
                            accessibilityLabel="Show romaji"
                            style={({ pressed }) => [
                              styles.romajiToggle,
                              {
                                backgroundColor: showRomaji
                                  ? theme.accent
                                  : theme.backgroundSelected,
                              },
                              pressed && styles.pressed,
                            ]}>
                            <ThemedText
                              type="small"
                              style={{ color: showRomaji ? theme.background : theme.textSecondary }}>
                              Romaji
                            </ThemedText>
                          </Pressable>
                        )}
                        {syncedLines?.length && !alreadyEnglish ? (
                          <Pressable
                            onPress={onTranslationPress}
                            hitSlop={8}
                            accessibilityRole="switch"
                            accessibilityState={{ checked: showTranslation, busy: translating }}
                            accessibilityLabel="Show English translation"
                            style={({ pressed }) => [
                              styles.romajiToggle,
                              {
                                backgroundColor:
                                  showTranslation && !translationFailed
                                    ? theme.accent
                                    : theme.backgroundSelected,
                              },
                              pressed && styles.pressed,
                            ]}>
                            <ThemedText
                              type="small"
                              style={{
                                color:
                                  showTranslation && !translationFailed
                                    ? theme.background
                                    : theme.textSecondary,
                              }}>
                              {translating
                                ? 'Translating…'
                                : translationFailed
                                  ? 'Translate again'
                                  : 'English'}
                            </ThemedText>
                          </Pressable>
                        ) : null}
                        </View>
                        <ScrollView
                          ref={lyricsScrollRef}
                          contentContainerStyle={styles.panelContent}
                          // The first honest moment to jump: by now every line has
                          // reported its position and the view knows how far it can
                          // scroll. Not animated - this is the panel arriving at the
                          // right place, not the song moving on.
                          onContentSizeChange={() => {
                            if (!centreOnOpen.current) return;
                            if (activeLine < 0 || scrollToLine(activeLine, false)) {
                              centreOnOpen.current = false;
                            }
                          }}
                          showsVerticalScrollIndicator={false}>
                          {syncedLines ? (
                            syncedLines.map((line, index) => (
                              <Pressable
                                key={`${line.timeSec}-${index}`}
                                onLayout={(event) => {
                                  lineOffsets.current[index] = event.nativeEvent.layout.y;
                                }}
                                onPress={() => seekTo(line.timeSec).catch(() => {})}
                                // Held rather than tapped: a tap on a lyric
                                // already means "play from here", and that is
                                // the more common of the two by far.
                                onLongPress={() => {
                                  if (!line.text) return;
                                  tapFeedback();
                                  setLyricCard({
                                    line: line.text,
                                    romaji: showRomaji ? line.romaji : undefined,
                                    title: title ?? 'Unknown',
                                    artist: artist ?? 'Unknown artist',
                                    artworkUrl: artworkSource,
                                    tint: null,
                                  });
                                }}
                                style={[
                                  styles.lyricsRow,
                                  index === activeLine ? styles.lyricsLineActive : styles.lyricsLineIdle,
                                ]}>
                                <ThemedText style={styles.lyricsLine}>{line.text || '♪'}</ThemedText>
                                {showRomaji && line.romaji ? (
                                  <ThemedText themeColor="textSecondary" style={styles.lyricsRomaji}>
                                    {line.romaji}
                                  </ThemedText>
                                ) : null}
                                {translatedLines?.[index] ? (
                                  <ThemedText
                                    themeColor="textSecondary"
                                    style={[styles.lyricsRomaji, styles.lyricsTranslation]}>
                                    {translatedLines[index]}
                                  </ThemedText>
                                ) : null}
                              </Pressable>
                            ))
                          ) : (
                            <ThemedText style={styles.lyricsPlain}>{lyrics.text}</ThemedText>
                          )}
                          {lyrics.source ? (
                            <ThemedText type="small" themeColor="textSecondary" style={styles.lyricsSource}>
                              {lyrics.source}
                              {syncedLines ? '' : ' · not time-synced'}
                              {translatedLines ? ' · English by Google Translate' : ''}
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
                        {/* The same two modes as the transport row, larger and
                            next to the queue they change. */}
                        <View style={styles.queueHeader}>
                          <ThemedText style={styles.queueTitle}>Playing Next</ThemedText>
                          <View style={styles.queueToggles}>
                            <QueueToggle
                              active={queue.shuffle}
                              onPress={toggleShuffle}
                              label={queue.shuffle ? 'Shuffle on' : 'Shuffle off'}
                              symbol={{ ios: 'shuffle', android: 'shuffle', web: 'shuffle' }}
                              fallback="⤨"
                            />
                            {/* Off, then the whole queue, then this one track. */}
                            <QueueToggle
                              active={queue.repeat !== 'off'}
                              onPress={cycleRepeat}
                              label={
                                queue.repeat === 'one'
                                  ? 'Repeating this song'
                                  : queue.repeat === 'queue'
                                    ? 'Repeating the queue'
                                    : 'Repeat off'
                              }
                              symbol={
                                queue.repeat === 'one'
                                  ? { ios: 'repeat.1', android: 'repeat_one', web: 'repeat_one' }
                                  : { ios: 'repeat', android: 'repeat', web: 'repeat' }
                              }
                              fallback={queue.repeat === 'one' ? '↻1' : '↻'}
                            />
                          </View>
                        </View>
                        <DraggableTrackList
                          tracks={queue.tracks}
                          currentIndex={queue.index}
                          downloadedIds={downloadedIds}
                          downloadProgress={downloads.progress}
                          initialIndex={queue.index}
                          onPlay={(index) => playQueueIndex(index).catch(() => {})}
                          // Not offered on the song playing: there is nothing
                          // sensible for "remove" to mean about the one in the ear.
                          onShowActions={(track, index) =>
                            index === queue.index ? undefined : setQueueRow({ track, index })
                          }
                          onReorder={reorderQueue}
                          contentContainerStyle={styles.panelContent}
                          ListEmptyComponent={
                            <ThemedText themeColor="textSecondary">Nothing queued</ThemedText>
                          }
                        />
                      </Animated.View>
                    ) : (
                      <Animated.View
                        key="artwork"
                        style={styles.panel}
                        entering={FadeIn.duration(240)}
                        exiting={FadeOut.duration(160)}>
                        {/* Carries the swipe. Separate from the panel above so the
                            fade between panels and the swipe are not two animations
                            fighting over one view. */}
                        <Animated.View style={[styles.panel, artworkStyle]}>
                          {/* Room for the full-bleed cover drawn behind the
                              page; this panel still takes the swipe. */}
                          <View ref={heroRoom} onLayout={measureHero} style={styles.artworkArea} />
                          {/* The song's own controls sit with the song: keeping
                              it, and the menu of everything else that applies to
                              what is playing. The row below is about the screen -
                              which panel is showing - which is a different thing. */}
                          <View style={[styles.metaRow, width < 360 && styles.metaRowNarrow]}>
                          <View style={styles.meta}>
                            <ThemedText style={styles.trackTitle} numberOfLines={1}>
                              {title ?? 'Nothing playing'}
                            </ThemedText>
                            <Pressable
                              onPress={openArtist}
                              disabled={!artistId}
                              accessibilityRole={artistId ? 'link' : 'text'}
                              accessibilityLabel={artistId ? `Go to ${artist}` : undefined}
                              hitSlop={8}
                              style={({ pressed }) => [styles.artistRow, pressed && styles.pressed]}>
                              <ThemedText
                                style={styles.trackArtist}
                                themeColor={MATERIAL ? 'textSecondary' : 'accent'}
                                numberOfLines={1}>
                                {artist ?? ''}
                              </ThemedText>
                              {/* Only drawn when there is somewhere to go, so the
                                  name never looks tappable when it isn't. */}
                              {artistId && (
                                <SymbolView
                                  name={{
                                    ios: 'chevron.right',
                                    android: 'chevron_right',
                                    web: 'chevron_right',
                                  }}
                                  size={18}
                                  tintColor={theme.accent}
                                  fallback={
                                    <ThemedText style={{ color: theme.accent }}>›</ThemedText>
                                  }
                                />
                              )}
                            </Pressable>
                          </View>

                          {session ? (
                            <Pressable
                              onPress={() => {
                                if (!queuedTrack) return;
                                selectionFeedback();
                                setLikeFailedFor(null);
                                // The heart puts itself back if the write fails, and
                                // says why: on its own that reads as a dead button.
                                toggleLike(queuedTrack, session.user.id).catch((err) => {
                                  console.warn('Like failed', err);
                                  setLikeFailedFor(queuedTrack.videoId);
                                });
                              }}
                              disabled={!queuedTrack}
                              hitSlop={12}
                              accessibilityLabel={
                                queuedTrack && liked.has(queuedTrack.videoId)
                                  ? 'Remove from liked songs'
                                  : 'Add to liked songs'
                              }
                              android_ripple={MATERIAL ? RIPPLE : undefined}
                    style={({ pressed }) => pressed && !MATERIAL && styles.pressed}>
                              {queuedTrack && liked.has(queuedTrack.videoId) ? (
                                <FilledIcon name="heart" size={26} color={LIKED_COLOUR} />
                              ) : (
                                <SymbolView
                                  name={{
                                    ios: 'heart',
                                    android: 'favorite_border',
                                    web: 'favorite_border',
                                  }}
                                  size={26}
                                  tintColor={theme.textSecondary}
                                  fallback={<ThemedText themeColor="textSecondary">♡</ThemedText>}
                                />
                              )}
                            </Pressable>
                          ) : null}

                          {queuedTrack && Platform.OS !== 'web' ? (
                            <Pressable
                              onPress={() => {
                                selectionFeedback();
                                toggleTrackDownload(queuedTrack);
                              }}
                              hitSlop={12}
                              accessibilityLabel={
                                downloadedIds.has(queuedTrack.videoId)
                                  ? 'Remove download'
                                  : downloadShare != null
                                    ? 'Cancel download'
                                    : 'Download'
                              }
                              android_ripple={MATERIAL ? RIPPLE : undefined}
                              style={({ pressed }) => pressed && !MATERIAL && styles.pressed}>
                              {downloadShare != null ? (
                                <View style={styles.downloading}>
                                  <ThemedText style={styles.downloadShare} numberOfLines={1}>
                                    {`${Math.round(downloadShare * 100)}%`}
                                  </ThemedText>
                                </View>
                              ) : (
                                <SymbolView
                                  name={
                                    downloadedIds.has(queuedTrack.videoId)
                                      ? {
                                          ios: 'arrow.down.circle.fill',
                                          android: 'download_done',
                                          web: 'download_done',
                                        }
                                      : { ios: 'arrow.down.circle', android: 'download', web: 'download' }
                                  }
                                  size={26}
                                  tintColor={
                                    downloadedIds.has(queuedTrack.videoId)
                                      ? theme.accent
                                      : theme.textSecondary
                                  }
                                />
                              )}
                            </Pressable>
                          ) : null}

                          <Pressable
                            onPress={() => setMenuOpen(true)}
                            disabled={!queuedTrack}
                            hitSlop={12}
                            accessibilityLabel="More options"
                            android_ripple={MATERIAL ? RIPPLE : undefined}
                    style={({ pressed }) => pressed && !MATERIAL && styles.pressed}>
                            <SymbolView
                              name={{ ios: 'ellipsis', android: 'more_horiz', web: 'more_horiz' }}
                              size={26}
                              tintColor={
                                queue.shuffle || queue.sleepAt != null || queue.sleepAfterTrack
                                  ? theme.accent
                                  : theme.textSecondary
                              }
                              fallback={<ThemedText themeColor="textSecondary">···</ThemedText>}
                            />
                          </Pressable>
                          </View>
                        </Animated.View>
                      </Animated.View>
                    )}
                  </View>
                </GestureDetector>

                <View style={styles.progressBlock}>
                  <Slider
                    value={duration > 0 ? position / duration : 0}
                    buffered={duration > 0 ? buffered / duration : 0}
                    disabled={duration <= 0}
                    onDrag={setScrubRatio}
                    onComplete={onSeekComplete}
                  />
                  <View style={styles.timeRow}>
                    <ThemedText type="small" themeColor="textSecondary">
                      {formatDuration(shownPosition) ?? '0:00'}
                    </ThemedText>
                    {modeNote ? (
                      <Animated.View
                        key={modeNote}
                        entering={FadeIn.duration(160)}
                        exiting={FadeOut.duration(160)}
                        accessibilityLiveRegion="polite">
                        <ThemedText type="smallBold" numberOfLines={1}>
                          {modeNote}
                        </ThemedText>
                      </Animated.View>
                    ) : null}
                    <Pressable
                      onPress={() => setShowTotal((current) => !current)}
                      hitSlop={12}
                      accessibilityRole="button"
                      accessibilityLabel={
                        showTotal ? 'Song length, show time left' : 'Time left, show song length'
                      }>
                      <ThemedText type="small" themeColor="textSecondary">
                        {showTotal
                          ? (formatDuration(duration) ?? '0:00')
                          : `-${formatDuration(remaining) ?? '0:00'}`}
                      </ThemedText>
                    </Pressable>
                  </View>
                </View>

                <View style={[styles.controls, short && styles.controlsShort]}>
                  <ModeButton
                    symbol={{ ios: 'shuffle', android: 'shuffle', web: 'shuffle' }}
                    active={queue.shuffle}
                    label={queue.shuffle ? 'Shuffle on' : 'Shuffle off'}
                    onPress={() => {
                      showModeNote(queue.shuffle ? 'Shuffle off' : 'Shuffle on');
                      toggleShuffle();
                    }}
                  />

                  <Pressable
                    onPress={() => skipToPreviousTrack().catch(() => {})}
                    hitSlop={16}
                    accessibilityLabel="Previous"
                    android_ripple={MATERIAL ? RIPPLE_BOUNDED : undefined}
                    style={({ pressed }) => [
                      MATERIAL && [styles.tonalButton, { backgroundColor: theme.backgroundElement }],
                      tight && styles.tonalButtonShort,
                      !queue.hasPrevious && styles.controlDisabled,
                      pressed && !MATERIAL && styles.pressed,
                    ]}>
                    <FilledIcon name="previous" size={30} color={theme.text} />
                  </Pressable>

                  {/* The one filled control on the screen. Material gives play
                      its own container and reserves the accent for it, where iOS
                      draws a bare glyph and lets size carry the emphasis. */}
                  <Pressable
                    onPress={() => {
                      lightFeedback();
                      togglePlayback().catch(() => {});
                    }}
                    hitSlop={16}
                    accessibilityLabel={isPlaying ? 'Pause' : 'Play'}
                    android_ripple={MATERIAL ? RIPPLE_BOUNDED : undefined}
                    style={({ pressed }) => [
                      styles.playButton,
                      MATERIAL && [styles.playButtonFilled, { backgroundColor: theme.accent }],
                      tight && styles.playButtonShort,
                      pressed && !MATERIAL && styles.pressed,
                    ]}>
                    {isBusy ? (
                      <ActivityIndicator color={MATERIAL ? theme.accentText : theme.text} />
                    ) : (
                      <FilledIcon
                        name={isPlaying ? 'pause' : 'play'}
                        size={MATERIAL ? 36 : 52}
                        color={MATERIAL ? theme.accentText : theme.text}
                      />
                    )}
                  </Pressable>

                  <Pressable
                    onPress={() => skipToNextTrack().catch(() => {})}
                    hitSlop={16}
                    accessibilityLabel="Next"
                    android_ripple={MATERIAL ? RIPPLE_BOUNDED : undefined}
                    style={({ pressed }) => [
                      MATERIAL && [styles.tonalButton, { backgroundColor: theme.backgroundElement }],
                      tight && styles.tonalButtonShort,
                      !queue.hasNext && styles.controlDisabled,
                      pressed && !MATERIAL && styles.pressed,
                    ]}>
                    <FilledIcon name="next" size={30} color={theme.text} />
                  </Pressable>

                  {/* Off, the whole queue, this one song, and round again. */}
                  <ModeButton
                    symbol={
                      queue.repeat === 'one'
                        ? { ios: 'repeat.1', android: 'repeat_one', web: 'repeat_one' }
                        : { ios: 'repeat', android: 'repeat', web: 'repeat' }
                    }
                    active={queue.repeat !== 'off'}
                    label={
                      queue.repeat === 'one'
                        ? 'Looping this song'
                        : queue.repeat === 'queue'
                          ? 'Repeating the queue'
                          : 'Repeat off'
                    }
                    onPress={() => {
                      showModeNote(
                        queue.repeat === 'off'
                          ? 'Repeating the queue'
                          : queue.repeat === 'queue'
                            ? 'Looping this song'
                            : 'Repeat off'
                      );
                      cycleRepeat();
                    }}
                  />
                </View>

                {/* The device's output volume, not a gain on our own player: this is
                    the same level the hardware buttons and Control Centre move, and
                    it follows them while the screen is open. */}
                {/* Given up on a short Android screen, where the phone's own
                    volume keys do the same and the cover needs the room. */}
                {short ? null : (
                <View style={styles.volumeRow}>
                  <SymbolView
                    name={{ ios: 'speaker.fill', android: 'volume_mute', web: 'volume_mute' }}
                    size={MATERIAL ? 18 : 14}
                    tintColor={theme.textSecondary}
                    fallback={
                      <ThemedText type="small" themeColor="textSecondary">
                        🔈
                      </ThemedText>
                    }
                  />
                  <View style={styles.volumeSlider}>
                    <Slider
                      value={volume}
                      onDrag={onVolumeDrag}
                      onComplete={commitSystemVolume}
                    />
                  </View>
                  <SymbolView
                    name={{ ios: 'speaker.wave.3.fill', android: 'volume_up', web: 'volume_up' }}
                    size={MATERIAL ? 18 : 14}
                    tintColor={theme.textSecondary}
                    fallback={
                      <ThemedText type="small" themeColor="textSecondary">
                        🔊
                      </ThemedText>
                    }
                  />
                </View>
                )}

                {/* Plain glyphs rather than buttons: these switch what the panel above
                    shows, they don't perform an action. Lyrics only appears when the
                    track has some - neither source has them for plenty of tracks, and
                    a dead toggle is worse than no toggle. */}
                <View style={styles.footerRow}>
                  {lyricsPending ? (
                    <ActivityIndicator size="small" color={theme.textSecondary} />
                  ) : lyrics ? (
                    <Pressable
                      onPress={() => togglePanel('lyrics')}
                      hitSlop={16}
                      accessibilityLabel={showLyrics ? 'Hide lyrics' : 'Show lyrics'}
                      android_ripple={MATERIAL ? RIPPLE : undefined}
                    style={({ pressed }) => pressed && !MATERIAL && styles.pressed}>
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

                  {/* Where the sound is going, as Apple Music shows it: the
                      headphones by name once they are in, the phone otherwise.
                      Tapping it opens the system's own output picker. */}
                  {outputRoute ? (
                    <Pressable
                      onPress={showOutputPicker}
                      disabled={!canPickOutput()}
                      hitSlop={12}
                      accessibilityLabel={`Playing on ${outputRoute.name}. Choose where to play`}
                      android_ripple={MATERIAL ? RIPPLE_BOUNDED : undefined}
                      style={({ pressed }) => [
                        styles.routeButton,
                        MATERIAL && [styles.routePill, { backgroundColor: theme.backgroundElement }],
                        pressed && !MATERIAL && styles.pressed,
                      ]}>
                      <SymbolView
                        name={routeSymbol(outputRoute.kind)}
                        size={MATERIAL ? 20 : 24}
                        tintColor={isPrivateListening(outputRoute) ? theme.accent : theme.textSecondary}
                        fallback={<ThemedText themeColor="textSecondary">🎧</ThemedText>}
                      />
                      <ThemedText
                        type="small"
                        numberOfLines={1}
                        style={[
                          styles.routeName,
                          {
                            color: isPrivateListening(outputRoute)
                              ? theme.accent
                              : theme.textSecondary,
                          },
                        ]}>
                        {outputRoute.name}
                      </ThemedText>
                    </Pressable>
                  ) : null}

                  <Pressable
                    onPress={() => togglePanel('queue')}
                    hitSlop={16}
                    accessibilityLabel={showQueue ? 'Hide queue' : 'Show queue'}
                    android_ripple={MATERIAL ? RIPPLE : undefined}
                    style={({ pressed }) => pressed && !MATERIAL && styles.pressed}>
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
              </View>
            </View>

            <LyricCardSheet request={lyricCard} onClose={() => setLyricCard(null)} />

            <KaraokeSheet
              request={
                karaokeOpen && syncedLines?.length
                  ? {
                      lines: syncedLines,
                      title: title ?? '',
                      artist: artist ?? '',
                      artworkUrl: artworkSource,
                      durationSec: duration || trackDuration,
                      showRomaji,
                      translations: translatedLines,
                    }
                  : null
              }
              onClose={() => setKaraokeOpen(false)}
            />

            <SongCardSheet
              request={
                songCardOpen && queuedTrack
                  ? {
                      videoId: queuedTrack.videoId,
                      title: title ?? queuedTrack.title,
                      artist: artist ?? queuedTrack.artist,
                      artworkUrl: artworkSource,
                    }
                  : null
              }
              onClose={() => setSongCardOpen(false)}
            />

            {/* The same panel the song rows use, so a menu is a menu wherever it
                is opened from. What is in it differs: these apply to playback
                rather than to a row in a list. */}
            <TrackActionsSheet
              track={menuOpen ? queuedTrack : null}
              actions={playerActions}
              onClose={() => setMenuOpen(false)}
            />

            <TrackActionsSheet
              track={queueRow?.track ?? null}
              actions={queueActions}
              onClose={() => setQueueRow(null)}
            />

            <SleepTimerSheet visible={sleepOpen} onClose={() => setSleepOpen(false)} />

            <AddToPlaylistSheet
              visible={addingToPlaylist}
              onClose={() => setAddingToPlaylist(false)}
              track={queuedTrack}
            />
          </ThemedView>
        </Animated.View>
      </GestureHandlerRootView>
    </Modal>
  );
}

type SymbolName = React.ComponentProps<typeof SymbolView>['name'];

function routeSymbol(kind: OutputKind): SymbolName {
  switch (kind) {
    // Earbuds for anything in the ears, as Apple Music draws it.
    case 'headphones':
      return { ios: 'earbuds', android: 'headphones', web: 'headphones' };
    case 'bluetooth':
      return { ios: 'airpods', android: 'headphones', web: 'headphones' };
    case 'airplay':
      return { ios: 'airplayaudio', android: 'cast', web: 'cast' };
    case 'car':
      return { ios: 'car.fill', android: 'directions_car', web: 'directions_car' };
    case 'external':
      return { ios: 'hifispeaker.fill', android: 'speaker', web: 'speaker' };
    default:
      return { ios: 'iphone', android: 'smartphone', web: 'smartphone' };
  }
}

/** One of the pills above the queue: tinted while it is on. */
/**
 * Shuffle or repeat beside the transport. On is a filled circle rather than a
 * change of colour alone: in this screen's whites the two states of a bare
 * glyph are nearly the same.
 */
function ModeButton({
  symbol,
  active,
  label,
  onPress,
}: {
  symbol: SymbolName;
  active: boolean;
  label: string;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={() => {
        selectionFeedback();
        onPress();
      }}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      android_ripple={MATERIAL ? RIPPLE_BOUNDED : undefined}
      style={({ pressed }) => [
        styles.modeButton,
        active && { backgroundColor: theme.backgroundSelected },
        pressed && !MATERIAL && styles.pressed,
      ]}>
      <SymbolView
        name={symbol}
        size={24}
        tintColor={active ? theme.text : theme.textSecondary}
      />
    </Pressable>
  );
}

function QueueToggle({
  active,
  onPress,
  label,
  symbol,
  fallback,
}: {
  active: boolean;
  onPress: () => void;
  label: string;
  symbol: SymbolName;
  fallback: string;
}) {
  const theme = useTheme();
  const tint = active ? theme.accentText : theme.text;
  return (
    <Pressable
      onPress={() => {
        selectionFeedback();
        onPress();
      }}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      android_ripple={MATERIAL ? RIPPLE_BOUNDED : undefined}
      style={({ pressed }) => [
        styles.queueToggle,
        { backgroundColor: active ? theme.accent : theme.backgroundSelected },
        pressed && styles.pressed,
      ]}>
      <SymbolView
        name={symbol}
        size={21}
        tintColor={tint}
        fallback={<ThemedText style={{ color: tint }}>{fallback}</ThemedText>}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  hero: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  heroTopShade: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 140,
  },
  // The title on its own line, the toggles as a row of wide buttons beneath
  // it, as Apple Music lays out its queue.
  queueHeader: {
    paddingTop: Spacing.three,
    gap: Spacing.two + 2,
  },
  queueTitle: {
    fontSize: 20,
    lineHeight: 25,
    fontWeight: '700',
  },
  queueToggles: {
    flexDirection: 'row',
    gap: Spacing.two + 2,
  },
  queueToggle: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  routeButton: {
    alignItems: 'center',
    gap: 2,
    maxWidth: 140,
  },
  // In line with the glyphs beside it on Android; stacked, its label pushed
  // the icon out of line with the rest of the row.
  routePill: {
    flexDirection: 'row',
    gap: Spacing.one + 2,
    height: 40,
    borderRadius: 20,
    paddingHorizontal: Spacing.three - 2,
    overflow: 'hidden',
  },
  routeName: {
    flexShrink: 1,
    fontSize: MATERIAL ? 13 : 11,
    lineHeight: MATERIAL ? 18 : 14,
    fontWeight: '600',
    textAlign: 'center',
  },
  sheet: {
    overflow: 'hidden',
  },
  scrim: {
    backgroundColor: '#000',
  },
  safeArea: {
    flex: 1,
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
  // Everything the dismiss drag covers: the grabber, the compact header and
  // whichever panel is showing. The bars sit below it, out of its reach.
  topArea: {
    flex: 1,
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
    // Material's shape scale is rounder than iOS's at this size, and the cover
    // is the largest surface on the screen, so the difference is most of what
    // makes the page read as one platform or the other.
    borderRadius: MATERIAL ? 28 : Spacing.three,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: 14 },
    elevation: 14,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
  },
  meta: {
    flex: 1,
    gap: 2,
    paddingBottom: Spacing.two,
  },
  trackTitle: {
    fontSize: MATERIAL ? 24 : 22,
    lineHeight: MATERIAL ? 30 : 28,
    fontWeight: '700',
  },
  artistRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
  },
  trackArtist: {
    // Well under the title on Android, where both are white.
    fontSize: MATERIAL ? 16 : 20,
    lineHeight: MATERIAL ? 22 : 26,
    fontWeight: '500',
    // Shrinks before the chevron does, so a long name truncates rather than
    // pushing the arrow off the screen.
    flexShrink: 1,
  },
  // The small pills above the lyrics - karaoke and romaji - side by side.
  panelPills: {
    flexDirection: 'row',
    gap: Spacing.two,
    marginTop: Spacing.three,
  },
  romajiToggle: {
    alignSelf: 'flex-start',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one,
    borderRadius: 999,
  },
  // Spacing sits on the row rather than the text so a line and its reading
  // stay together as one block, and dim together.
  lyricsRow: {
    paddingVertical: Spacing.one,
  },
  lyricsLine: {
    fontSize: 24,
    lineHeight: 34,
    fontWeight: '700',
  },
  lyricsRomaji: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '500',
  },
  // Set apart from a reading by its slant, for when both are showing.
  lyricsTranslation: {
    fontStyle: 'italic',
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
  progressBlock: {
    paddingTop: Spacing.two,
  },
  timeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: -Spacing.one,
  },
  modeButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    // Shuffle and repeat to the edges, in line with the bar above them.
    justifyContent: 'space-between',
    paddingVertical: Spacing.three,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 56,
    // Pulled out to the screen edge, past the page's own gutter, so the button
    // sits where a Material top bar's navigation icon sits rather than inset
    // from it. The touch target keeps the gutter back as padding.
    marginHorizontal: -Spacing.four,
    paddingHorizontal: Spacing.two,
  },
  iconButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playButton: {
    width: 60,
    height: 60,
    alignItems: 'center',
    justifyContent: 'center',
  },
  /**
   * Material's shape scale rather than a circle. A full round reads as iOS's
   * play button wearing a different colour; the softened square is the shape
   * Material gives a primary transport control.
   */
  playButtonFilled: {
    width: 76,
    height: 76,
    borderRadius: 26,
    overflow: 'hidden',
  },
  tonalButton: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  // For short Android screens, where the full sizes leave the cover no room.
  topBarShort: {
    height: 48,
  },
  controlsShort: {
    paddingVertical: Spacing.two,
  },
  playButtonShort: {
    width: 64,
    height: 64,
    borderRadius: 22,
  },
  tonalButtonShort: {
    width: 48,
    height: 48,
    borderRadius: 24,
  },
  metaRowNarrow: {
    gap: Spacing.two + 2,
  },
  downloading: {
    minWidth: 26,
    height: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  downloadShare: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '700',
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
    // Centred so the row stays balanced whether or not the track has lyrics.
    justifyContent: 'center',
    gap: Spacing.five,
    minHeight: 44,
    paddingTop: Spacing.two,
    paddingBottom: Spacing.one,
  },
  errorBanner: {
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    marginBottom: Spacing.three,
  },
});
