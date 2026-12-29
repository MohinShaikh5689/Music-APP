import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StyleSheet, useColorScheme } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { enableFreeze } from 'react-native-screens';

import { AnimatedSplashOverlay } from '@/components/animated-icon';
import { AuthGate } from '@/components/auth-gate';
import { Toast } from '@/components/toast';
import { UpdateBanner } from '@/components/update-banner';
import { AuthProvider } from '@/lib/auth';
import { InnertubeBridge } from '@/lib/innertube/InnertubeBridge';

SplashScreen.preventAutoHideAsync();

// A tab that is not on screen, and any page a pushed one covers, stops
// re-rendering until it is looked at again. Without this every mounted screen
// goes on answering each store it subscribed to - the queue, the downloads,
// the playback position - so opening a playlist over the home page meant the
// home page's shelves re-rendered alongside it for as long as it was open, to
// draw a picture nobody was being shown. The screens are kept rather than
// unmounted, so scroll position and loaded shelves survive.
enableFreeze(true);

export default function RootLayout() {
  const colorScheme = useColorScheme();
  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      {/* Wraps everything: the mini player can open the now playing screen on
          any tab, and that screen offers to save the song to a playlist. */}
      <AuthProvider>
        {/* expo-router's ThemeProvider is a bare context provider with no
          layout of its own. The navigator, the splash overlay, and the hidden
          WebView bridge were previously three separate top-level siblings
          directly under it - no single container tying them to the real
          screen root. One explicit flex:1 root fixes that ambiguity. */}
        {/* Gestures below the navigator - dragging songs into order in a
            playlist - need this at the root to receive touches on Android. */}
        <GestureHandlerRootView style={styles.root}>
          {/* Inside the gesture root and the navigator's provider, so the sign
              in form gets the same theming and safe areas as everything else,
              and outside the navigator, so there is no route to reach past it. */}
          <AuthGate>
            <Stack screenOptions={{ headerShown: false }}>
              <Stack.Screen name="(tabs)" />
            {/* Its own header would sit above the full-bleed hero image, so the
              artist page draws its own back button over the artwork. */}
              <Stack.Screen name="artist/[id]" />
              <Stack.Screen name="playlist/[id]" />
              <Stack.Screen name="album/[id]" />
            </Stack>
          </AuthGate>
          <UpdateBanner />
          <Toast />
          <AnimatedSplashOverlay />
          <InnertubeBridge />
        </GestureHandlerRootView>
      </AuthProvider>
    </ThemeProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});
