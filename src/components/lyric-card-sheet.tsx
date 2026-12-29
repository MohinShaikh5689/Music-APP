import { Image } from 'expo-image';
import * as Sharing from 'expo-sharing';
import { useCallback, useRef, useState } from 'react';
import { Dimensions, ActivityIndicator, Modal, Pressable, StyleSheet, View } from 'react-native';
import { captureRef } from 'react-native-view-shot';

import { GlassSurface } from '@/components/glass-surface';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { artworkUrl, FULL_ART_PX } from '@/lib/artwork';

export interface LyricCardRequest {
  line: string;
  /** The romanisation under it, where there is one. */
  romaji?: string;
  title: string;
  artist: string;
  artworkUrl?: string;
  /** Shows only while the artwork loads, so a missing one costs nothing. */
  tint?: string | null;
}

interface LyricCardSheetProps {
  request: LyricCardRequest | null;
  onClose: () => void;
}

/** Square, because every place this is likely to be sent shows squares. */
const CARD = Math.min(320, Dimensions.get('window').width - Spacing.four * 2);

/**
 * One line of a song, over its artwork, as a picture worth sending.
 *
 * The card on screen is the thing that gets captured rather than a drawing
 * made separately for export - what someone approves is exactly what they
 * send, and there is only one layout to keep right.
 */
export function LyricCardSheet({ request, onClose }: LyricCardSheetProps) {
  const theme = useTheme();
  const cardRef = useRef<View>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const share = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      if (!(await Sharing.isAvailableAsync())) {
        setError('This device has nothing to share to.');
        return;
      }
      const uri = await captureRef(cardRef, { format: 'png', quality: 1, result: 'tmpfile' });
      await Sharing.shareAsync(uri, { mimeType: 'image/png', UTI: 'public.png' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not make the card');
    } finally {
      setBusy(false);
    }
  }, []);

  const art = artworkUrl(request?.artworkUrl, FULL_ART_PX);

  return (
    <Modal
      visible={!!request}
      animationType="fade"
      transparent
      onRequestClose={onClose}
      statusBarTranslucent>
      <Pressable style={styles.scrim} onPress={onClose} />
      <View style={styles.centre} pointerEvents="box-none">
        {request ? (
          <>
            {/* collapsable={false} is what makes this capturable on Android,
                where a plain view with no drawing of its own is folded away
                before there is anything to take a picture of. */}
            <View
              ref={cardRef}
              collapsable={false}
              style={[styles.card, { backgroundColor: request.tint ?? '#111' }]}>
              {art ? (
                <Image source={{ uri: art }} contentFit="cover" style={styles.art} />
              ) : null}
              {/* The artwork is the ground, not the subject: dimmed so the
                  line stays readable over a busy cover. */}
              <View style={styles.veil} />
              <View style={styles.cardText}>
                <ThemedText style={styles.line} numberOfLines={5}>
                  {request.line}
                </ThemedText>
                {request.romaji ? (
                  <ThemedText style={styles.romaji} numberOfLines={3}>
                    {request.romaji}
                  </ThemedText>
                ) : null}
                <View style={styles.credit}>
                  <ThemedText style={styles.creditTitle} numberOfLines={1}>
                    {request.title}
                  </ThemedText>
                  <ThemedText style={styles.creditArtist} numberOfLines={1}>
                    {request.artist}
                  </ThemedText>
                </View>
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
                    Share this line
                  </ThemedText>
                )}
              </Pressable>
              <Pressable
                onPress={onClose}
                style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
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
          </>
        ) : null}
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
    width: CARD,
    height: CARD,
    borderRadius: Spacing.three,
    overflow: 'hidden',
    justifyContent: 'flex-end',
  },
  art: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  veil: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#000000A6',
  },
  cardText: {
    padding: Spacing.four,
    gap: Spacing.two,
  },
  line: {
    color: '#FFFFFF',
    fontSize: 24,
    lineHeight: 31,
    fontWeight: '700',
  },
  romaji: {
    color: '#FFFFFFB3',
    fontSize: 14,
    lineHeight: 19,
  },
  credit: {
    paddingTop: Spacing.two,
  },
  creditTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    lineHeight: 17,
    fontWeight: '600',
  },
  creditArtist: {
    color: '#FFFFFF99',
    fontSize: 13,
    lineHeight: 17,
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
