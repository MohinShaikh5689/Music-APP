import * as Haptics from 'expo-haptics';

/**
 * A tap felt through the case, for the moment a gesture changes what a touch
 * means - a row becoming draggable, most of all, since nothing on screen can
 * announce that as immediately as the phone itself can.
 *
 * Failures are swallowed: a device with no haptic engine, or one where the
 * user has turned system haptics off, is not a reason for a gesture to fail.
 */
export function tapFeedback(): void {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
}

/** Lighter, for passing over something rather than picking it up. */
export function selectionFeedback(): void {
  Haptics.selectionAsync().catch(() => {});
}

/** The lightest knock, for the transport: play, pause, skip. */
export function lightFeedback(): void {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
}
