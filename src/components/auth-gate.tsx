import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AuthPanel } from '@/components/auth-panel';
import { ThemedView } from '@/components/themed-view';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { ThemeOverride, useTheme, type Palette } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth';

/**
 * Nothing runs until someone is signed in.
 *
 * Put at the root rather than on each screen: an account is not a feature of
 * the library, it is the condition for the app having anything to show. Every
 * playlist, every liked song and every picked artist belongs to one, and the
 * screens behind this were each left deciding what to do without one - which
 * is four answers to a question that should only have been asked once.
 *
 * Signing out needs no navigation. The session going away renders this in
 * place of the whole app by itself.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const { session, ready } = useAuth();

  // The stored session is read from disk, which takes a moment. Showing the
  // form in that moment would flash a sign-in screen at someone already
  // signed in, every single launch.
  if (!ready) {
    return (
      <ThemedView style={styles.centre}>
        <ActivityIndicator color={theme.text} />
      </ThemedView>
    );
  }

  if (session) return <>{children}</>;

  // Always the brand's own dark colours, whatever the phone's setting: it is
  // the first thing anyone sees, and the glass reads best over colour.
  return (
    <ThemeOverride value={AUTH_PALETTE}>
      <View style={styles.container}>
        <View style={[StyleSheet.absoluteFill, styles.backdrop]} pointerEvents="none" />
        <View style={[StyleSheet.absoluteFill, styles.glowTop]} pointerEvents="none" />
        <View style={[StyleSheet.absoluteFill, styles.glowBottom]} pointerEvents="none" />
        <StatusBar barStyle="light-content" />
        <KeyboardAvoidingView
          style={styles.container}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right', 'bottom']}>
            {/* Centred and scrollable, so the form sits properly on a tall
                screen and still reaches its button on a short one. */}
            <ScrollView
              contentContainerStyle={styles.content}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="interactive"
              showsVerticalScrollIndicator={false}>
              <AuthPanel />
            </ScrollView>
          </SafeAreaView>
        </KeyboardAvoidingView>
      </View>
    </ThemeOverride>
  );
}

/** The sign-in screen's colours: the app icon's red on near-black. */
const AUTH_PALETTE: Palette = {
  text: '#FFFFFF',
  background: '#12060A',
  backgroundElement: '#FFFFFF1A',
  backgroundSelected: '#FFFFFF2E',
  textSecondary: '#FFFFFFA6',
  accent: '#FF4A63',
  accentText: '#FFFFFF',
  danger: '#FF8A7A',
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  centre: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  safeArea: {
    flex: 1,
    alignSelf: 'center',
    width: '100%',
    maxWidth: MaxContentWidth,
  },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.five,
  },
  backdrop: {
    backgroundColor: '#12060A',
    experimental_backgroundImage: 'linear-gradient(165deg, #3B0A16 0%, #1A070D 45%, #0B0407 100%)',
  },
  glowTop: {
    experimental_backgroundImage:
      'radial-gradient(circle at 18% 8%, #FF4A6366 0%, #FF4A6300 46%)',
  },
  glowBottom: {
    experimental_backgroundImage:
      'radial-gradient(circle at 92% 96%, #B3122B59 0%, #B3122B00 50%)',
  },
});
