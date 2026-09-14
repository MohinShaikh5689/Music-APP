import { router } from 'expo-router';

import { getTrackArtist, type TrackSummary } from './music';

/**
 * Opens the artist page for a song, from any menu that offers it.
 *
 * The song usually carries its artist's id. Songs saved to a playlist before
 * that id was kept do not, so it is looked up from the song itself - the same
 * fallback the now playing screen uses. Resolves false when no artist could be
 * found, so the caller can say so rather than the tap doing nothing.
 */
export async function openTrackArtist(track: TrackSummary): Promise<boolean> {
  const id = track.artistId ?? (await getTrackArtist(track.videoId).catch(() => null))?.id;
  if (!id) return false;
  router.push({ pathname: '/artist/[id]', params: { id, name: track.artist ?? '' } });
  return true;
}
