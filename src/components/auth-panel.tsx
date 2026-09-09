import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth';

/**
 * Sign in or create an account, in one form. Email and password rather than a
 * social provider: the project has no OAuth provider turned on, and a redirect
 * flow would need native configuration this app deliberately avoids.
 */
export function AuthPanel() {
  const theme = useTheme();
  const { signIn, signUp } = useAuth();
  const [isNew, setIsNew] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onSubmit = useCallback(async () => {
    if (!email.trim() || !password) return;
    setBusy(true);
    setError(null);
    try {
      if (isNew) await signUp(email.trim(), password);
      else await signIn(email.trim(), password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work');
    } finally {
      setBusy(false);
    }
  }, [email, password, isNew, signIn, signUp]);

  return (
    <View style={styles.panel}>
      <ThemedText themeColor="textSecondary">
        Sign in to keep playlists across your devices.
      </ThemedText>

      <TextInput
        value={email}
        onChangeText={setEmail}
        placeholder="Email"
        placeholderTextColor={theme.textSecondary}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        textContentType="emailAddress"
        style={[styles.input, { backgroundColor: theme.backgroundElement, color: theme.text }]}
      />
      <TextInput
        value={password}
        onChangeText={setPassword}
        onSubmitEditing={onSubmit}
        placeholder="Password"
        placeholderTextColor={theme.textSecondary}
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry
        textContentType={isNew ? 'newPassword' : 'password'}
        returnKeyType="go"
        style={[styles.input, { backgroundColor: theme.backgroundElement, color: theme.text }]}
      />

      {error ? (
        <ThemedText type="small" style={{ color: theme.danger }}>
          {error}
        </ThemedText>
      ) : null}

      <Pressable
        onPress={onSubmit}
        disabled={busy || !email.trim() || !password}
        style={({ pressed }) => [
          styles.submit,
          { backgroundColor: theme.accent, opacity: busy || !email.trim() || !password ? 0.5 : 1 },
          pressed && styles.pressed,
        ]}>
        {busy ? (
          <ActivityIndicator size="small" color={theme.accentText} />
        ) : (
          <ThemedText type="smallBold" style={{ color: theme.accentText }}>
            {isNew ? 'Create account' : 'Sign in'}
          </ThemedText>
        )}
      </Pressable>

      <Pressable
        onPress={() => {
          setIsNew((value) => !value);
          setError(null);
        }}
        hitSlop={8}
        style={({ pressed }) => pressed && styles.pressed}>
        <ThemedText type="small" style={{ color: theme.accent, textAlign: 'center' }}>
          {isNew ? 'I already have an account' : 'Create an account instead'}
        </ThemedText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    gap: Spacing.two,
    paddingTop: Spacing.three,
  },
  input: {
    borderRadius: Spacing.two + 2,
    paddingHorizontal: Spacing.three,
    height: 44,
    fontSize: 17,
  },
  submit: {
    borderRadius: Spacing.two + 2,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: Spacing.one,
  },
  pressed: {
    opacity: 0.6,
  },
});
