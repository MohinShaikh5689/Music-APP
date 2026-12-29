import { Image } from 'expo-image';
import * as Sharing from 'expo-sharing';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { captureRef } from 'react-native-view-shot';

import { FULL_FADE_GRADIENT_URI } from '@/components/backdrop-gradient';
import { GlassSurface } from '@/components/glass-surface';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { artworkUrl, FULL_ART_PX, THUMB_ART_PX } from '@/lib/artwork';
import { averageArtworkColor } from '@/lib/artwork-color';

export interface SongCardRequest {
  videoId: string;
  title: string;
  artist: string;
  artworkUrl?: string;
}

interface SongCardSheetProps {
  request: SongCardRequest | null;
  onClose: () => void;
}

/** A story's shape and size, which is where a card like this is posted. */
const EXPORT_WIDTH = 1080;
const EXPORT_HEIGHT = 1920;
/** The width every measurement on the card is written against, then scaled. */
const DESIGN_WIDTH = 300;
const BAR_COUNT = 40;
/** The share of the bars drawn as already played, so it reads as a song mid-way. */
const PLAYED_SHARE = 0.38;

/**
 * The whole song as a picture for a story: its cover large, its name, and a
 * waveform under it.
 *
 * Like the lyric card, the card on screen is the thing captured, so what is
 * approved is exactly what is sent. It is captured at story size rather than
 * at the size it is shown, so it is sharp when posted.
 */
export function SongCardSheet({ request, onClose }: SongCardSheetProps) {
  return (
    <Modal
      visible={!!request}
      animationType="fade"
      transparent
      onRequestClose={onClose}
      statusBarTranslucent>
      {request ? <SongCard request={request} onClose={onClose} /> : null}
    </Modal>
  );
}

function SongCard({ request, onClose }: { request: SongCardRequest; onClose: () => void }) {
  const theme = useTheme();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const cardRef = useRef<View>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // As large as fits with the buttons under it, never wider than a phone's
  // worth, and always exactly nine by sixteen.
  const cardWidth = Math.min(
    screenWidth - Spacing.four * 2,
    ((screenHeight - 220) * 9) / 16,
    340
  );
  const cardHeight = (cardWidth * 16) / 9;
  const scale = cardWidth / DESIGN_WIDTH;

  const cover = artworkUrl(request.artworkUrl, FULL_ART_PX);
  const sample = artworkUrl(request.artworkUrl, THUMB_ART_PX);
  const [tintFor, setTintFor] = useState<{ uri: string; colour: string | null } | null>(null);
  useEffect(() => {
    if (!sample) return;
    let cancelled = false;
    averageArtworkColor(sample).then((colour) => {
      if (!cancelled) setTintFor({ uri: sample, colour });
    });
    return () => {
      cancelled = true;
    };
  }, [sample]);
  const tint = tintFor && tintFor.uri === sample ? tintFor.colour : null;

  const bars = useMemo(() => waveformFor(request.videoId, BAR_COUNT), [request.videoId]);

  const share = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      if (!(await Sharing.isAvailableAsync())) {
        setError('This device has nothing to share to.');
        return;
      }
      const uri = await captureRef(cardRef, {
        format: 'png',
        quality: 1,
        result: 'tmpfile',
        width: EXPORT_WIDTH,
        height: EXPORT_HEIGHT,
      });
      await Sharing.shareAsync(uri, { mimeType: 'image/png', UTI: 'public.png' });
    } catch (err) {
      console.warn('Could not make the song card', err);
      setError('Could not make the card. Try again.');
    } finally {
      setBusy(false);
    }
  }, []);

  return (
    <>
      <Pressable style={styles.scrim} onPress={onClose} />
      <View style={styles.centre} pointerEvents="box-none">
        {/* collapsable={false} keeps the view real on Android, where one
            with nothing of its own to draw is folded away before capture. */}
        <View
          ref={cardRef}
          collapsable={false}
          style={[
            styles.card,
            { width: cardWidth, height: cardHeight, backgroundColor: tint ?? '#1A1A1F' },
          ]}>
          {cover ? (
            <Image
              source={{ uri: cover }}
              blurRadius={60}
              contentFit="cover"
              style={[StyleSheet.absoluteFill, styles.backdropArt]}
            />
          ) : null}
          <View style={[StyleSheet.absoluteFill, styles.veil]} />
          <Image
            source={{ uri: FULL_FADE_GRADIENT_URI }}
            contentFit="fill"
            tintColor="#000000"
            style={styles.fade}
          />

          <View style={[styles.body, { padding: 24 * scale }]}>
            <View style={styles.coverWrap}>
              {cover ? (
                <Image
                  source={{ uri: cover }}
                  contentFit="cover"
                  style={{
                    width: cardWidth * 0.74,
                    height: cardWidth * 0.74,
                    borderRadius: 14 * scale,
                  }}
                />
              ) : (
                <View
                  style={{
                    width: cardWidth * 0.74,
                    height: cardWidth * 0.74,
                    borderRadius: 14 * scale,
                    backgroundColor: '#FFFFFF1F',
                  }}
                />
              )}
            </View>

            <View style={[styles.credit, { gap: 4 * scale, marginTop: 26 * scale }]}>
              <Text
                // Part of a picture drawn to scale, which the text has to fit.
                allowFontScaling={false}
                numberOfLines={2}
                style={[styles.title, { fontSize: 24 * scale, lineHeight: 30 * scale }]}>
                {request.title}
              </Text>
              <Text
                // Part of a picture drawn to scale, which the text has to fit.
                allowFontScaling={false}
                numberOfLines={1}
                style={[styles.artist, { fontSize: 16 * scale, lineHeight: 21 * scale }]}>
                {request.artist}
              </Text>
            </View>

            <View style={[styles.wave, { height: 46 * scale, gap: 2.5 * scale, marginTop: 22 * scale }]}>
              {bars.map((level, index) => (
                <View
                  key={index}
                  style={{
                    flex: 1,
                    height: `${Math.round(level * 100)}%`,
                    borderRadius: 2 * scale,
                    backgroundColor: index < BAR_COUNT * PLAYED_SHARE ? '#FFFFFF' : '#FFFFFF59',
                  }}
                />
              ))}
            </View>

            <Text allowFontScaling={false} style={[styles.mark, { fontSize: 12 * scale, marginTop: 18 * scale }]}>
              ♪ Tactus
            </Text>
          </View>
        </View>

        <GlassSurface style={styles.actions}>
          <Pressable
            onPress={share}
            disabled={busy}
            style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
            {busy ? (
              <ActivityIndicator size="small" color={theme.accent} />
            ) : (
              <ThemedText type="smallBold" style={{ color: theme.accent }}>
                Share to a story
              </ThemedText>
            )}
          </Pressable>
          <Pressable onPress={onClose} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
            <ThemedText type="smallBold" themeColor="textSecondary">
              Done
            </ThemedText>
          </Pressable>
        </GlassSurface>

        {error ? (
          <ThemedText type="small" style={{ color: theme.danger }}>
            {error}
          </ThemedText>
        ) : null}
      </View>
    </>
  );
}

