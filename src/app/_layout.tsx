import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StyleSheet, useColorScheme, View } from 'react-native';

import { AnimatedSplashOverlay } from '@/components/animated-icon';
import { InnertubeBridge } from '@/lib/innertube/InnertubeBridge';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const colorScheme = useColorScheme();
  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      {/* expo-router's ThemeProvider is a bare context provider with no
          layout of its own. The navigator, the splash overlay, and the hidden
          WebView bridge were previously three separate top-level siblings
          directly under it - no single container tying them to the real
          screen root. One explicit flex:1 root fixes that ambiguity. */}
      <View style={styles.root}>
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Screen name="(tabs)" />
          {/* Its own header would sit above the full-bleed hero image, so the
              artist page draws its own back button over the artwork. */}
          <Stack.Screen name="artist/[id]" />
        </Stack>
        <AnimatedSplashOverlay />
        <InnertubeBridge />
      </View>
    </ThemeProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});
