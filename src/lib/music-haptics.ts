import { MusicHaptics, type MusicHapticsStatus } from '../../modules/music-haptics';
import { getCurrentIsrc, subscribeToIsrc } from './isrc';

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
  /** On, but Apple holds no haptic track for this recording. */
  | 'unavailable'
  /** On, and this recording has haptics. */
  | 'available'
  /** Haptics are playing along right now. */
  | 'playing';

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
  if (!isrc) return set('unavailable');
  try {
    const available = await MusicHaptics.hasHapticTrack(isrc);
    // The song may have changed while the system was answering.
    if (checkedIsrc !== isrc) return;
    set(available ? 'available' : 'unavailable');
  } catch {
    set('unavailable');
  }
}

if (MusicHaptics) {
  // Both halves of the question change on their own: the setting, from
  // Settings, and the song, from here.
  MusicHaptics.addListener('onStatusChange', (status: MusicHapticsStatus) => {
    if (!status.active) return set('off');
    // A report that haptics are playing is the only direct evidence there is;
    // anything else falls back to asking whether this recording has them.
    if (status.playing && status.isrc === getCurrentIsrc()) return set('playing');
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
    case 'unavailable':
      return 'No haptics for this song';
    case 'off':
      return 'Music Haptics is off';
    default:
      return null;
  }
}
