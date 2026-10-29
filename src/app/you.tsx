import { Image } from 'expo-image';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { GlassSurface } from '@/components/glass-surface';
import { MiniPlayer, useListBottomPadding } from '@/components/mini-player';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useDownloads } from '@/hooks/use-downloads';
import { useTheme } from '@/hooks/use-theme';
import { artworkUrl, THUMB_ART_PX } from '@/lib/artwork';
import { useAuth } from '@/lib/auth';
import { confirmDestructive } from '@/lib/confirm';
import {
  clearHistory,
  clearStats,
  getStatsSnapshot,
  subscribeToStats,
  summarise,
} from '@/lib/history';
import { getHapticsState, hapticsLabel, subscribeToHaptics } from '@/lib/music-haptics';
import { forgetIsrc } from '@/lib/isrc';
import {
  CROSSFADE_CHOICES,
  getCrossfadeSeconds,
  getQueueSnapshot,
  playTrack,
  setCrossfadeSeconds,
  subscribeToQueue,
} from '@/lib/player';
import { getSpotifyCredentials } from '@/lib/spotify';
import {
  applyUpdate,
  checkForUpdate,
  updatesAvailable,
  useUpdates,
  versionLabel,
  type UpdateCheckOutcome,
} from '@/lib/updates';

/**
 * Everything about this listener rather than about the music.
 *
 * Not a profile: there is one account and nobody to show it to. What it is
 * for is the things that had nowhere to live - how much of the phone the
 * downloads take, what has actually been listened to, the Spotify keys that
 * were buried inside the playlist import sheet, and signing out, which was
 * hiding in a menu about playlists.
 */
