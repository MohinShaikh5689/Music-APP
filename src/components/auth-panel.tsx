import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  TextInput,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import Animated, {
  FadeIn,
  FadeInDown,
  FadeOut,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

import { GlassSurface } from '@/components/glass-surface';
import { PressableScale } from '@/components/pressable-scale';
import { ripple } from '@/lib/ripple';
import { ThemedText } from '@/components/themed-text';
import { MaxFontScale, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth';
import { selectionFeedback, tapFeedback } from '@/lib/haptics';
import * as Haptics from 'expo-haptics';

/** Supabase's own floor. Said out loud rather than left to be discovered. */
const MIN_PASSWORD = 6;
/** Capsules, matching the search field and the mini player. */
const FIELD_HEIGHT = 54;
const MARK = 84;
const SEGMENT_HEIGHT = 40;

const MODES = [
  { key: 'in', label: 'Sign in' },
  { key: 'new', label: 'Create account' },
] as const;
type Mode = (typeof MODES)[number]['key'];

/** Enough to catch a typo, not so much that a valid address is turned away. */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The icon's own gradient, shared by the mark and the button. */
const BRAND_GRADIENT = 'linear-gradient(135deg, #FF4A63, #B3122B)';

/**
 * Supabase's messages, in words a person would use. Anything not recognised
 * is passed through as it came.
 */
function friendlyAuthError(message: string): { text: string; suggest?: Mode } {
  const m = message.toLowerCase();
  if (m.includes('invalid login credentials')) {
    return { text: "That email and password don't match. Check them and try again." };
  }
  if (m.includes('already registered') || m.includes('already been registered')) {
    return { text: 'There is already an account with that email.', suggest: 'in' };
  }
  if (m.includes('email not confirmed')) {
    return { text: 'Confirm your email first - the link is in your inbox.' };
  }
  if (m.includes('rate limit') || m.includes('too many')) {
    return { text: 'Too many tries. Wait a minute, then try again.' };
  }
  if (m.includes('network') || m.includes('fetch')) {
    return { text: "Can't reach the server. Check your connection." };
  }
  return { text: message };
}

/**
 * Sign in or create an account, in one form. Email and password rather than a
 * social provider: the project has no OAuth provider turned on, and a redirect
 * flow would need native configuration this app deliberately avoids.
 */
export function AuthPanel() {
  const theme = useTheme();
  const { signIn, signUp } = useAuth();
  const [mode, setMode] = useState<Mode>('in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; suggest?: Mode } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [focused, setFocused] = useState<'email' | 'password' | null>(null);
  const passwordRef = useRef<TextInput>(null);

  const isNew = mode === 'new';
  const address = email.trim();
  const ready = EMAIL_SHAPE.test(address) && password.length >= MIN_PASSWORD;

  const switchTo = useCallback((next: Mode) => {
    setMode(next);
    setError(null);
    setNotice(null);
  }, []);

  const onSubmit = useCallback(async () => {
    if (!ready || busy) return;
    tapFeedback();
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
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } catch (err) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
      setError(friendlyAuthError(err instanceof Error ? err.message : 'That did not work'));
    } finally {
      setBusy(false);
    }
  }, [ready, busy, isNew, address, password, signIn, signUp]);

  return (
    <View style={styles.panel}>
      <Animated.View entering={FadeInDown.duration(520).springify().damping(18)} style={styles.hero}>
        {/* The app's own mark on its own gradient, as on the launch screen. */}
        <View style={[styles.mark, { experimental_backgroundImage: BRAND_GRADIENT }]}>
          <Image source={require('@/assets/images/tactus-mark.png')} style={styles.markImage} />
        </View>
        <ThemedText style={styles.wordmark}>Tactus</ThemedText>
        <Animated.View key={mode} entering={FadeIn.duration(220)}>
          <ThemedText themeColor="textSecondary" style={styles.blurb}>
            {isNew
              ? 'Make an account and your playlists follow you to any device.'
              : 'Welcome back. Your music is where you left it.'}
          </ThemedText>
        </Animated.View>
      </Animated.View>

      <Animated.View
        entering={FadeInDown.duration(520).delay(90).springify().damping(18)}
        style={styles.form}>
        <ModeSwitch mode={mode} onChange={switchTo} />

        <Field focused={focused === 'email'}>
          <SymbolView
            name={{ ios: 'envelope.fill', android: 'mail', web: 'mail' }}
            size={17}
            tintColor={focused === 'email' ? theme.accent : theme.textSecondary}
            fallback={<ThemedText themeColor="textSecondary">@</ThemedText>}
          />
          <TextInput
            maxFontSizeMultiplier={MaxFontScale}
            value={email}
            onChangeText={setEmail}
            onFocus={() => setFocused('email')}
            onBlur={() => setFocused((f) => (f === 'email' ? null : f))}
            onSubmitEditing={() => passwordRef.current?.focus()}
            submitBehavior="submit"
            placeholder="Email"
            placeholderTextColor={theme.textSecondary}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            keyboardType="email-address"
            textContentType="emailAddress"
            returnKeyType="next"
            keyboardAppearance="dark"
            selectionColor={theme.accent}
            style={[styles.input, { color: theme.text }]}
          />
        </Field>

        <Field focused={focused === 'password'}>
          <SymbolView
            name={{ ios: 'lock.fill', android: 'lock', web: 'lock' }}
            size={17}
            tintColor={focused === 'password' ? theme.accent : theme.textSecondary}
            fallback={<ThemedText themeColor="textSecondary">*</ThemedText>}
          />
          <TextInput
            maxFontSizeMultiplier={MaxFontScale}
            ref={passwordRef}
            value={password}
            onChangeText={setPassword}
            onFocus={() => setFocused('password')}
            onBlur={() => setFocused((f) => (f === 'password' ? null : f))}
            onSubmitEditing={onSubmit}
            placeholder={isNew ? `Password (${MIN_PASSWORD}+ characters)` : 'Password'}
            placeholderTextColor={theme.textSecondary}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete={isNew ? 'new-password' : 'current-password'}
            secureTextEntry={!revealed}
            textContentType={isNew ? 'newPassword' : 'password'}
            returnKeyType="go"
            keyboardAppearance="dark"
            selectionColor={theme.accent}
            style={[styles.input, { color: theme.text }]}
          />
          {/* Typing a password blind into a phone keyboard is how people end
              up locked out of an account they just made. */}
          <Pressable
            onPress={() => {
              selectionFeedback();
              setRevealed((value) => !value);
            }}
            hitSlop={10}
            accessibilityLabel={revealed ? 'Hide password' : 'Show password'}
            style={({ pressed }) => pressed && styles.pressed}>
            <SymbolView
              name={
                revealed
                  ? { ios: 'eye.slash.fill', android: 'visibility_off', web: 'visibility_off' }
                  : { ios: 'eye.fill', android: 'visibility', web: 'visibility' }
              }
              size={17}
              tintColor={theme.textSecondary}
              fallback={<ThemedText themeColor="textSecondary">👁</ThemedText>}
            />
          </Pressable>
        </Field>

        {isNew && password.length > 0 && password.length < MIN_PASSWORD ? (
          <Animated.View entering={FadeIn.duration(160)} exiting={FadeOut.duration(120)}>
            <ThemedText type="small" themeColor="textSecondary" style={styles.hint}>
              {`${MIN_PASSWORD - password.length} more character${MIN_PASSWORD - password.length === 1 ? '' : 's'}`}
            </ThemedText>
          </Animated.View>
        ) : null}

        {error ? (
          <Animated.View
            entering={FadeIn.duration(180)}
            style={[styles.banner, { backgroundColor: theme.danger + '24' }]}>
            <SymbolView
              name={{ ios: 'exclamationmark.circle.fill', android: 'error', web: 'error' }}
              size={16}
              tintColor={theme.danger}
            />
            <ThemedText type="small" style={[styles.bannerText, { color: theme.danger }]}>
              {error.text}
            </ThemedText>
            {error.suggest && error.suggest !== mode ? (
              <Pressable onPress={() => switchTo(error.suggest!)} hitSlop={8}>
                <ThemedText type="smallBold" style={{ color: theme.text }}>
                  Sign in
                </ThemedText>
              </Pressable>
            ) : null}
          </Animated.View>
        ) : notice ? (
          <Animated.View
            entering={FadeIn.duration(180)}
            style={[styles.banner, { backgroundColor: theme.backgroundElement }]}>
            <SymbolView
              name={{ ios: 'envelope.badge.fill', android: 'mark_email_unread', web: 'mail' }}
              size={16}
              tintColor={theme.text}
            />
            <ThemedText type="small" style={styles.bannerText}>
              {notice}
            </ThemedText>
          </Animated.View>
        ) : null}

        <PressableScale
          onPress={onSubmit}
          disabled={!ready || busy}
          accessibilityRole="button"
          style={[
            styles.submit,
            { experimental_backgroundImage: BRAND_GRADIENT, opacity: !ready && !busy ? 0.5 : 1 },
          ]}>
          {busy ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <ThemedText style={styles.submitLabel}>{isNew ? 'Create account' : 'Sign in'}</ThemedText>
          )}
        </PressableScale>
      </Animated.View>

      <Animated.View entering={FadeIn.duration(600).delay(260)}>
        <ThemedText type="small" themeColor="textSecondary" style={styles.footnote}>
          Only your playlists are kept in the account.{'\n'}What you play stays on this phone.
        </ThemedText>
      </Animated.View>
    </View>
  );
}

