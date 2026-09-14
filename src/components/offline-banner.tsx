import { SymbolView } from 'expo-symbols';
import { useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { isOffline, subscribeToNetwork } from '@/lib/network';

/**
 * Says the phone is offline, on the screens that need a connection to show
 * anything. Without it those screens just fail, and a failure reads as the
 * app being broken rather than the signal being gone.
 */
export function OfflineBanner() {
  const theme = useTheme();
  const offline = useSyncExternalStore(subscribeToNetwork, isOffline, isOffline);
  if (!offline) return null;
  return (
    <View style={[styles.banner, { backgroundColor: theme.backgroundElement }]}>
      <SymbolView
        name={{ ios: 'wifi.slash', android: 'wifi_off', web: 'wifi_off' }}
        size={16}
        tintColor={theme.textSecondary}
        fallback={<ThemedText themeColor="textSecondary">⚠</ThemedText>}
      />
      <ThemedText type="small" style={styles.text}>
        You&apos;re offline. Downloaded songs still play.
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  text: {
    flex: 1,
  },
});
