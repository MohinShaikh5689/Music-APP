import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

interface ErrorBannerProps {
  message: string | null | undefined;
  /** Offered only where trying again can actually do something. */
  onRetry?: () => void;
}

/**
 * The one way a screen says something went wrong.
 *
 * A retry sits on the banner itself, because every one of these failures is
 * most often a moment of bad signal or a busy service, and the fix for both
 * is the same button - where the alternative was knowing to pull the page
 * down, or leaving and coming back.
 */
export function ErrorBanner({ message, onRetry }: ErrorBannerProps) {
  const theme = useTheme();
  if (!message) return null;
  return (
    <View style={[styles.banner, { backgroundColor: theme.danger + '1A' }]}>
      <ThemedText type="small" style={[styles.text, { color: theme.danger }]}>
        {message}
      </ThemedText>
      {onRetry ? (
        <Pressable
          onPress={onRetry}
          hitSlop={10}
          accessibilityRole="button"
          style={({ pressed }) => pressed && styles.pressed}>
          <ThemedText type="smallBold" style={{ color: theme.danger }}>
            Retry
          </ThemedText>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  text: {
    flex: 1,
  },
  pressed: {
    opacity: 0.6,
  },
});
