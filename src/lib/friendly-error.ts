import { isOffline } from './network';

/**
 * What to tell someone when something failed.
 *
 * The errors that reach the screens are written for whoever debugs them -
 * "Stream resolve failed with status 403", a parser's complaint about a
 * renderer it has never seen - and read to anyone else as the app being
 * broken in some way they are expected to understand. Those are kept in the
 * log, whole, and the screen gets the one thing worth saying: what happened
 * in plain words, and whether trying again is likely to help.
 *
 * `fallback` is the screen's own description of what it was trying to do,
 * used whenever the cause is not one of the recognisable few.
 */
export function friendlyError(err: unknown, fallback: string): string {
  const message = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  console.warn(`${fallback}:`, err);

  // Already written for people: the player's own refusal to stream offline.
  if (message.startsWith("You're offline")) return message;
  if (isOffline()) return "You're offline. Downloaded songs still play.";
  if (/network request failed|failed to fetch|timed? ?out|did not answer|aborted/i.test(message)) {
    return "Couldn't connect. Check your connection and try again.";
  }
  if (/\b(403|429)\b|sign in to confirm/i.test(message)) {
    return 'YouTube turned that down for now. Try again in a moment.';
  }
  if (/\b5\d\d\b|stayed busy/i.test(message)) {
    return 'The service is busy. Try again in a moment.';
  }
  return fallback;
}

/**
 * The player's failures, which arrive as a fixed code rather than an error.
 * Every one of them means the same thing to a listener: this song did not play.
 */
export function playbackErrorText(): string {
  return isOffline()
    ? "You're offline. Only downloaded songs can play."
    : "Couldn't play this song. Try again, or pick another.";
}
