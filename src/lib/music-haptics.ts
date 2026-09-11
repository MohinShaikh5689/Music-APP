import { MusicHaptics, type MusicHapticsStatus } from '../../modules/music-haptics';
import { getCurrentIsrc, isrcSettled, noteHapticsPlaying, subscribeToIsrc } from './isrc';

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
  /** On, with a code published. Whether Apple holds haptics for it is Apple's. */
  | 'ready'
  /** Haptics are playing along right now. */
  | 'playing';

let state: HapticsState = MusicHaptics?.isSupported() ? 'off' : 'unsupported';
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

/**
 * What to say about the song that is playing.
 *
 * It used to ask iOS whether it held haptics for the recording. That check is
 * not worth asking: measured across four songs in one sitting, it answered
 * "no" about every code while the phone tapped along to all four of them, and
 * on another day it answered "yes" to a code it now denies. It reports
 * something, but not the thing it is named for, and a interface repeating it
 * was telling people their song had no haptics while their hand said otherwise.
 *
 * So this says only what is actually known: the feature is on, and the
 * recording either has been identified or has not. Whether Apple holds haptics
 * for it is Apple's business, and the phone answers that itself.
 */
function refresh(): void {
  if (!MusicHaptics?.isSupported()) return set('unsupported');
  if (!MusicHaptics.isActive()) return set('off');
  // Told apart deliberately. Both can end in a silent phone, but one is a
  // lookup that has not landed or failed, and the other is a recording nothing
  // could name - and only the second is the end of it.
  if (!getCurrentIsrc()) return set(isrcSettled() ? 'unidentified' : 'pending');
  set('ready');
}

if (MusicHaptics) {
  // Both halves of the question change on their own: the setting, from
  // Settings, and the song, from here.
  MusicHaptics.addListener('onStatusChange', (status: MusicHapticsStatus) => {
    // Two different notifications arrive here and they mean different things.
    // A null code is the Accessibility setting reporting on itself and says
    // nothing about any song; an empty one is haptics ending for the item that
    // was playing; a real one is haptics starting for that recording. Logged
    // apart because together they read as the system failing to identify
    // anything, which is not what is happening.
    if (status.isrc == null) {
      console.log(`Music Haptics setting: ${status.active ? 'on' : 'off'}`);
    } else if (status.playing) {
      console.log(`Music Haptics started for ${status.isrc}`);
    } else {
      console.log(`Music Haptics stopped${status.isrc ? ` for ${status.isrc}` : ''}`);
    }
    if (!status.active) return set('off');
    // The one piece of direct evidence there is, and it outranks the check.
    // Not filtered by which code it names, either: the system reports about
    // what it is playing, and if that is haptics then haptics are playing,
    // whatever we think the recording's code is.
    if (status.playing) {
      // Written down as this song's answer, so a code felt to work is kept.
      // Not once observed firing on a device, for what it is worth: iOS has
      // only ever reported the setting here, never playback. Kept because it
      // costs nothing and is right the day Apple starts reporting.
      noteHapticsPlaying();
      return set('playing');
    }
    refresh();
  });
  subscribeToIsrc(refresh);
  refresh();
}

/** What to tell the listener, in the player's menu. */
export function hapticsLabel(current: HapticsState): string | null {
  switch (current) {
    case 'playing':
      return 'Music Haptics playing';
    case 'ready':
      return 'Music Haptics on';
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
