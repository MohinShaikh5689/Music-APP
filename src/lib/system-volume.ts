import TrackPlayer from 'react-native-track-player';
import type { EventSubscription } from 'expo-modules-core';

import { SystemVolume } from '../../modules/system-volume';

/**
 * The device's output volume, as a store rather than component state.
 *
 * Two-way: the value follows the hardware buttons and Control Centre, so a
 * volume bar built on it is never showing a level the device disagrees with.
 * Where the native module is missing (web) writes fall back to the player's own
 * gain, which keeps the control working even though nothing else on the device
 * reflects it.
 */

const clamp = (value: number) => Math.min(Math.max(value, 0), 1);

const read = () => {
  try {
    return SystemVolume ? clamp(SystemVolume.getVolume()) : 1;
  } catch {
    return 1;
  }
};

let current = 1;
let subscription: EventSubscription | null = null;
const listeners = new Set<() => void>();

// The level we last asked the device for. Our own writes echo back through the
// change event a beat later, and letting one through mid-drag would pull the
// bar to a stale reading.
let requested: number | null = null;
const ECHO_TOLERANCE = 0.02;

const emit = () => listeners.forEach((listener) => listener());

export function subscribeToSystemVolume(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    current = read();
    subscription =
      SystemVolume?.addListener('onVolumeChange', ({ volume }) => {
        if (requested != null && Math.abs(volume - requested) < ECHO_TOLERANCE) return;
        requested = null;
        current = clamp(volume);
        emit();
      }) ?? null;
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      subscription?.remove();
      subscription = null;
    }
  };
}

export function getSystemVolume() {
  return current;
}

/** Move the device now without notifying React. For use while dragging. */
export function pushSystemVolume(ratio: number) {
  const value = clamp(ratio);
  requested = value;
  if (SystemVolume) {
    SystemVolume.setVolume(value).catch(() => {});
  } else {
    TrackPlayer.setVolume(value).catch(() => {});
  }
}

/** Move the device and settle the store there. For the end of a drag. */
export function commitSystemVolume(ratio: number) {
  pushSystemVolume(ratio);
  current = clamp(ratio);
  emit();
}
