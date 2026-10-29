import type { TrackSummary } from './music';
import {
  addTrackToPlaylist,
  createPlaylist,
  getPlaylistTracks,
  listPlaylists,
  removeTrackFromPlaylist,
} from './playlists';

/**
 * Liked songs are a playlist like any other, found by this name.
 *
 * A table of their own would have been a second way to store the same thing -
 * a song, in an order, belonging to an account - and everything already built
 * for playlists would have had to be built again for it: reordering, adding to
 * the queue, a cover, the rows on the library page. As a playlist it inherits
 * all of that, and someone who wants to rename it or drag it around can.
 */
export const LIKED_PLAYLIST_NAME = 'Liked Songs';

/**
 * Which songs are liked, shared by every heart on screen.
 *
 * Held here rather than fetched per list: the search results, the queue and
 * the now playing screen can all be showing the same song at once, and they
 * have to agree about it the instant it is tapped.
 */
let likedIds: ReadonlySet<string> = new Set();
let playlistId: string | null = null;
let loadedFor: string | null = null;
const listeners = new Set<() => void>();

function publish(next: ReadonlySet<string>): void {
  likedIds = next;
  listeners.forEach((listener) => listener());
}

export function subscribeToLikes(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Identity only changes when the contents do, so useSyncExternalStore is stable. */
export function getLikedSnapshot(): ReadonlySet<string> {
  return likedIds;
}

export function isLiked(videoId: string): boolean {
  return likedIds.has(videoId);
}

/** The playlist itself, for opening it - null until the likes have loaded. */
export function getLikedPlaylistId(): string | null {
  return playlistId;
}

/**
 * Reads the liked playlist for an account, once. Signing out or switching
 * accounts passes null, which empties it - one account's likes must never be
 * drawn over another's library.
 */
export async function loadLikes(userId: string | undefined): Promise<void> {
  if (!userId) {
    loadedFor = null;
    playlistId = null;
    publish(new Set());
    return;
  }
  if (loadedFor === userId) return;
  loadedFor = userId;
  try {
    // Both reads fall back to the copy kept on the device, so the hearts are
    // right offline too.
    const playlists = await listPlaylists();
    const liked = playlists.find((playlist) => playlist.name === LIKED_PLAYLIST_NAME);
    playlistId = liked?.id ?? null;
    if (!playlistId) {
      // Not created here: an account that has never liked anything should not
      // grow an empty playlist just for opening the app.
      publish(new Set());
      return;
    }
    const tracks = await getPlaylistTracks(playlistId);
    publish(new Set(tracks.map((track) => track.videoId)));
  } catch (err) {
    // Not marked as loaded, so the next attempt - the connection coming back,
    // or the next launch - reads them again instead of keeping none for good.
    if (loadedFor === userId) loadedFor = null;
    throw err;
  }
}

/** Made on the first like rather than on sign up, so it is never empty. */
async function ensurePlaylist(userId: string): Promise<string> {
  if (playlistId) return playlistId;
  const playlists = await listPlaylists();
  const existing = playlists.find((playlist) => playlist.name === LIKED_PLAYLIST_NAME);
  playlistId = existing?.id ?? (await createPlaylist(LIKED_PLAYLIST_NAME, userId)).id;
  return playlistId;
}

/**
 * Likes or unlikes, drawing the new state before the server has agreed.
 *
 * A heart that waits for a round trip feels broken, and the cost of being
 * wrong is one icon for one moment - put back if the write fails.
 */
export async function toggleLike(track: TrackSummary, userId: string): Promise<void> {
  const wasLiked = likedIds.has(track.videoId);
  const next = new Set(likedIds);
  if (wasLiked) next.delete(track.videoId);
  else next.add(track.videoId);
  publish(next);

  try {
    const id = await ensurePlaylist(userId);
    if (wasLiked) await removeTrackFromPlaylist(id, track.videoId);
    else await addTrackToPlaylist(id, track);
  } catch (err) {
    const reverted = new Set(likedIds);
    if (wasLiked) reverted.add(track.videoId);
    else reverted.delete(track.videoId);
    publish(reverted);
    throw err;
  }
}

/**
 * Reads the likes again.
 *
 * Liked songs being an ordinary playlist means they can also be edited as one:
 * a song dropped from it on the playlist page is unliked, and every heart in
 * the app has to hear about that.
 */
export async function refreshLikes(userId: string): Promise<void> {
  loadedFor = null;
  await loadLikes(userId);
}
