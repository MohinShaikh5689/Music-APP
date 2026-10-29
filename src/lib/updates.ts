import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import { AppState } from 'react-native';

import { isOffline, subscribeToNetwork } from './network';

/**
 * New JavaScript published with `eas update`, fetched in the background.
 *
 * The app never waits for this. The native side is configured to launch
 * whatever it already has straight away (fallbackToCacheTimeout 0), so a
 * launch with no signal is exactly as fast as one with - an update that
 * arrives is used from the next launch, or from a restart the banner offers.
 * Builds without updates configured (a dev client, or a build made before the
 * project was linked to EAS) simply report it as unavailable.
 */

/** Asking more often than this on every return to the app is just noise. */
const MIN_CHECK_INTERVAL_MS = 15 * 60 * 1000;

let lastCheck = 0;
let inFlight: Promise<UpdateCheckOutcome> | null = null;

export type UpdateCheckOutcome = 'unavailable' | 'offline' | 'up-to-date' | 'downloaded' | 'failed';

export function updatesAvailable(): boolean {
  return Updates.isEnabled && !__DEV__;
}

/** Checks and, if there is something new, downloads it. Never throws. */
export function checkForUpdate(force = false): Promise<UpdateCheckOutcome> {
  if (!updatesAvailable()) return Promise.resolve('unavailable');
  if (isOffline()) return Promise.resolve('offline');
  if (inFlight) return inFlight;
  if (!force && Date.now() - lastCheck < MIN_CHECK_INTERVAL_MS) {
    return Promise.resolve('up-to-date');
  }
  lastCheck = Date.now();
  inFlight = (async (): Promise<UpdateCheckOutcome> => {
    try {
      const result = await Updates.checkForUpdateAsync();
      if (!result.isAvailable) return 'up-to-date';
      await Updates.fetchUpdateAsync();
      return 'downloaded';
    } catch (err) {
      console.warn('Update check failed', err);
      return 'failed';
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

/** Restarts into the downloaded update. */
export function applyUpdate(): Promise<void> {
  return Updates.reloadAsync();
}

/**
 * Checks again whenever the app comes back to the front or the connection
 * comes back, which is when there could be something new to find. The launch
 * itself is covered natively. Returns the cleanup.
 */
export function watchForUpdates(): () => void {
  if (!updatesAvailable()) return () => {};
  const appState = AppState.addEventListener('change', (state) => {
    if (state === 'active') checkForUpdate();
  });
  const network = subscribeToNetwork(() => {
    if (!isOffline()) checkForUpdate();
  });
  return () => {
    appState.remove();
    network();
  };
}

/** What the About card shows: the store version, and which JS it is running. */
export function versionLabel(): string {
  const version = Constants.expoConfig?.version ?? '?';
  if (!updatesAvailable() || Updates.isEmbeddedLaunch || !Updates.updateId) {
    return `${version} (built in)`;
  }
  return `${version} (update ${Updates.updateId.slice(0, 8)})`;
}

export const useUpdates = Updates.useUpdates;
