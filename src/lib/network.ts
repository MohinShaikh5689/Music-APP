import { addNetworkStateListener, getNetworkStateAsync, type NetworkState } from 'expo-network';

/**
 * Whether the phone has a connection at all, for the parts of the app that
 * should behave differently without one.
 *
 * Only a definite "not connected" counts. The reachability half of the answer
 * is a guess the system makes - it reads false on some VPNs and captive
 * networks that stream perfectly well - and being wrong in that direction
 * would refuse to play music that would have played.
 */
let offline = false;
const listeners = new Set<() => void>();

function apply(state: NetworkState): void {
  const next = state.isConnected === false;
  if (next === offline) return;
  offline = next;
  listeners.forEach((listener) => listener());
}

getNetworkStateAsync()
  .then(apply)
  .catch(() => {
    // Unknown is treated as online: the requests themselves will say otherwise.
  });
addNetworkStateListener(apply);

export function isOffline(): boolean {
  return offline;
}

export function subscribeToNetwork(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
