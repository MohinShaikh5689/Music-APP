import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { useProgress } from 'react-native-track-player';

import { MaxFontScale } from '@/constants/theme';
import { artworkUrl, THUMB_ART_PX } from '@/lib/artwork';
import { averageArtworkColor } from '@/lib/artwork-color';
import { activeLineIndex, timedWords, type SyncedLine } from '@/lib/lyrics';
import { seekTo } from '@/lib/player';

export interface KaraokeRequest {
  lines: SyncedLine[];
  title: string;
  artist: string;
  artworkUrl?: string;
  /** The track's real length, which bounds how long its last line can run. */
  durationSec?: number;
  showRomaji: boolean;
  /** An English line for each line of `lines`, when a translation is showing. */
  translations?: string[];
}

interface KaraokeSheetProps {
  request: KaraokeRequest | null;
  onClose: () => void;
}

/** How often the line being sung is redrawn, word by word. */
const WORD_TICK_MS = 100;
/** How long a scroll by hand holds off the list following the song. */
const MANUAL_SCROLL_HOLD_MS = 3500;
/** How far down the screen the line being sung sits. */
const ACTIVE_LINE_AT = 0.3;
/** How bright a word is before it is sung; it rises to full as it is. */
const UNSUNG_OPACITY = 0.35;

/**
 * The lyrics as the whole screen, lit up word by word as they are sung.
 *
 * Big type over the cover's own colour, because this is for singing along
 * from across a room rather than reading at arm's length. The panel in the
 * player is still there for reading.
 */
export function KaraokeSheet({ request, onClose }: KaraokeSheetProps) {
  return (
    <Modal
      visible={!!request}
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent>
      {/* A Modal is a new root, outside the app's own safe area provider, so
          without one of its own every inset reads as zero - which put the
          close button under the status bar, where it could not be pressed. */}
      <SafeAreaProvider>
        {request ? <KaraokeView request={request} onClose={onClose} /> : null}
      </SafeAreaProvider>
    </Modal>
  );
}

