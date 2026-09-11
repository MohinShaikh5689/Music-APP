import { SymbolView } from 'expo-symbols';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { GlassSurface } from '@/components/glass-surface';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth';

/** Supabase's own floor. Said out loud rather than left to be discovered. */
const MIN_PASSWORD = 6;
/** Capsules, matching the search field and the mini player. */
const FIELD_HEIGHT = 50;
const MARK = 64;

const MODES = [
  { key: 'in', label: 'Sign in' },
  { key: 'new', label: 'Create account' },
] as const;
type Mode = (typeof MODES)[number]['key'];

/** Enough to catch a typo, not so much that a valid address is turned away. */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface AuthPanelProps {
  /**
   * Drops the mark and the headline, for where this appears inside something
   * that has a title of its own - the playlist picker, which is a sheet with a
   * keyboard arriving over it.
   */
  compact?: boolean;
}

/**
 * Sign in or create an account, in one form. Email and password rather than a
 * social provider: the project has no OAuth provider turned on, and a redirect
 * flow would need native configuration this app deliberately avoids.
 */
export function AuthPanel({ compact = false }: AuthPanelProps) {
  const theme = useTheme();
  const { signIn, signUp } = useAuth();
  const [mode, setMode] = useState<Mode>('in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const isNew = mode === 'new';
  const address = email.trim();
  const ready = EMAIL_SHAPE.test(address) && password.length >= MIN_PASSWORD;

  const onSubmit = useCallback(async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (isNew) {
        const signedIn = await signUp(address, password);
        if (!signedIn) setNotice('Check your email to confirm the account, then sign in.');
      } else {
        await signIn(address, password);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work');
    } finally {
      setBusy(false);
    }
  }, [ready, busy, isNew, address, password, signIn, signUp]);

  return (
    <View style={compact ? styles.compact : styles.panel}>
      {!compact ? (
        <View style={styles.hero}>
          <View style={[styles.mark, { backgroundColor: theme.accent }]}>
            <SymbolView
              name={{ ios: 'music.note', android: 'music_note', web: 'music_note' }}
              size={32}
              tintColor={theme.accentText}
              fallback={<ThemedText style={{ color: theme.accentText }}>♪</ThemedText>}
            />
          </View>
          <ThemedText style={styles.headline}>
            {isNew ? 'Make an account' : 'Welcome back'}
          </ThemedText>
          <ThemedText themeColor="textSecondary" style={styles.blurb}>
            {isNew
              ? 'Playlists you build are kept in your account, on whichever device you sign in on.'
              : 'Your playlists are where you left them.'}
          </ThemedText>
        </View>
      ) : null}

      {/* The same glass chips the search page uses for its scopes, so choosing
          between the two is a switch rather than a link hidden under a button. */}
      <View style={styles.switcher}>
        {MODES.map((option) => {
          const selected = option.key === mode;
          return (
            <GlassSurface
              key={option.key}
              style={styles.chip}
              tintColor={selected ? theme.accent : undefined}>
              <Pressable
                onPress={() => {
                  setMode(option.key);
                  setError(null);
                  setNotice(null);
                }}
                style={({ pressed }) => [styles.chipFill, pressed && styles.pressed]}>
                <ThemedText
                  type="smallBold"
                  style={{ color: selected ? theme.accentText : theme.text }}>
                  {option.label}
                </ThemedText>
              </Pressable>
            </GlassSurface>
          );
        })}
      </View>

      <GlassSurface style={styles.field}>
        <SymbolView
          name={{ ios: 'envelope.fill', android: 'mail', web: 'mail' }}
          size={16}
          tintColor={theme.textSecondary}
          fallback={<ThemedText themeColor="textSecondary">@</ThemedText>}
        />
        <TextInput
          value={email}
          onChangeText={setEmail}
          placeholder="Email"
          placeholderTextColor={theme.textSecondary}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          keyboardType="email-address"
          textContentType="emailAddress"
          returnKeyType="next"
          style={[styles.input, { color: theme.text }]}
        />
      </GlassSurface>

      <GlassSurface style={styles.field}>
        <SymbolView
          name={{ ios: 'lock.fill', android: 'lock', web: 'lock' }}
          size={16}
          tintColor={theme.textSecondary}
          fallback={<ThemedText themeColor="textSecondary">*</ThemedText>}
        />
        <TextInput
          value={password}
          onChangeText={setPassword}
          onSubmitEditing={onSubmit}
          placeholder="Password"
          placeholderTextColor={theme.textSecondary}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete={isNew ? 'new-password' : 'current-password'}
          secureTextEntry={!revealed}
          textContentType={isNew ? 'newPassword' : 'password'}
          returnKeyType="go"
          style={[styles.input, { color: theme.text }]}
        />
        {/* Typing a password blind into a phone keyboard is how people end up
            locked out of an account they just made. */}
        <Pressable
          onPress={() => setRevealed((value) => !value)}
          hitSlop={10}
          accessibilityLabel={revealed ? 'Hide password' : 'Show password'}
          style={({ pressed }) => pressed && styles.pressed}>
          <SymbolView
            name={
              revealed
                ? { ios: 'eye.slash.fill', android: 'visibility_off', web: 'visibility_off' }
                : { ios: 'eye.fill', android: 'visibility', web: 'visibility' }
            }
            size={16}
            tintColor={theme.textSecondary}
            fallback={<ThemedText themeColor="textSecondary">👁</ThemedText>}
          />
        </Pressable>
      </GlassSurface>

      {isNew && password.length > 0 && password.length < MIN_PASSWORD ? (
        <ThemedText type="small" themeColor="textSecondary" style={styles.hint}>
          {`At least ${MIN_PASSWORD} characters.`}
        </ThemedText>
      ) : null}

      {error ? (
        <View style={[styles.banner, { backgroundColor: theme.danger + '1A' }]}>
          <ThemedText type="small" style={{ color: theme.danger }}>
            {error}
          </ThemedText>
        </View>
      ) : notice ? (
        <View style={[styles.banner, { backgroundColor: theme.accent + '1A' }]}>
          <ThemedText type="small" style={{ color: theme.accent }}>
            {notice}
          </ThemedText>
        </View>
      ) : null}

      <Pressable
        onPress={onSubmit}
        disabled={!ready || busy}
        style={({ pressed }) => [
          styles.submit,
          { backgroundColor: theme.accent, opacity: !ready || busy ? 0.45 : 1 },
          pressed && styles.pressed,
        ]}>
        {busy ? (
          <ActivityIndicator size="small" color={theme.accentText} />
        ) : (
          <ThemedText style={[styles.submitLabel, { color: theme.accentText }]}>
            {isNew ? 'Create account' : 'Sign in'}
          </ThemedText>
        )}
      </Pressable>

      {!compact ? (
        <ThemedText type="small" themeColor="textSecondary" style={styles.footnote}>
          Only playlists are kept in the account. What you play is nobody else&apos;s business.
        </ThemedText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    gap: Spacing.two,
    paddingTop: Spacing.four,
  },
  compact: {
    gap: Spacing.two,
    paddingTop: Spacing.two,
  },
  hero: {
    alignItems: 'center',
    gap: Spacing.two,
    paddingBottom: Spacing.three,
  },
  mark: {
    width: MARK,
    height: MARK,
    // A rounded square rather than a circle: it reads as an app's mark.
    borderRadius: Spacing.four,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headline: {
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '800',
    textAlign: 'center',
  },
  blurb: {
    textAlign: 'center',
    maxWidth: 320,
  },
  switcher: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: Spacing.two,
    paddingBottom: Spacing.two,
  },
  chip: {
    borderRadius: 999,
    overflow: 'hidden',
  },
  chipFill: {
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one + 2,
  },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderRadius: FIELD_HEIGHT / 2,
    paddingHorizontal: Spacing.three,
    height: FIELD_HEIGHT,
    // The glass draws its own rounded material; without this whatever sits
    // inside it squares the corners off again.
    overflow: 'hidden',
  },
  input: {
    flex: 1,
    fontSize: 17,
    height: '100%',
  },
  hint: {
    paddingHorizontal: Spacing.three,
  },
  banner: {
    borderRadius: Spacing.two + 2,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  submit: {
    borderRadius: 999,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: Spacing.one,
  },
  submitLabel: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '700',
  },
  footnote: {
    textAlign: 'center',
    paddingTop: Spacing.two,
  },
  pressed: {
    opacity: 0.6,
  },
});
