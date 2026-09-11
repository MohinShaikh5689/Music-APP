import { Alert } from 'react-native';

export interface ConfirmRequest {
  title: string;
  message?: string;
  /** Label on the button that goes ahead. */
  confirmLabel: string;
}

/**
 * Asks before something that cannot be undone. Resolves true only if the user
 * chose to go ahead, so a caller can simply do nothing on false.
 */
export function confirmDestructive({
  title,
  message,
  confirmLabel,
}: ConfirmRequest): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      title,
      message,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        { text: confirmLabel, style: 'destructive', onPress: () => resolve(true) },
      ],
      // Android can dismiss an alert without pressing anything, which would
      // otherwise leave the promise hanging for the life of the screen.
      { onDismiss: () => resolve(false) }
    );
  });
}