function KaraokeView({ request, onClose }: { request: KaraokeRequest; onClose: () => void }) {
  const { height } = useWindowDimensions();
  // Coarse on purpose: this only decides which line is current. The words of
  // that line tick faster, in the one component that needs to.
  const { position } = useProgress(250);
  const { lines } = request;
  const active = activeLineIndex(lines, position);

  const art = artworkUrl(request.artworkUrl, THUMB_ART_PX);
  const [tintFor, setTintFor] = useState<{ art: string; colour: string | null } | null>(null);
  useEffect(() => {
    if (!art) return;
    let cancelled = false;
    averageArtworkColor(art).then((colour) => {
      if (!cancelled) setTintFor({ art, colour });
    });
    return () => {
      cancelled = true;
    };
  }, [art]);
  const tint = tintFor && tintFor.art === art ? tintFor.colour : null;

  const scrollRef = useRef<ScrollView>(null);
  const offsets = useRef<number[]>([]);
  const heldUntil = useRef(0);
  /** Whether the line being sung has been brought into view since opening. */
  const placed = useRef(false);


  // Follows the song unless someone is looking elsewhere in the lyrics, in
  // which case it waits a moment before bringing them back.
  useEffect(() => {
    if (active < 0 || Date.now() < heldUntil.current) return;
    const y = offsets.current[active];
    if (y == null) return;
    scrollRef.current?.scrollTo({ y: Math.max(0, y - height * ACTIVE_LINE_AT), animated: true });
  }, [active, height]);

  // Without this the sheet opened at the top of the song and stayed there
  // until the next line began, which read as it still loading.
  const placeCurrentLine = () => {
    if (placed.current || active < 0) return;
    const y = offsets.current[active];
    if (y == null) return;
    placed.current = true;
    scrollRef.current?.scrollTo({ y: Math.max(0, y - height * ACTIVE_LINE_AT), animated: false });
  };

  const hold = () => {
    heldUntil.current = Date.now() + MANUAL_SCROLL_HOLD_MS;
  };

  return (
    <View style={[styles.container, { backgroundColor: tint ? darken(tint) : '#0B0B0F' }]}>
      {art ? (
        <Image
          source={{ uri: art }}
          blurRadius={80}
          contentFit="cover"
          style={[StyleSheet.absoluteFill, styles.backdropArt]}
        />
      ) : null}
      <View style={[StyleSheet.absoluteFill, styles.veil]} />

      <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
        <View style={styles.header}>
          <View style={styles.headerText}>
            <Text maxFontSizeMultiplier={MaxFontScale} numberOfLines={1} style={styles.headerTitle}>
              {request.title}
            </Text>
            <Text maxFontSizeMultiplier={MaxFontScale} numberOfLines={1} style={styles.headerArtist}>
              {request.artist}
            </Text>
          </View>
          <Pressable
            onPress={onClose}
            hitSlop={12}
            accessibilityLabel="Close karaoke"
            style={({ pressed }) => [styles.close, pressed && styles.pressed]}>
            <SymbolView
              name={{ ios: 'xmark', android: 'close', web: 'close' }}
              size={18}
              tintColor="#FFFFFF"
              fallback={<Text maxFontSizeMultiplier={MaxFontScale} style={styles.closeGlyph}>✕</Text>}
            />
          </Pressable>
        </View>

        <ScrollView
          ref={scrollRef}
          showsVerticalScrollIndicator={false}
          onScrollBeginDrag={hold}
          onMomentumScrollEnd={hold}
          onContentSizeChange={placeCurrentLine}
          contentContainerStyle={[
            styles.content,
            { paddingTop: height * 0.22, paddingBottom: height * 0.55 },
          ]}>
          {lines.map((line, index) => (
            <Pressable
              key={`${line.timeSec}-${index}`}
              onLayout={(event) => {
                offsets.current[index] = event.nativeEvent.layout.y;
                if (index === active) placeCurrentLine();
              }}
              onPress={() => {
                // A tap is a choice of where to be, so the list follows again.
                heldUntil.current = 0;
                seekTo(line.timeSec).catch(() => {});
              }}
              style={styles.lineRow}>
              {index === active ? (
                <ActiveLine lines={lines} index={index} durationSec={request.durationSec} />
              ) : (
                <Text maxFontSizeMultiplier={MaxFontScale} style={[styles.line, index < active ? styles.linePast : styles.lineUpcoming]}>
                  {line.text || '♪'}
                </Text>
              )}
              {request.showRomaji && line.romaji ? (
                <Text maxFontSizeMultiplier={MaxFontScale} style={[styles.romaji, index === active && styles.romajiActive]}>
                  {line.romaji}
                </Text>
              ) : null}
              {request.translations?.[index] ? (
                <Text maxFontSizeMultiplier={MaxFontScale} style={[styles.romaji, index === active && styles.romajiActive, styles.translation]}>
                  {request.translations[index]}
                </Text>
              ) : null}
            </Pressable>
          ))}
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

/**
 * The line being sung, each word brightening as it is reached.
 *
 * Its own component with its own quicker progress tick, so the rest of the
 * lyrics do not re-render ten times a second for one line's sake.
 */
const ActiveLine = memo(function ActiveLine({
  lines,
  index,
  durationSec,
}: {
  lines: SyncedLine[];
  index: number;
  durationSec?: number;
}) {
  const { position } = useProgress(WORD_TICK_MS);
  const words = useMemo(() => timedWords(lines, index, durationSec), [lines, index, durationSec]);

  if (!lines[index]?.text) return <Text maxFontSizeMultiplier={MaxFontScale} style={[styles.line, styles.lineActive]}>♪</Text>;

  return (
    <Text maxFontSizeMultiplier={MaxFontScale} style={[styles.line, styles.lineActive]}>
      {words.map((word, at) => {
        const length = Math.max(0.05, word.endSec - word.startSec);
        const sung = Math.min(1, Math.max(0, (position - word.startSec) / length));
        const opacity = UNSUNG_OPACITY + (1 - UNSUNG_OPACITY) * sung;
        return (
          <Text key={at} style={{ color: `rgba(255,255,255,${opacity.toFixed(3)})` }}>
            {word.text}
          </Text>
        );
      })}
    </Text>
  );
});

/** The cover's colour taken most of the way to black, so white type reads over it. */
function darken(hex: string): string {
  const value = Number.parseInt(hex.replace('#', ''), 16);
  if (!Number.isFinite(value)) return '#0B0B0F';
  const channel = (shift: number) => Math.round(((value >> shift) & 255) * 0.42);
  return `rgb(${channel(16)},${channel(8)},${channel(0)})`;
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  backdropArt: {
    opacity: 0.55,
  },
  veil: {
    backgroundColor: '#00000073',
  },
  safe: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    paddingHorizontal: 24,
    paddingTop: 8,
    paddingBottom: 8,
  },
  headerText: {
    flex: 1,
    gap: 2,
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '700',
  },
  headerArtist: {
    color: '#FFFFFFA6',
    fontSize: 14,
    lineHeight: 19,
  },
  close: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF26',
  },
  closeGlyph: {
    color: '#FFFFFF',
    fontSize: 16,
  },
  content: {
    paddingHorizontal: 24,
  },
  lineRow: {
    paddingVertical: 12,
  },
  line: {
    fontSize: 32,
    lineHeight: 42,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  lineActive: {
    color: '#FFFFFF',
  },
  linePast: {
    color: '#FFFFFF73',
  },
  lineUpcoming: {
    color: '#FFFFFF59',
  },
  romaji: {
    color: '#FFFFFF59',
    fontSize: 17,
    lineHeight: 23,
    fontWeight: '600',
    marginTop: 4,
  },
  romajiActive: {
    color: '#FFFFFFCC',
  },
  translation: {
    fontStyle: 'italic',
  },
  pressed: {
    opacity: 0.6,
  },
});
