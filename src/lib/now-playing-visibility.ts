/**
 * Whether the full player is open, when the bar that opens it is the one
 * docked in the tab bar.
 *
 * iOS renders a tab bar accessory twice - once for the full bar, once for the
 * bar shrunk on scroll - so the docked bar cannot hold this itself: two
 * copies would each own a player. It lives here, and the tabs render the one
 * player it opens.
 */
let open = false;
const listeners = new Set<() => void>();

function set(next: boolean): void {
  if (next === open) return;
  open = next;
  listeners.forEach((listener) => listener());
}

export const openNowPlaying = () => set(true);
export const closeNowPlaying = () => set(false);
export const isNowPlayingOpen = () => open;

export function subscribeToNowPlaying(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
