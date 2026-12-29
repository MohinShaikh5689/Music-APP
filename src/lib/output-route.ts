import type { EventSubscription } from 'expo-modules-core';

import { SystemVolume, type OutputRoute } from '../../modules/system-volume';

/**
 * Where the music is coming out - AirPods, wired headphones, the speaker - as
 * a store, so the player's label follows headphones being put in or taken out.
 *
 * Null where the native side is missing: web, and builds made before it was
 * added, which an OTA update can still reach. The label is simply left off.
 */
// Read up front: React asks for the snapshot before it subscribes, and a
// null there left the label blank until the route next changed.
let current: OutputRoute | null = read();
let subscription: EventSubscription | null = null;
const listeners = new Set<() => void>();

function read(): OutputRoute | null {
  try {
    return SystemVolume?.getOutputRoute?.() ?? null;
  } catch {
    return null;
  }
}

export function subscribeToOutputRoute(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    // The route may have changed while nothing was listening.
    const fresh = read();
    if (fresh?.name !== current?.name || fresh?.kind !== current?.kind) {
      current = fresh;
      queueMicrotask(() => listeners.forEach((each) => each()));
    }
    if (SystemVolume?.getOutputRoute) {
      subscription = SystemVolume.addListener('onRouteChange', (route) => {
        current = route;
        listeners.forEach((each) => each());
      });
    }
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      subscription?.remove();
      subscription = null;
    }
  };
}

export function getOutputRoute(): OutputRoute | null {
  return current;
}

export function canPickOutput(): boolean {
  return !!SystemVolume?.showRoutePicker;
}

export function showOutputPicker(): void {
  SystemVolume?.showRoutePicker?.().catch(() => {});
}

/** Whether the sound is in someone's ears rather than in the room. */
export function isPrivateListening(route: OutputRoute | null): boolean {
  return !!route && (route.kind === 'headphones' || route.kind === 'bluetooth');
}
