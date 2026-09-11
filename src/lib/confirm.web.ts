import type { ConfirmRequest } from './confirm';

export type { ConfirmRequest };

/**
 * The browser's own confirm rather than React Native's Alert: on web,
 * Alert.alert is an empty function, so the button that goes ahead would never
 * be pressed and the action could never be taken at all.
 */
export function confirmDestructive({ title, message }: ConfirmRequest): Promise<boolean> {
  const prompt = [title, message].filter(Boolean).join('\n\n');
  try {
    return Promise.resolve(window.confirm(prompt));
  } catch {
    // No window to ask, so take the cautious answer.
    return Promise.resolve(false);
  }
}
