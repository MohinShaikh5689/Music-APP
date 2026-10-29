import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

import { PressableScale } from '@/components/pressable-scale';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { artworkUrl, FULL_ART_PX, THUMB_ART_PX } from '@/lib/artwork';
import { friendlyError } from '@/lib/friendly-error';
import {
  getYouTubePlaylistTracks,
  type ArtistSummary,
  type ExploreShelf,
  type HomeItem,
  type TrackSummary,
} from '@/lib/music';
import { playTrack } from '@/lib/player';

const CARD = 148;
const ARTIST = 112;
const SONG_ART = 48;
/** Songs stacked per column, as Apple Music's chart shelves are. */
const SONGS_PER_COLUMN = 4;

/**
 * What tapping something on a shelf does, shared by the Explore tab and a
 * mood's page: a song plays with the rest of its shelf queued after it, an
 * album opens, a playlist plays, an artist opens.
 */
export function useShelfActions() {
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const playSongs = useCallback(async (tracks: TrackSummary[], index: number, busyId: string) => {
    setOpeningId(busyId);
    setError(null);
    try {
      const art = artworkUrl(tracks[index]?.thumbnailUrl, FULL_ART_PX);
      if (art) Image.prefetch(art).catch(() => {});
      await playTrack(tracks[index], { queue: tracks, index });
    } catch (err) {
      setError(friendlyError(err, 'Could not play that'));
    } finally {
      setOpeningId(null);
    }
  }, []);

  const openCard = useCallback(
    async (item: HomeItem) => {
      if (item.kind === 'album') {
        router.push({
          pathname: '/album/[id]',
          params: {
            id: item.id,
            title: item.title,
            subtitle: item.subtitle ?? '',
            thumbnailUrl: item.thumbnailUrl ?? '',
          },
        });
        return;
      }
      setOpeningId(item.id);
      setError(null);
      try {
        const tracks = await getYouTubePlaylistTracks(item.id);
        if (!tracks.length) throw new Error('Nothing to play here');
        await playSongs(tracks, 0, item.id);
      } catch (err) {
        setError(friendlyError(err, 'Could not open that'));
        setOpeningId(null);
      }
    },
    [playSongs]
  );

  const openArtist = useCallback((artist: ArtistSummary) => {
    router.push({
      pathname: '/artist/[id]',
      params: { id: artist.id, name: artist.name, thumbnailUrl: artist.thumbnailUrl ?? '' },
    });
  }, []);

  return { openingId, error, setError, playSongs, openCard, openArtist };
}

type Actions = ReturnType<typeof useShelfActions>;

/** One shelf, drawn by what it holds. */
export function ExploreShelfView({ shelf, actions }: { shelf: ExploreShelf; actions: Actions }) {
  return (
    <View style={styles.shelf}>
      <ThemedText style={styles.shelfTitle} numberOfLines={1}>
        {shelf.title}
      </ThemedText>
      {shelf.kind === 'songs' ? (
        <SongColumns shelf={shelf.items} actions={actions} keyPrefix={shelf.title} />
      ) : shelf.kind === 'artists' ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
          {shelf.items.map((artist) => (
            <ArtistCard key={artist.id} artist={artist} onPress={() => actions.openArtist(artist)} />
          ))}
        </ScrollView>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
          {shelf.items.map((item) => (
            <Card
              key={item.id}
              item={item}
              busy={actions.openingId === item.id}
              onPress={() => actions.openCard(item)}
            />
          ))}
        </ScrollView>
      )}
    </View>
  );
}

function Card({ item, busy, onPress }: { item: HomeItem; busy: boolean; onPress: () => void }) {
  const theme = useTheme();
  return (
    <PressableScale onPress={onPress} style={styles.card}>
      <View>
        <Image
          transition={180}
          source={{ uri: artworkUrl(item.thumbnailUrl, THUMB_ART_PX) }}
          contentFit="cover"
          style={[styles.art, { backgroundColor: theme.backgroundElement }]}
        />
        {busy ? (
          <View style={styles.artBusy}>
            <ActivityIndicator color="#fff" />
          </View>
        ) : null}
      </View>
      <ThemedText type="small" numberOfLines={2} style={styles.cardTitle}>
        {item.title}
      </ThemedText>
      {item.subtitle ? (
        <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
          {item.subtitle}
        </ThemedText>
      ) : null}
    </PressableScale>
  );
}