/** A glass capsule that lights its rim while it has the keyboard. */
function Field({ focused, children }: { focused: boolean; children: React.ReactNode }) {
  const theme = useTheme();
  return (
    <View style={[styles.fieldRim, { borderColor: focused ? theme.accent : 'transparent' }]}>
      <GlassSurface style={styles.field}>{children}</GlassSurface>
    </View>
  );
}

/**
 * Sign in and Create account as one control with a highlight that slides
 * between them, so it reads as two states of one choice.
 */
function ModeSwitch({ mode, onChange }: { mode: Mode; onChange: (mode: Mode) => void }) {
  const theme = useTheme();
  const [width, setWidth] = useState(0);
  const x = useSharedValue(0);
  const half = width / 2;
  const index = MODES.findIndex((option) => option.key === mode);

  const onLayout = (event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.width - 8;
    setWidth(next);
    x.set((next / 2) * index);
  };

  const thumbStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));

  return (
    <GlassSurface style={styles.segment}>
      <View style={styles.segmentInner} onLayout={onLayout}>
        {width > 0 ? (
          <Animated.View
            style={[
              styles.thumb,
              { width: half, backgroundColor: theme.backgroundSelected },
              thumbStyle,
            ]}
          />
        ) : null}
        {MODES.map((option, i) => {
          const selected = option.key === mode;
          return (
            <Pressable
              key={option.key}
              onPress={() => {
                if (selected) return;
                selectionFeedback();
                x.set(withSpring(half * i, { damping: 20, stiffness: 260 }));
                onChange(option.key);
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              android_ripple={ripple('#FFFFFF24', true)}
              style={styles.segmentOption}>
              <ThemedText
                type="smallBold"
                style={{ color: selected ? theme.text : theme.textSecondary }}>
                {option.label}
              </ThemedText>
            </Pressable>
          );
        })}
      </View>
    </GlassSurface>
  );
}

const styles = StyleSheet.create({
  panel: {
    gap: Spacing.four,
  },
  hero: {
    alignItems: 'center',
    gap: Spacing.two,
  },
  mark: {
    width: MARK,
    height: MARK,
    // The icon's own shape, so the screen and the home screen agree.
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.two,
    backgroundColor: '#D41E3A',
    elevation: 10,
    shadowColor: '#FF2D4D',
    shadowOpacity: 0.55,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: 10 },
  },
  markImage: {
    width: MARK * 0.56,
    height: MARK * 0.52,
  },
  wordmark: {
    fontSize: 40,
    lineHeight: 46,
    fontWeight: '800',
    letterSpacing: -1.2,
  },
  blurb: {
    textAlign: 'center',
    maxWidth: 300,
    fontSize: 16,
    lineHeight: 22,
  },
  form: {
    gap: Spacing.three - 4,
  },
  segment: {
    borderRadius: 999,
    overflow: 'hidden',
    marginBottom: Spacing.one,
  },
  segmentInner: {
    flexDirection: 'row',
    padding: 4,
  },
  thumb: {
    position: 'absolute',
    top: 4,
    left: 4,
    height: SEGMENT_HEIGHT,
    borderRadius: 999,
  },
  segmentOption: {
    flex: 1,
    height: SEGMENT_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fieldRim: {
    borderRadius: FIELD_HEIGHT / 2 + 2,
    borderWidth: 1.5,
    padding: 0,
  },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three - 4,
    borderRadius: FIELD_HEIGHT / 2,
    paddingHorizontal: Spacing.three + 2,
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
    paddingHorizontal: Spacing.three + 2,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderRadius: Spacing.three,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two + 2,
  },
  bannerText: {
    flex: 1,
  },
  submit: {
    borderRadius: 999,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: Spacing.two,
    overflow: 'hidden',
    backgroundColor: '#D41E3A',
    elevation: 6,
    shadowColor: '#FF2D4D',
    shadowOpacity: 0.4,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
  },
  submitLabel: {
    color: '#FFFFFF',
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '700',
  },
  footnote: {
    textAlign: 'center',
    lineHeight: 20,
  },
  pressed: {
    opacity: 0.6,
  },
});
