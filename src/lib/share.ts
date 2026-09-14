import { Platform, Share } from 'react-native';

import type { TrackSummary } from './music';

/** The song's page on YouTube Music, which opens in the app for anyone who has it. */
export function trackLink(track: TrackSummary): string {
  return `https://music.youtube.com/watch?v=${encodeURIComponent(track.videoId)}`;
}

/**
 * How long the menu Share is chosen from takes to get out of the way.
 *
 * Every Share button sits in a menu that is a Modal, and the menu is closed in
 * the same tap. iOS will not present the share sheet from a view controller
 * that is still being dismissed - it drops the request, and nothing appears.
 * The menu fades out over a few hundred milliseconds, so the sheet waits that
 * long before asking.
 */
const MENU_CLOSE_MS = 400;

/**
 * Hands a song to the system share sheet.
 *
 * iOS takes the link as its own field and draws a preview of it; Android has
 * no such field, so there the link rides at the end of the message.
 */
export async function shareTrack(track: TrackSummary): Promise<void> {
  const url = trackLink(track);
  const name = track.artist ? `${track.title} – ${track.artist}` : track.title;
  await new Promise((resolve) => setTimeout(resolve, MENU_CLOSE_MS));
  try {
    await Share.share(
      Platform.OS === 'ios' ? { message: name, url } : { message: `${name}\n${url}`, title: name }
    );
  } catch (err) {
    // Said out loud: the callers have nothing to show for it, and a share
    // sheet that silently never opens is exactly what hid this the first time.
    console.warn('Could not open the share sheet', err);
  }
}
