import { Image } from 'expo-image';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Dimensions, StyleSheet, View } from 'react-native';

import { FilledIcon } from '@/components/filled-icon';
import { PressableScale } from '@/components/pressable-scale';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { artworkUrl, THUMB_ART_PX } from '@/lib/artwork';
import { averageArtworkColor } from '@/lib/artwork-color';
import type { TrackSummary } from '@/lib/music';
import { pagePalette } from '@/lib/player-palette';

/** Before the cover's colour is read, or when it has none to give. */
const FALLBACK_COLOUR = '#B3122B';
/** Smaller covers on a narrow phone, so the title keeps its two lines. */
const NARROW = Dimensions.get('window').width < 350;
const COVER = NARROW ? 50 : 64;
const COVER_GAP = 4;

/** Today's mix as the one big thing on Home: its covers, and a button to play it. */
export function DailyMixCard({
  tracks,
  busy,
  onPlay,
}: {
  tracks: TrackSummary[];
  busy: boolean;
  onPlay: () => void;
}) {
  const lead = artworkUrl(tracks[0]?.thumbnailUrl, THUMB_ART_PX);
  const [colourFor, setColourFor] = useState<{ uri: string; colour: string | null } | null>(null);
  useEffect(() => {
    if (!lead) return;
    let cancelled = false;
    averageArtworkColor(lead).then((colour) => {
      if (!cancelled) setColourFor({ uri: lead, colour });
    });
    return () => {
      cancelled = true;
    };
  }, [lead]);
  const colour = colourFor?.uri === lead ? colourFor?.colour : null;
  const palette = useMemo(() => pagePalette(colour ?? FALLBACK_COLOUR), [colour]);

  return (
    <PressableScale
      onPress={onPlay}
      scale={0.98}
      accessibilityRole="button"
      accessibilityLabel="Play today's songs made for you"
      style={[styles.card, { backgroundColor: palette.background }]}>
      <View style={styles.words}>
        <ThemedText style={[styles.title, { color: palette.text }]} numberOfLines={2}>
          Made for you today
        </ThemedText>
        <ThemedText type="small" style={{ color: palette.textSecondary }} numberOfLines={1}>
          New every day
        </ThemedText>
        <View style={[styles.play, { backgroundColor: palette.text }]}>
          {busy ? (
            <ActivityIndicator size="small" color={palette.background} />
          ) : (
            <FilledIcon name="play" size={20} color={palette.background} />
          )}
          <ThemedText type="smallBold" style={{ color: palette.background }}>
            Play
          </ThemedText>
        </View>
      </View>
      <View style={styles.covers}>
        {tracks.slice(0, 4).map((track) => (
          <Image
            key={track.videoId}
            transition={180}
            source={{ uri: artworkUrl(track.thumbnailUrl, THUMB_ART_PX) }}
            contentFit="cover"
            style={[styles.cover, { backgroundColor: palette.backgroundElement }]}
          />
        ))}
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    marginHorizontal: Spacing.three,
    marginBottom: Spacing.three,
    padding: Spacing.three,
    borderRadius: 24,
    overflow: 'hidden',
  },
  words: {
    flex: 1,
    alignItems: 'flex-start',
    gap: Spacing.one,
  },
  title: {
    fontSize: NARROW ? 21 : 24,
    lineHeight: NARROW ? 26 : 29,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  play: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
    height: 40,
    paddingLeft: Spacing.three - 4,
    paddingRight: Spacing.three + 2,
    borderRadius: 20,
    marginTop: Spacing.two,
  },
  covers: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    width: COVER * 2 + COVER_GAP,
    gap: COVER_GAP,
    borderRadius: 14,
    overflow: 'hidden',
  },
  cover: {
    width: COVER,
    height: COVER,
  },
});