function ArtistCard({ artist, onPress }: { artist: ArtistSummary; onPress: () => void }) {
  const theme = useTheme();
  return (
    <PressableScale onPress={onPress} style={styles.artistCard}>
      <Image
        transition={180}
        source={{ uri: artworkUrl(artist.thumbnailUrl, THUMB_ART_PX) }}
        contentFit="cover"
        style={[styles.artistArt, { backgroundColor: theme.backgroundElement }]}
      />
      <ThemedText type="small" numberOfLines={1} style={styles.artistName}>
        {artist.name}
      </ThemedText>
    </PressableScale>
  );
}

/**
 * Songs four to a column, the columns side by side, so a chart reads down
 * and pages across, as Apple Music lays out its top songs.
 */
function SongColumns({
  shelf,
  actions,
  keyPrefix,
}: {
  shelf: TrackSummary[];
  actions: Actions;
  keyPrefix: string;
}) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const columnWidth = Math.min(width - Spacing.three * 2 - 28, 420);
  const columns: TrackSummary[][] = [];
  for (let i = 0; i < shelf.length; i += SONGS_PER_COLUMN) {
    columns.push(shelf.slice(i, i + SONGS_PER_COLUMN));
  }
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      snapToInterval={columnWidth + Spacing.three}
      decelerationRate="fast"
      contentContainerStyle={styles.row}>
      {columns.map((column, c) => (
        <View key={`${keyPrefix}-${c}`} style={{ width: columnWidth }}>
          {column.map((track, r) => {
            const index = c * SONGS_PER_COLUMN + r;
            const busyId = `${keyPrefix}-${track.videoId}-${index}`;
            return (
              <PressableScale
                key={busyId}
                scale={0.98}
                onPress={() => actions.playSongs(shelf, index, busyId)}
                style={[
                  styles.songRow,
                  r < column.length - 1 && {
                    borderBottomWidth: StyleSheet.hairlineWidth,
                    borderBottomColor: theme.backgroundSelected,
                  },
                ]}>
                <View>
                  <Image
                    transition={180}
                    source={{ uri: artworkUrl(track.thumbnailUrl, THUMB_ART_PX) }}
                    contentFit="cover"
                    style={[styles.songArt, { backgroundColor: theme.backgroundElement }]}
                  />
                  {actions.openingId === busyId ? (
                    <View style={[styles.artBusy, styles.songArtBusy]}>
                      <ActivityIndicator size="small" color="#fff" />
                    </View>
                  ) : null}
                </View>
                <ThemedText style={styles.rank} themeColor="textSecondary">
                  {index + 1}
                </ThemedText>
                <View style={styles.songText}>
                  <ThemedText numberOfLines={1} style={styles.songTitle}>
                    {track.title}
                  </ThemedText>
                  <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                    {track.artist}
                  </ThemedText>
                </View>
              </PressableScale>
            );
          })}
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  shelf: {
    paddingTop: Spacing.four,
  },
  shelfTitle: {
    fontSize: 22,
    letterSpacing: -0.4,
    lineHeight: 28,
    fontWeight: '700',
    paddingHorizontal: Spacing.three,
    paddingBottom: Spacing.two,
  },
  row: {
    gap: Spacing.three,
    paddingHorizontal: Spacing.three,
  },
  card: {
    width: CARD,
    gap: 2,
  },
  art: {
    width: CARD,
    height: CARD,
    borderRadius: Spacing.two,
    marginBottom: Spacing.one,
  },
  artBusy: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#00000066',
    borderRadius: Spacing.two,
  },
  cardTitle: {
    fontWeight: '600',
  },
  artistCard: {
    width: ARTIST,
    alignItems: 'center',
    gap: Spacing.one + 2,
  },
  artistArt: {
    width: ARTIST,
    height: ARTIST,
    borderRadius: ARTIST / 2,
  },
  artistName: {
    fontWeight: '600',
    textAlign: 'center',
  },
  songRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingVertical: Spacing.two,
  },
  songArt: {
    width: SONG_ART,
    height: SONG_ART,
    borderRadius: Spacing.one + 2,
  },
  songArtBusy: {
    borderRadius: Spacing.one + 2,
  },
  rank: {
    width: 20,
    textAlign: 'center',
    fontWeight: '700',
  },
  songText: {
    flex: 1,
    gap: 1,
  },
  songTitle: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
  },
});
