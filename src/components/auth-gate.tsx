import type { ReactNode } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AuthPanel } from '@/components/auth-panel';
import { ThemedView } from '@/components/themed-view';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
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

  return (
    <ThemedView style={styles.container}>
      <KeyboardAvoidingView
        style={styles.container}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
          {/* Centred and scrollable, so the form sits properly on a tall
              screen and still reaches its button on a short one. */}
          <ScrollView
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}>
            <AuthPanel />
          </ScrollView>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </ThemedView>
  );
}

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
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.four,
  },
});
