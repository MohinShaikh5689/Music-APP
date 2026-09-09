import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StyleSheet, useColorScheme, View } from 'react-native';

import { AnimatedSplashOverlay } from '@/components/animated-icon';
import AppTabs from '@/components/app-tabs';
import { InnertubeBridge } from '@/lib/innertube/InnertubeBridge';

SplashScreen.preventAutoHideAsync();

export default function TabLayout() {
  const colorScheme = useColorScheme();
  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      {/* expo-router's ThemeProvider is a bare context provider with no
          layout of its own. AppTabs, the splash overlay, and the hidden
          WebView bridge were previously three separate top-level siblings
          directly under it - no single container tying them to the real
          screen root. One explicit flex:1 root fixes that ambiguity. */}
      <View style={styles.root}>
        <AppTabs />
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