export default function YouScreen() {
  const theme = useTheme();
  const { session, signOut } = useAuth();
  const downloads = useDownloads();
  const listBottomPadding = useListBottomPadding(false);
  const stats = useSyncExternalStore(subscribeToStats, getStatsSnapshot, getStatsSnapshot);
  const haptics = useSyncExternalStore(subscribeToHaptics, getHapticsState, getHapticsState);
  const queue = useSyncExternalStore(subscribeToQueue, getQueueSnapshot, getQueueSnapshot);
  const [cleared, setCleared] = useState(false);
  const [crossfade, setCrossfade] = useState(getCrossfadeSeconds);
  const { isUpdatePending } = useUpdates();
  const [checking, setChecking] = useState(false);
  const [updateOutcome, setUpdateOutcome] = useState<UpdateCheckOutcome | null>(null);

  const onUpdatePress = useCallback(async () => {
    if (isUpdatePending) {
      applyUpdate().catch(() => {});
      return;
    }
    setChecking(true);
    setUpdateOutcome(await checkForUpdate(true));
    setChecking(false);
  }, [isUpdatePending]);

  const summary = useMemo(() => summarise(stats), [stats]);
  const saved = Object.keys(downloads.tracks).length;
  // Added up from the snapshot rather than read from the store, so the figure
  // moves exactly when the screen redraws and never disagrees with the count
  // above it.
  const bytes = useMemo(
    () => Object.values(downloads.tracks).reduce((total, file) => total + file.bytes, 0),
    [downloads.tracks]
  );
  const playing = queue.tracks[queue.index];

  const onClear = useCallback(async () => {
    const goAhead = await confirmDestructive({
      title: 'Clear listening history?',
      message: 'What you have played, and the tallies on this page, are forgotten.',
      confirmLabel: 'Clear',
    });
    if (!goAhead) return;
    clearHistory();
    clearStats();
    setCleared(true);
  }, []);

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <ScrollView contentContainerStyle={[styles.content, { paddingBottom: listBottomPadding }]}>
          {/* Opened from the picture in the top corner of the tabs, as
              Apple Music's account page is, so it closes the same way. */}
          <View style={styles.titleRow}>
            <ThemedText style={styles.title}>You</ThemedText>
            <Pressable
              onPress={() => router.back()}
              hitSlop={12}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.done,
                { backgroundColor: theme.backgroundElement },
                pressed && styles.pressed,
              ]}>
              <ThemedText type="smallBold">Done</ThemedText>
            </Pressable>
          </View>
          {session?.user.email ? (
            <ThemedText type="small" themeColor="textSecondary">
              {session.user.email}
            </ThemedText>
          ) : null}

          <Card title="Listening">
            <View style={styles.figures}>
              <Figure label="Songs" value={`${summary.songs}`} />
              <Figure label="Plays" value={`${summary.plays}`} />
              <Figure label="Hours" value={hours(summary.seconds)} />
            </View>
            {summary.topSongs.length ? (
              <>
                <ThemedText type="smallBold" themeColor="textSecondary" style={styles.subhead}>
                  Most listened
                </ThemedText>
                {summary.topSongs.map((entry) => (
                  <Pressable
                    key={entry.track.videoId}
                    onPress={() => playTrack(entry.track).catch(() => {})}
                    style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
                    <Image
                      transition={180}
                      source={{ uri: artworkUrl(entry.track.thumbnailUrl, THUMB_ART_PX) }}
                      contentFit="cover"
                      style={[styles.art, { backgroundColor: theme.backgroundElement }]}
                    />
                    <View style={styles.rowText}>
                      <ThemedText numberOfLines={1} style={styles.rowTitle}>
                        {entry.track.title}
                      </ThemedText>
                      <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                        {entry.track.artist}
                      </ThemedText>
                    </View>
                    <ThemedText type="small" themeColor="textSecondary">
                      {minutes(entry.seconds)}
                    </ThemedText>
                  </Pressable>
                ))}
              </>
            ) : (
              <ThemedText type="small" themeColor="textSecondary">
                Nothing counted yet. Play something.
              </ThemedText>
            )}

            {summary.topArtists.length ? (
              <>
                <ThemedText type="smallBold" themeColor="textSecondary" style={styles.subhead}>
                  Most listened artists
                </ThemedText>
                <View style={styles.chips}>
                  {summary.topArtists.map((entry) => (
                    <View
                      key={entry.artist}
                      style={[styles.chip, { backgroundColor: theme.backgroundElement }]}>
                      <ThemedText type="small" numberOfLines={1}>
                        {entry.artist}
                      </ThemedText>
                      <ThemedText type="small" themeColor="textSecondary">
                        {minutes(entry.seconds)}
                      </ThemedText>
                    </View>
                  ))}
                </View>
              </>
            ) : null}
          </Card>

          <Card title="Downloads">
            <Line
              label={saved === 1 ? '1 song on this phone' : `${saved} songs on this phone`}
              value={size(bytes)}
            />
            {downloads.active.length ? (
              <Line
                label="Downloading now"
                value={
                  downloads.active.length === 1
                    ? downloads.active[0].title
                    : `${downloads.active.length} songs`
                }
              />
            ) : null}
            <ThemedText type="small" themeColor="textSecondary">
              Downloads are removed from the playlist they were saved for.
            </ThemedText>
          </Card>

          <Card title="Playback">
            {/* One row that steps through the lengths, rather than a picker:
                there are only a handful, and the value is right there. */}
            <Pressable
              onPress={() => {
                const at = CROSSFADE_CHOICES.indexOf(crossfade);
                const next = CROSSFADE_CHOICES[(at + 1) % CROSSFADE_CHOICES.length];
                setCrossfadeSeconds(next);
                setCrossfade(next);
              }}
              style={({ pressed }) => [styles.tappable, pressed && styles.pressed]}>
              <Line label="Crossfade" value={crossfade ? `${crossfade} seconds` : 'Off'} />
            </Pressable>
            <ThemedText type="small" themeColor="textSecondary">
              Fades a song out and the next one in when it ends on its own. Tap to change.
            </ThemedText>
          </Card>

          <Card title="Music Haptics">
            <Pressable
              onPress={() => Linking.openSettings().catch(() => {})}
              style={({ pressed }) => [styles.tappable, pressed && styles.pressed]}>
              <Line
                label={hapticsLabel(haptics) ?? 'Not available on this device'}
                value="Settings"
              />
            </Pressable>
            {/* The escape hatch for a song that settled on the wrong code.
                Forgetting it makes the next play look it up again from
                nothing, which is the only way back once one is remembered. */}
            <Pressable
              onPress={() => {
                if (!playing) return;
                forgetIsrc(playing.videoId);
                setCleared(true);
              }}
              disabled={!playing}
              style={({ pressed }) => [
                styles.tappable,
                { opacity: playing ? 1 : 0.4 },
                pressed && styles.pressed,
              ]}>
              <Line
                label="Look up the playing song again"
                value={playing ? playing.title : 'Nothing playing'}
              />
            </Pressable>
          </Card>

          <Card title="Spotify">
            <ThemedText type="small" themeColor="textSecondary">
              {getSpotifyCredentials()
                ? 'Keys saved. Whole playlists import, and songs are identified faster.'
                : 'No keys. Imports stop at fifty songs and identifying falls to MusicBrainz.'}
            </ThemedText>
            <Pressable
              onPress={() => router.push('/library')}
              style={({ pressed }) => [styles.tappable, pressed && styles.pressed]}>
              <Line label="Set them in Library, under Import" value="Open" />
            </Pressable>
          </Card>

          <Card title="History">
            <Pressable
              onPress={onClear}
              style={({ pressed }) => [styles.tappable, pressed && styles.pressed]}>
              <ThemedText style={{ color: theme.danger }}>Clear listening history</ThemedText>
            </Pressable>
            {cleared ? (
              <ThemedText type="small" themeColor="textSecondary">
                Done.
              </ThemedText>
            ) : null}
          </Card>

          <Card title="About">
            <Line label="Version" value={versionLabel()} />
            {updatesAvailable() ? (
              <Pressable
                onPress={onUpdatePress}
                disabled={checking}
                style={({ pressed }) => [styles.tappable, pressed && styles.pressed]}>
                <Line
                  label={isUpdatePending ? 'Restart to update' : 'Check for updates'}
                  value={checking ? 'Checking…' : updateNote(updateOutcome)}
                />
              </Pressable>
            ) : null}
          </Card>

          <GlassSurface style={styles.signOut}>
            <Pressable
              onPress={() => signOut().catch(() => {})}
              style={({ pressed }) => [styles.signOutFill, pressed && styles.pressed]}>
              <SymbolView
                name={{
                  ios: 'rectangle.portrait.and.arrow.right',
                  android: 'logout',
                  web: 'logout',
                }}
                size={18}
                tintColor={theme.danger}
                fallback={<ThemedText style={{ color: theme.danger }}>⇥</ThemedText>}
              />
              <ThemedText type="smallBold" style={{ color: theme.danger }}>
                Sign out
              </ThemedText>
            </Pressable>
          </GlassSurface>
        </ScrollView>
      </SafeAreaView>

      <MiniPlayer hasTabBar={false} />
    </ThemedView>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  const theme = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: theme.backgroundElement + '66' }]}>
      <ThemedText style={styles.cardTitle}>{title}</ThemedText>
      {children}
    </View>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.figure}>
      <ThemedText style={styles.figureValue}>{value}</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        {label}
      </ThemedText>
    </View>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.line}>
      <ThemedText style={styles.lineLabel} numberOfLines={2}>
        {label}
      </ThemedText>
      <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
        {value}
      </ThemedText>
    </View>
  );
}