/**
 * A waveform-shaped row of bars for a song.
 *
 * Drawn, not measured: reading the real audio would mean decoding the song,
 * and nothing about a picture for a story needs it to be exact. It is seeded
 * from the song's id, so the same song always gets the same shape, and shaped
 * like music - quieter at the ends, with neighbouring bars related rather
 * than random noise.
 */
function waveformFor(seedText: string, count: number): number[] {
  // FNV-1a, to turn the id into a seed.
  let seed = 2166136261;
  for (let at = 0; at < seedText.length; at += 1) {
    seed ^= seedText.charCodeAt(at);
    seed = Math.imul(seed, 16777619);
  }
  // mulberry32, a small generator that gives the same run for the same seed.
  const next = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  const raw = Array.from({ length: count }, () => next());
  return raw.map((_value, index) => {
    const neighbours = [raw[index - 1], raw[index], raw[index + 1]].filter((v) => v != null);
    const smooth = neighbours.reduce((sum, v) => sum + v, 0) / neighbours.length;
    const envelope = 0.55 + 0.45 * Math.sin((Math.PI * (index + 0.5)) / count);
    return Math.max(0.12, Math.min(1, smooth * envelope * 1.35));
  });
}

const styles = StyleSheet.create({
  scrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#000000BF',
  },
  centre: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.three,
    padding: Spacing.four,
  },
  card: {
    borderRadius: Spacing.three,
    overflow: 'hidden',
  },
  backdropArt: {
    opacity: 0.7,
  },
  veil: {
    backgroundColor: '#00000040',
  },
  fade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '60%',
    opacity: 0.75,
  },
  body: {
    flex: 1,
    justifyContent: 'center',
  },
  coverWrap: {
    alignItems: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.45,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 12 },
    elevation: 12,
  },
  credit: {
    alignSelf: 'stretch',
  },
  title: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  artist: {
    color: '#FFFFFFB3',
    fontWeight: '600',
  },
  wave: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  mark: {
    color: '#FFFFFF8C',
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  actions: {
    flexDirection: 'row',
    borderRadius: 999,
    overflow: 'hidden',
  },
  action: {
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.three,
  },
  pressed: {
    opacity: 0.6,
  },
});
