import {
  hasHapticTrackWithin,
  MusicHaptics,
  type MusicHapticsStatus,
} from '../../modules/music-haptics';
import { getCurrentIsrc, isrcSettled, subscribeToIsrc } from './isrc';

/**
 * What iOS's Music Haptics is doing about the song playing.
 *
 * The app plays none of it. The system taps the music out itself, provided the
 * listener has the feature on in Accessibility, this is the Now Playing app,
 * and the Now Playing item carries the recording's ISRC - which is published
 * from isrc.ts. All that is left here is saying so, because otherwise the
 * phone either buzzes or does not and there is nothing to explain why.
 */
export type HapticsState =
  /** Below iOS 18, or a build without the native module. */
  | 'unsupported'
  /** The listener has not switched Music Haptics on. */
  | 'off'
  /** The recording is still being identified, which has to happen first. */
  | 'pending'
  /** No ISRC could be found, so there is nothing for the system to match on. */
  | 'unidentified'
  /**
   * On, with a code published, but the system's availability check said no.
   *
   * Deliberately not called unavailable. Measured on a device: iOS has played
   * haptics for a recording this very check answered "no" about moments
   * earlier, so a no is a weak signal rather than a verdict.
   */
  | 'unconfirmed'
  /** On, and this recording has haptics. */
  | 'available'
  /** Haptics are playing along right now. */
  | 'playing';

/** The system can leave its own availability check unanswered; see the module. */
const PROBE_TIMEOUT_MS = 4000;

let state: HapticsState = MusicHaptics?.isSupported() ? 'off' : 'unsupported';
let checkedIsrc: string | null = null;
const listeners = new Set<() => void>();

function set(next: HapticsState): void {
  if (next === state) return;
  state = next;
  listeners.forEach((listener) => listener());
}

export function getHapticsState(): HapticsState {
  return state;
}

export function subscribeToHaptics(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether this recording has haptics, asked once per song. */
async function refresh(): Promise<void> {
  if (!MusicHaptics?.isSupported()) return set('unsupported');
  if (!MusicHaptics.isActive()) return set('off');
  const isrc = getCurrentIsrc();
  checkedIsrc = isrc;
  // Told apart deliberately. Both end in a silent phone, but one is a lookup
  // that has not landed or failed, and the other is Apple having no haptics
  // for a recording we did identify - and only the second is the end of it.
  if (!isrc) return set(isrcSettled() ? 'unidentified' : 'pending');
  try {
    const available = await hasHapticTrackWithin(isrc, PROBE_TIMEOUT_MS);
    console.log(`Haptic track for ${isrc}: ${available ? 'yes' : 'no'}`);
    // The song may have changed while the system was answering.
    if (checkedIsrc !== isrc) return;
    set(available ? 'available' : 'unconfirmed');
  } catch (err) {
    console.warn('Haptic availability check failed', err);
    set('unconfirmed');
  }
}

if (MusicHaptics) {
  // Both halves of the question change on their own: the setting, from
  // Settings, and the song, from here.
  MusicHaptics.addListener('onStatusChange', (status: MusicHapticsStatus) => {
    if (!status.active) return set('off');
    // The one piece of direct evidence there is, and it outranks the check.
    // Not filtered by which code it names, either: the system reports about
    // what it is playing, and if that is haptics then haptics are playing,
    // whatever we think the recording's code is.
    if (status.playing) return set('playing');
    refresh().catch(() => {});
  });
  subscribeToIsrc(() => {
    refresh().catch(() => {});
  });
  refresh().catch(() => {});
}

/** What to tell the listener, in the player's menu. */
export function hapticsLabel(current: HapticsState): string | null {
  switch (current) {
    case 'playing':
      return 'Music Haptics playing';
    case 'available':
      return 'Music Haptics ready';
    case 'unconfirmed':
      return 'Haptics not confirmed for this song';
    case 'pending':
      return 'Identifying this recording';
    case 'unidentified':
      return 'Could not identify this recording';
    case 'off':
      return 'Music Haptics is off';
    default:
      return null;
  }
}
