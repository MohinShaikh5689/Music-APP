import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { artworkUrl, FULL_ART_PX, THUMB_ART_PX } from '@/lib/artwork';
import { formatDuration } from '@/lib/format-duration';
import { getArtistTracks, type ArtistSummary, type TrackSummary } from '@/lib/music';

interface ArtistScreenProps {
  artist: ArtistSummary | null;
  onClose: () => void;
  onSelectTrack: (track: TrackSummary, index: number, queue: TrackSummary[]) => void;
}

export function ArtistScreen({ artist, onClose, onSelectTrack }: ArtistScreenProps) {
  const theme = useTheme();
  // Keyed by artist id rather than cleared in an effect, so one artist's songs
  // can never be shown under another's name while a fetch is in flight.
  const [tracksFor, setTracksFor] = useState<{ id: string; tracks: TrackSummary[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const artistId = artist?.id;
  const tracks = tracksFor && tracksFor.id === artistId ? tracksFor.tracks : null;
  const loading = !!artistId && tracksFor?.id !== artistId && !error;

  useEffect(() => {
    if (!artistId) return;
    let cancelled = false;
    getArtistTracks(artistId)
      .then((result) => {
        if (!cancelled) setTracksFor({ id: artistId, tracks: result });
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load artist');
      });
    return () => {
      cancelled = true;
    };
  }, [artistId]);

  const heroArt = artworkUrl(artist?.thumbnailUrl, FULL_ART_PX);

  return (
    <Modal
      visible={!!artist}
      animationType="slide"
      presentationStyle={Platform.OS === 'ios' ? 'pageSheet' : 'fullScreen'}
      allowSwipeDismissal
      onRequestClose={onClose}
      onDismiss={onClose}>
      <ThemedView style={styles.container}>
        <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right', 'bottom']}>
          <Pressable onPress={onClose} accessibilityLabel="Close artist" hitSlop={16}>
            <View style={[styles.grabber, { backgroundColor: theme.textSecondary }]} />
          </Pressable>

          <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
            <View style={styles.header}>
              {heroArt ? (
                <Image source={{ uri: heroArt }} contentFit="cover" style={styles.heroArt} />
              ) : (
                <View style={[styles.heroArt, { backgroundColor: theme.backgroundElement }]} />
              )}
              <ThemedText style={styles.name} numberOfLines={2}>
                {artist?.name ?? ''}
              </ThemedText>
              {artist?.subtitle ? (
                <ThemedText type="small" themeColor="textSecondary">
                  {artist.subtitle}
                </ThemedText>
              ) : null}
            </View>

            {error && (
              <View style={[styles.errorBanner, { backgroundColor: theme.danger + '1A' }]}>
                <ThemedText type="small" style={{ color: theme.danger }}>
                  {error}
                </ThemedText>
              </View>
            )}

            {loading && <ActivityIndicator color={theme.accent} style={styles.loader} />}

            {tracks && (
              <>
                <ThemedText style={styles.sectionTitle}>Top songs</ThemedText>
                {tracks.length === 0 ? (
                  <ThemedText themeColor="textSecondary">No songs available</ThemedText>
                ) : (
                  tracks.map((item, index) => {
                    const duration = formatDuration(item.durationSeconds);
                    return (
                      <Pressable
                        key={item.videoId}
                        // Playing from here makes this artist's songs the
                        // queue, so next/previous stay within the artist.
                        onPress={() => onSelectTrack(item, index, tracks)}
                        style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
                        <Image
                          source={{ uri: artworkUrl(item.thumbnailUrl, THUMB_ART_PX) }}
                          contentFit="cover"
                          style={styles.rowArt}
                        />
                        <View style={styles.rowText}>
                          <ThemedText numberOfLines={1} style={styles.rowTitle}>
                            {item.title}
                          </ThemedText>
                          <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                            {item.album ?? item.artist}
                          </ThemedText>
                        </View>
                        {duration && (
                          <ThemedText type="small" themeColor="textSecondary">
                            {duration}
                          </ThemedText>
                        )}
                      </Pressable>
                    );
                  })
                )}
              </>
            )}
          </ScrollView>
        </SafeAreaView>
      </ThemedView>
    </Modal>
  );
}

export function ArtistRow({
  artist,
  onPress,
}: {
  artist: ArtistSummary;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
      {artist.thumbnailUrl ? (
        <Image
          source={{ uri: artworkUrl(artist.thumbnailUrl, THUMB_ART_PX) }}
          contentFit="cover"
          style={styles.artistAvatar}
        />
      ) : (
        <View style={[styles.artistAvatar, { backgroundColor: theme.backgroundElement }]} />
      )}
      <View style={styles.rowText}>
        <ThemedText numberOfLines={1} style={styles.rowTitle}>
          {artist.name}
        </ThemedText>
        {artist.subtitle ? (
          <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
            {artist.subtitle}
          </ThemedText>
        ) : null}
      </View>
      <SymbolView
        name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
        size={14}
        tintColor={theme.textSecondary}
        fallback={<ThemedText themeColor="textSecondary">›</ThemedText>}
      />
    </Pressable>
  );
}

const ARTIST_AVATAR = 52;

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
    paddingHorizontal: Spacing.three,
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
  content: {
    paddingBottom: Spacing.five,
  },
  header: {
    alignItems: 'center',
    gap: Spacing.one,
    paddingVertical: Spacing.four,
  },
  heroArt: {
    width: 140,
    height: 140,
    borderRadius: 70,
    marginBottom: Spacing.two,
  },
  name: {
    fontSize: 26,
    lineHeight: 32,
    fontWeight: '700',
    textAlign: 'center',
  },
  sectionTitle: {
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '700',
    paddingBottom: Spacing.two,
  },
  loader: {
    paddingVertical: Spacing.five,
  },
  errorBanner: {
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    marginBottom: Spacing.three,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingVertical: Spacing.two,
  },
  pressed: {
    opacity: 0.6,
  },
  rowArt: {
    width: 52,
    height: 52,
    borderRadius: Spacing.one + 2,
  },
  artistAvatar: {
    width: ARTIST_AVATAR,
    height: ARTIST_AVATAR,
    borderRadius: ARTIST_AVATAR / 2,
  },
  rowText: {
    flex: 1,
    gap: 1,
  },
  rowTitle: {
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '500',
  },
});