/** One decimal below ten hours, whole numbers after, so it always reads short. */
function hours(seconds: number): string {
  const value = seconds / 3600;
  return value < 10 ? value.toFixed(1) : `${Math.round(value)}`;
}

function minutes(seconds: number): string {
  const value = Math.round(seconds / 60);
  return value < 60 ? `${value}m` : `${Math.floor(value / 60)}h ${value % 60}m`;
}

function size(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return mb < 1024 ? `${mb.toFixed(0)} MB` : `${(mb / 1024).toFixed(1)} GB`;
}

const styles = StyleSheet.create({
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  done: {
    borderRadius: 999,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one + 2,
  },
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
  content: {
    paddingHorizontal: Spacing.three,
    gap: Spacing.three,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
  },
  title: {
    fontSize: 34,
    letterSpacing: -0.8,
    lineHeight: 41,
    fontWeight: '800',
    paddingTop: Spacing.two,
  },
  card: {
    borderRadius: Spacing.three,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  cardTitle: {
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '700',
  },
  subhead: {
    paddingTop: Spacing.two,
  },
  figures: {
    flexDirection: 'row',
    gap: Spacing.four,
  },
  figure: {
    gap: 2,
  },
  figureValue: {
    fontSize: 26,
    letterSpacing: -0.5,
    lineHeight: 32,
    fontWeight: '800',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingVertical: Spacing.one,
  },
  art: {
    width: 40,
    height: 40,
    borderRadius: Spacing.one + 2,
  },
  rowText: {
    flex: 1,
  },
  rowTitle: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '500',
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
    borderRadius: 999,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one + 2,
    maxWidth: '100%',
  },
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.three,
    paddingVertical: Spacing.one,
  },
  lineLabel: {
    flex: 1,
    fontSize: 15,
    lineHeight: 20,
  },
  tappable: {
    borderRadius: Spacing.two,
  },
  signOut: {
    borderRadius: 999,
    overflow: 'hidden',
    alignSelf: 'center',
  },
  signOutFill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.five,
    paddingVertical: Spacing.three,
  },
  pressed: {
    opacity: 0.6,
  },
});

function updateNote(outcome: UpdateCheckOutcome | null): string {
  switch (outcome) {
    case 'up-to-date':
      return 'Up to date';
    case 'offline':
      return 'Offline';
    case 'failed':
      return 'Try again';
    default:
      return '';
  }
}
