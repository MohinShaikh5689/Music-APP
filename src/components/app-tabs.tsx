import { NativeTabs } from 'expo-router/unstable-native-tabs';
import { Platform, useColorScheme } from 'react-native';
import { useSyncExternalStore } from 'react';

import { DOCKED_MINI_PLAYER, DockedMiniPlayer } from '@/components/mini-player';
import { NowPlayingScreen } from '@/components/now-playing-screen';
import { Colors } from '@/constants/theme';
import {
  closeNowPlaying,
  isNowPlayingOpen,
  subscribeToNowPlaying,
} from '@/lib/now-playing-visibility';
import { getQueueSnapshot, subscribeToQueue } from '@/lib/player';

const IOS = Platform.OS === 'ios';

/**
 * The tab bar, laid out as Apple Music's on iOS 26 and later: the system's
 * Liquid Glass bar (no background of our own painted over it), Search as its
 * own round button at the end, the bar shrinking out of the way on scroll, and
 * the song playing docked on top of it.
 */
export default function AppTabs() {
  const scheme = useColorScheme();
  const colors = Colors[scheme === 'unspecified' ? 'light' : scheme];
  const queue = useSyncExternalStore(subscribeToQueue, getQueueSnapshot, getQueueSnapshot);
  const playerOpen = useSyncExternalStore(subscribeToNowPlaying, isNowPlayingOpen, isNowPlayingOpen);
  const docked = DOCKED_MINI_PLAYER && !!queue.tracks[queue.index];

  return (
    <>
      <NativeTabs
        // Colours the selected icon, on both platforms.
        tintColor={colors.accent}
        labelStyle={{ selected: { color: colors.accent } }}
        minimizeBehavior="onScrollDown"
        {...(!IOS && {
          backgroundColor: colors.background,
          // Android draws a pill behind the selected tab. A wash of the accent
          // keeps it part of the same red rather than a grey slab under a red icon.
          indicatorColor: colors.accent + '24',
        })}>
        {docked ? (
          <NativeTabs.BottomAccessory>
            <DockedMiniPlayer />
          </NativeTabs.BottomAccessory>
        ) : null}

        <NativeTabs.Trigger name="index">
          <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
          {IOS ? (
            <NativeTabs.Trigger.Icon sf={{ default: 'house', selected: 'house.fill' }} />
          ) : (
            <NativeTabs.Trigger.Icon src={require('@/assets/images/tabIcons/home.png')} />
          )}
        </NativeTabs.Trigger>

        <NativeTabs.Trigger name="explore">
          <NativeTabs.Trigger.Label>Explore</NativeTabs.Trigger.Label>
          {IOS ? (
            <NativeTabs.Trigger.Icon sf={{ default: 'safari', selected: 'safari.fill' }} />
          ) : (
            <NativeTabs.Trigger.Icon src={require('@/assets/images/tabIcons/explore.png')} />
          )}
        </NativeTabs.Trigger>

        <NativeTabs.Trigger name="library">
          <NativeTabs.Trigger.Label>Library</NativeTabs.Trigger.Label>
          {IOS ? (
            <NativeTabs.Trigger.Icon
              sf={{ default: 'square.stack', selected: 'square.stack.fill' }}
            />
          ) : (
            <NativeTabs.Trigger.Icon src={require('@/assets/images/tabIcons/library.png')} />
          )}
        </NativeTabs.Trigger>

        <NativeTabs.Trigger name="you">
          <NativeTabs.Trigger.Label>You</NativeTabs.Trigger.Label>
          {IOS ? (
            <NativeTabs.Trigger.Icon
              sf={{ default: 'person.crop.circle', selected: 'person.crop.circle.fill' }}
            />
          ) : (
            <NativeTabs.Trigger.Icon src={require('@/assets/images/tabIcons/you.png')} />
          )}
        </NativeTabs.Trigger>

        {/* Last, and given the search role: on iOS 26 that makes it the round
            button standing apart at the end of the bar, as in Apple Music. */}
        <NativeTabs.Trigger name="search" role="search">
          <NativeTabs.Trigger.Label>Search</NativeTabs.Trigger.Label>
          {IOS ? (
            <NativeTabs.Trigger.Icon sf="magnifyingglass" />
          ) : (
            <NativeTabs.Trigger.Icon src={require('@/assets/images/tabIcons/search.png')} />
          )}
        </NativeTabs.Trigger>
      </NativeTabs>

      {/* The one player the docked bar opens; the floating bar on pushed
          pages still opens its own. */}
      {DOCKED_MINI_PLAYER ? (
        <NowPlayingScreen visible={playerOpen} onClose={closeNowPlaying} />
      ) : null}
    </>
  );
}
