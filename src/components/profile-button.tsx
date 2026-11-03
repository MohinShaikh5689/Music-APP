import { router } from 'expo-router';
import { Pressable, StyleSheet } from 'react-native';

import { MATERIAL, ripple } from '@/lib/ripple';
import { ThemedText } from '@/components/themed-text';
import { useAuth } from '@/lib/auth';

const SIZE = 36;

/**
 * The account, as a picture in the top corner of each tab, the way Apple
 * Music reaches its account page - rather than a whole tab given to it.
 * There is no profile photo, so it is the first letter of the email.
 */
export function ProfileButton() {
  const { session } = useAuth();
  const initial = (session?.user.email ?? '?').trim().charAt(0).toUpperCase();
  return (
    <Pressable
      onPress={() => router.push('/you')}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel="Your account and settings"
      android_ripple={ripple('#FFFFFF40', true)}
      style={({ pressed }) => [
        styles.button,
        { experimental_backgroundImage: `linear-gradient(135deg, #FF4A63, #B3122B)` },
        pressed && !MATERIAL && styles.pressed,
      ]}>
      <ThemedText style={styles.initial}>
        {initial}
      </ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    backgroundColor: '#D41E3A',
    elevation: 2,
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  initial: {
    color: '#FFFFFF',
    fontSize: 16,
    lineHeight: 20,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.7,
  },
});
