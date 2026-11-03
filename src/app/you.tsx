import { Image } from 'expo-image';
import { router } from 'expo-router';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { GlassSurface } from '@/components/glass-surface';
import { MiniPlayer, useListBottomPadding } from '@/components/mini-player';
import { SettingsRow, SettingsSection } from '@/components/settings-list';
import { MATERIAL, ripple } from '@/lib/ripple';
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
  const [historyCleared, setHistoryCleared] = useState(false);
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
    setHistoryCleared(true);
  }, []);

  const email = session?.user.email ?? '';
  const initial = (email || '?').charAt(0).toUpperCase();
  const since = session?.user.created_at
    ? new Date(session.user.created_at).toLocaleDateString(undefined, {
        month: 'long',
        year: 'numeric',
      })
    : null;

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.content, { paddingBottom: listBottomPadding }]}>
          {/* Opened from the picture in the top corner of the tabs, as
              Apple Music's account page is, so it closes the same way. */}
          <View style={styles.topBar}>
            <Pressable
              onPress={() => router.back()}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel="Close"
              style={({ pressed }) => pressed && styles.pressed}>
              <GlassSurface style={styles.close}>
                <SymbolView
                  name={{ ios: 'xmark', android: 'close', web: 'close' }}
                  size={15}
                  weight="semibold"
                  tintColor={theme.text}
                />
              </GlassSurface>
            </Pressable>
          </View>

          <View style={styles.profile}>
            <View style={styles.avatar}>
              <ThemedText style={styles.avatarInitial}>{initial}</ThemedText>
            </View>
            <ThemedText style={styles.email} numberOfLines={1}>
              {email}
            </ThemedText>
            {since ? (
              <ThemedText type="small" themeColor="textSecondary">
                Listening since {since}
              </ThemedText>
            ) : null}
          </View>

          <View style={styles.figures}>
            <Figure
              icon={{ ios: 'music.note', android: 'music_note', web: 'music_note' }}
              colour="#FF2D55"
              label="Songs"
              value={`${summary.songs}`}
            />
            <Figure
              icon={{ ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }}
              colour="#AF52DE"
              label="Plays"
              value={`${summary.plays}`}
            />
            <Figure
              icon={{ ios: 'clock.fill', android: 'schedule', web: 'schedule' }}
              colour="#FF9500"
              label="Hours"
              value={hours(summary.seconds)}
            />
          </View>

          <View style={styles.block}>
            <ThemedText style={styles.blockTitle}>Most listened</ThemedText>
            {summary.topSongs.length ? (
              <View style={[styles.listCard, { backgroundColor: theme.backgroundElement }]}>
                {summary.topSongs.map((entry, index) => (
                  <Pressable
                    key={entry.track.videoId}
                    onPress={() => playTrack(entry.track).catch(() => {})}
                    android_ripple={ripple(theme.text + '1F')}
                    style={({ pressed }) => [
                      styles.row,
                      pressed && !MATERIAL && { backgroundColor: theme.backgroundSelected },
                    ]}>
                    <ThemedText themeColor="textSecondary" style={styles.rank}>
                      {index + 1}
                    </ThemedText>
                    <Image
                      transition={180}
                      source={{ uri: artworkUrl(entry.track.thumbnailUrl, THUMB_ART_PX) }}
                      contentFit="cover"
                      style={[styles.art, { backgroundColor: theme.backgroundSelected }]}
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
              </View>
            ) : (
              <View style={[styles.empty, { backgroundColor: theme.backgroundElement }]}>
                <SymbolView
                  name={{ ios: 'chart.bar.fill', android: 'bar_chart', web: 'bar_chart' }}
                  size={22}
                  tintColor={theme.textSecondary}
                />
                <ThemedText type="small" themeColor="textSecondary" style={styles.emptyText}>
                  Nothing counted yet. What you play shows up here.
                </ThemedText>
              </View>
            )}

            {summary.topArtists.length ? (
              <View style={styles.chips}>
                {summary.topArtists.map((entry) => (
                  <View
                    key={entry.artist}
                    style={[styles.chip, { backgroundColor: theme.backgroundElement }]}>
                    <View style={[styles.chipDot, { backgroundColor: theme.accent }]}>
                      <ThemedText style={styles.chipInitial}>
                        {entry.artist.charAt(0).toUpperCase()}
                      </ThemedText>
                    </View>
                    <ThemedText type="small" numberOfLines={1} style={styles.chipName}>
                      {entry.artist}
                    </ThemedText>
                    <ThemedText type="small" themeColor="textSecondary">
                      {minutes(entry.seconds)}
                    </ThemedText>
                  </View>
                ))}
              </View>
            ) : null}
          </View>

          <SettingsSection
            title="Downloads"
            footer="Downloads are removed with the playlist they were saved for.">
            <SettingsRow
              icon={{ ios: 'arrow.down.circle.fill', android: 'download', web: 'download' }}
              colour="#34C759"
              label={saved === 1 ? '1 song on this phone' : `${saved} songs on this phone`}
              value={size(bytes)}
            />
            {downloads.active.length ? (
              <SettingsRow
                icon={{ ios: 'icloud.and.arrow.down.fill', android: 'downloading', web: 'download' }}
                colour="#0A84FF"
                label="Downloading now"
                value={
                  downloads.active.length === 1
                    ? downloads.active[0].title
                    : `${downloads.active.length} songs`
                }
                busy={false}
              />
            ) : null}
          </SettingsSection>

          <SettingsSection
            title="Playback"
            footer="Crossfade blends a song into the next when it ends on its own. Tap to change.">
            {/* One row that steps through the lengths, rather than a picker:
                there are only a handful, and the value is right there. */}
            <SettingsRow
              icon={{ ios: 'arrow.triangle.merge', android: 'merge', web: 'merge' }}
              colour="#FF9500"
              label="Crossfade"
              value={crossfade ? `${crossfade} sec` : 'Off'}
              chevron={false}
              onPress={() => {
                const at = CROSSFADE_CHOICES.indexOf(crossfade);
                const next = CROSSFADE_CHOICES[(at + 1) % CROSSFADE_CHOICES.length];
                setCrossfadeSeconds(next);
                setCrossfade(next);
              }}
            />
            <SettingsRow
              icon={{ ios: 'iphone.radiowaves.left.and.right', android: 'vibration', web: 'vibration' }}
              colour="#FF2D55"
              label="Music Haptics"
              value={hapticsLabel(haptics) ?? 'Not available'}
              onPress={() => Linking.openSettings().catch(() => {})}
            />
            {/* The escape hatch for a song that settled on the wrong code.
                Forgetting it makes the next play look it up again from
                nothing, which is the only way back once one is remembered. */}
            <SettingsRow
              icon={{ ios: 'arrow.clockwise', android: 'refresh', web: 'refresh' }}
              colour="#5E5CE6"
              label={cleared ? 'Will look it up again' : 'Re-identify the playing song'}
              value={playing ? playing.title : 'Nothing playing'}
              chevron={false}
              disabled={!playing}
              onPress={() => {
                if (!playing) return;
                forgetIsrc(playing.videoId);
                setCleared(true);
              }}
            />
          </SettingsSection>

          <SettingsSection
            title="Import"
            footer={
              getSpotifyCredentials()
                ? 'Keys saved: whole playlists import, and songs are identified faster.'
                : 'Without keys, imports stop at fifty songs and identifying falls to MusicBrainz.'
            }>
            <SettingsRow
              icon={{ ios: 'square.and.arrow.down.fill', android: 'input', web: 'input' }}
              colour="#1DB954"
              label="Spotify keys"
              value={getSpotifyCredentials() ? 'Saved' : 'Not set'}
              onPress={() => router.push('/library')}
            />
          </SettingsSection>

          <SettingsSection title="About">
            <SettingsRow
              icon={{ ios: 'info', android: 'info', web: 'info' }}
              colour="#8E8E93"
              label="Version"
              value={versionLabel()}
            />
            {updatesAvailable() ? (
              <SettingsRow
                icon={{ ios: 'arrow.down.app.fill', android: 'system_update', web: 'update' }}
                colour="#0A84FF"
                label={isUpdatePending ? 'Restart to update' : 'Check for updates'}
                value={updateNote(updateOutcome)}
                busy={checking}
                chevron={false}
                onPress={onUpdatePress}
              />
            ) : null}
          </SettingsSection>

          <SettingsSection>
            <SettingsRow
              icon={{ ios: 'trash.fill', android: 'delete', web: 'delete' }}
              colour="#FF3B30"
              label={historyCleared ? 'History cleared' : 'Clear listening history'}
              destructive
              chevron={false}
              onPress={onClear}
            />
            <SettingsRow
              icon={{
                ios: 'rectangle.portrait.and.arrow.right',
                android: 'logout',
                web: 'logout',
              }}
              colour="#FF3B30"
              label="Sign out"
              destructive
              chevron={false}
              onPress={() => signOut().catch(() => {})}
            />
          </SettingsSection>
        </ScrollView>
      </SafeAreaView>

      <MiniPlayer hasTabBar={false} />
    </ThemedView>
  );
}

function Figure({
  icon,
  colour,
  label,
  value,
}: {
  icon: SymbolViewProps['name'];
  colour: string;
  label: string;
  value: string;
}) {
  const theme = useTheme();
  return (
    <View style={[styles.figure, { backgroundColor: theme.backgroundElement }]}>
      <View style={[styles.figureIcon, { backgroundColor: colour + '2E' }]}>
        <SymbolView name={icon} size={15} tintColor={colour} />
      </View>
      <ThemedText style={styles.figureValue} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        {label}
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
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
  content: {
    paddingHorizontal: Spacing.three,
    gap: Spacing.four,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingTop: Spacing.two,
    marginBottom: -Spacing.four,
  },
  close: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  profile: {
    alignItems: 'center',
    gap: Spacing.one,
  },
  avatar: {
    width: 92,
    height: 92,
    borderRadius: 46,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.two,
    experimental_backgroundImage: 'linear-gradient(135deg, #FF4A63, #B3122B)',
    // Under the gradient, so Android has a surface to cast elevation from.
    backgroundColor: '#D41E3A',
    elevation: 8,
    shadowColor: '#FF2D4D',
    shadowOpacity: 0.4,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 8 },
  },
  avatarInitial: {
    color: '#FFFFFF',
    fontSize: 40,
    lineHeight: 46,
    fontWeight: '700',
  },
  email: {
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  figures: {
    flexDirection: 'row',
    gap: Spacing.two + 2,
  },
  figure: {
    flex: 1,
    borderRadius: 16,
    padding: Spacing.three - 2,
    gap: 2,
  },
  figureIcon: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.two,
  },
  figureValue: {
    fontSize: 26,
    letterSpacing: -0.6,
    lineHeight: 32,
    fontWeight: '800',
  },
  block: {
    gap: Spacing.two + 2,
  },
  blockTitle: {
    fontSize: 22,
    letterSpacing: -0.4,
    lineHeight: 28,
    fontWeight: '700',
  },
  listCard: {
    borderRadius: 14,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three - 4,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  rank: {
    width: 16,
    textAlign: 'center',
    fontWeight: '700',
  },
  art: {
    width: 44,
    height: 44,
    borderRadius: 8,
  },
  rowText: {
    flex: 1,
  },
  rowTitle: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
  },
  empty: {
    borderRadius: 14,
    padding: Spacing.four,
    alignItems: 'center',
    gap: Spacing.two,
  },
  emptyText: {
    textAlign: 'center',
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderRadius: 999,
    paddingLeft: 4,
    paddingRight: Spacing.three,
    paddingVertical: 4,
    maxWidth: '100%',
  },
  chipDot: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipInitial: {
    color: '#FFFFFF',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
  },
  chipName: {
    flexShrink: 1,
    fontWeight: '600',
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
