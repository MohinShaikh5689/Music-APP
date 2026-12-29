import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import type { ComponentProps } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, { FadeOut, Keyframe } from 'react-native-reanimated';

import { GlassSurface } from '@/components/glass-surface';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useDownloads } from '@/hooks/use-downloads';
import { useTheme } from '@/hooks/use-theme';
import { artworkUrl, THUMB_ART_PX } from '@/lib/artwork';
import { toggleTrackDownload } from '@/lib/toggle-download';
import type { TrackSummary } from '@/lib/music';

export interface TrackAction {
  key: string;
  label: string;
  /** Per-platform symbol name, the same shape SymbolView takes. */
  icon: ComponentProps<typeof SymbolView>['name'];
  /** Drawn in the danger colour, for anything that takes something away. */
  destructive?: boolean;
  onPress: (track: TrackSummary) => void;
}

interface TrackActionsSheetProps {
  /** The song the actions apply to. Null closes the sheet. */
  track: TrackSummary | null;
  actions: TrackAction[];
  onClose: () => void;
}

/** Long enough to read as growing out of the row, short enough not to wait. */
const OPEN_MS = 170;
const CLOSE_MS = 120;
/** Where it starts, so it swells into place rather than appearing at size. */
const OPEN_FROM = 0.92;
/** Wide enough for a song title, narrow enough to read as a menu. */
const CARD_WIDTH = 360;

/**
 * Written out rather than using FadeIn: what makes this read as a menu opening
 * rather than a dialog appearing is the scale, and the ready-made entrances
 * either only touch opacity or start from nothing.
 */
const OPEN = new Keyframe({
  0: { opacity: 0, transform: [{ scale: OPEN_FROM }] },
  100: { opacity: 1, transform: [{ scale: 1 }] },
}).duration(OPEN_MS);

/**
 * What can be done to one song, behind the row's "..." button.
 *
 * The alternative was a button per action sitting in the row itself, which is
 * how removing a song used to work - and a row is a small place to put
 * something irreversible next to something as ordinary as playing it.
 *
 * A panel in the middle of the screen rather than a sheet off the bottom edge:
 * this is a menu belonging to one row, not a second screen, and the bottom of
 * the display already belongs to the player.
 */
export function TrackActionsSheet({ track, actions, onClose }: TrackActionsSheetProps) {
  const theme = useTheme();
  const { height } = useWindowDimensions();
  const downloads = useDownloads();
  const saved = !!track && track.videoId in downloads.tracks;
  const saving =
    !!track &&
    (downloads.pending.includes(track.videoId) ||
      downloads.active.some((item) => item.videoId === track.videoId));

  // Offered on every song rather than added by each screen, so there is no
  // menu a song cannot be downloaded from. The screens that deal in downloads
  // themselves bring their own.
  const offersDownload =
    Platform.OS !== 'web' &&
    !actions.some((action) => action.key === 'download' || action.label === 'Remove download');
  const rows: TrackAction[] = offersDownload
    ? [
        {
          key: 'download',
          label: saved ? 'Remove download' : saving ? 'Cancel download' : 'Download',
          icon: saved
            ? { ios: 'arrow.down.circle.fill', android: 'download_done', web: 'download_done' }
            : { ios: 'arrow.down.circle', android: 'download', web: 'download' },
          onPress: (song) => {
            onClose();
            toggleTrackDownload(song);
          },
        },
        ...actions,
      ]
    : actions;

  return (
    <Modal visible={!!track} animationType="fade" transparent onRequestClose={onClose}>
      <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel="Close" />
      <View style={styles.centre} pointerEvents="box-none">
        <Animated.View
          entering={OPEN}
          exiting={FadeOut.duration(CLOSE_MS)}
          style={styles.cardWrap}>
          <GlassSurface style={styles.card}>
            {track && (
              <View style={styles.header}>
                <Image
                  source={{ uri: artworkUrl(track.thumbnailUrl, THUMB_ART_PX) }}
                  recyclingKey={track.videoId}
                  contentFit="cover"
                  style={[styles.art, { backgroundColor: theme.backgroundElement }]}
                />
                <View style={styles.headerText}>
                  <ThemedText numberOfLines={1} style={styles.title}>
                    {track.title}
                  </ThemedText>
                  <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                    {track.artist}
                  </ThemedText>
                </View>
              </View>
            )}

            <View style={[styles.rule, { backgroundColor: theme.text + '1F' }]} />

            {/* Scrolls when the menu is taller than a short screen has room for. */}
            <ScrollView
              style={{ maxHeight: height * 0.62 }}
              bounces={false}
              showsVerticalScrollIndicator={false}>
            {rows.map((action) => (
              <Pressable
                key={action.key}
                onPress={() => track && action.onPress(track)}
                accessibilityRole="button"
                style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
                <SymbolView
                  name={action.icon}
                  size={22}
                  tintColor={action.destructive ? theme.danger : theme.text}
                  fallback={<ThemedText themeColor="textSecondary">•</ThemedText>}
                />
                <ThemedText style={{ color: action.destructive ? theme.danger : theme.text }}>
                  {action.label}
                </ThemedText>
              </Pressable>
            ))}
            </ScrollView>
          </GlassSurface>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    // Lighter than a sheet's: the glass takes its material from what is behind
    // it, and a heavy scrim would leave it with nothing to work from.
    backgroundColor: '#00000059',
  },
  centre: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.four,
  },
  cardWrap: {
    width: '100%',
    maxWidth: CARD_WIDTH,
    // The shadow belongs out here: the card itself clips to its own corners.
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 12 },
    elevation: 12,
  },
  card: {
    borderRadius: Spacing.four,
    overflow: 'hidden',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.three,
    gap: Spacing.two,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
  },
  art: {
    width: 48,
    height: 48,
    borderRadius: Spacing.one + 2,
  },
  headerText: {
    flex: 1,
    gap: 1,
  },
  title: {
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '600',
  },
  rule: {
    height: StyleSheet.hairlineWidth,
  },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    // A comfortable target: this is the only way to reach these actions now.
    minHeight: 52,
  },
  pressed: {
    opacity: 0.6,
  },
});
