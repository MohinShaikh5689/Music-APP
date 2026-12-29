import { localStore } from './local-store';
import { isOffline } from './network';
import { PLAYLISTS_TABLE, PLAYLIST_TRACKS_TABLE, storedSession, supabase } from './supabase';
import type { TrackSummary } from './music';

/**
 * Told whenever songs are added to or removed from a playlist, so a listing
 * already on screen can correct its counts instead of waiting to be reopened.
 */
const changeListeners = new Set<(playlistId: string) => void>();

export function subscribeToPlaylistChanges(listener: (playlistId: string) => void): () => void {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}

function noteChanged(playlistId: string): void {
  changeListeners.forEach((listener) => listener(playlistId));
}

/** Rows written per request when renumbering a playlist. */
const ORDER_CHUNK = 100;

export interface Playlist {
  id: string;
  name: string;
  /** Cover art, as a link the user pasted. There is no upload. */
  imageUrl?: string;
  createdAt: string;
  /** Only present on listings, which count rows rather than fetching them. */
  trackCount?: number;
}

interface TrackRow {
  video_id: string;
  title: string;
  artist: string;
  artist_id: string | null;
  album: string | null;
  duration_seconds: number | null;
  thumbnail_url: string | null;
}

function toTrack(row: TrackRow): TrackSummary {
  return {
    videoId: row.video_id,
    title: row.title,
    artist: row.artist,
    artistId: row.artist_id ?? undefined,
    album: row.album ?? undefined,
    durationSeconds: row.duration_seconds ?? undefined,
    thumbnailUrl: row.thumbnail_url ?? undefined,
  };
}

/**
 * The last playlist listing that came back, kept on the device per account.
 *
 * Without it there is no way to reach a downloaded playlist offline: the
 * library and the home page both list playlists from the server, so with no
 * connection they showed nothing to open. Keyed by account so a second account
 * signing in on this phone never sees the first one's playlists.
 */
const LISTING_CACHE_PREFIX = 'playlists.listing.';

function listingCacheKey(): string | null {
  // Read from the session stored on the device, which needs no connection.
  // getSession() does when the access token has expired, and offline it then
  // answers with no session at all - which is when this copy is needed most.
  const userId = storedSession()?.user.id;
  return userId ? `${LISTING_CACHE_PREFIX}${userId}` : null;
}

function readListing(cacheKey: string | null): Playlist[] | null {
  const cached = cacheKey ? localStore.get(cacheKey) : null;
  if (!cached) return null;
  try {
    return JSON.parse(cached) as Playlist[];
  } catch {
    // An unreadable copy is no copy.
    return null;
  }
}

export async function listPlaylists(): Promise<Playlist[]> {
  const cacheKey = listingCacheKey();
  // Offline the request can only fail, and only after waiting to, so the last
  // listing is the answer straight away.
  if (isOffline()) {
    const cached = readListing(cacheKey);
    if (cached) return cached;
  }
  try {
    // The count comes back as an aggregate on the join rather than a second
    // round trip per playlist.
    const { data, error } = await supabase
      .from(PLAYLISTS_TABLE)
      .select(`id, name, image_url, created_at, ${PLAYLIST_TRACKS_TABLE}(count)`)
      .order('created_at', { ascending: false });
    if (error) throw error;

    const playlists = (data ?? []).map((row: any) => ({
      id: row.id,
      name: row.name,
      imageUrl: row.image_url ?? undefined,
      createdAt: row.created_at,
      trackCount: row[PLAYLIST_TRACKS_TABLE]?.[0]?.count ?? 0,
    }));
    if (cacheKey) {
      try {
        localStore.set(cacheKey, JSON.stringify(playlists));
      } catch {
        // Remembering is for offline; this listing is still the answer.
      }
    }
    return playlists;
  } catch (err) {
    // The last listing is a better answer than none, and with no connection it
    // is the only way to get to the playlists that were downloaded for it.
    const cached = readListing(cacheKey);
    if (cached) {
      console.warn('Playlists could not be listed; showing the last listing', err);
      return cached;
    }
    throw err;
  }
}

export async function createPlaylist(name: string, userId: string): Promise<Playlist> {
  const { data, error } = await supabase
    .from(PLAYLISTS_TABLE)
    .insert({ name: name.trim(), user_id: userId })
    .select('id, name, image_url, created_at')
    .single();
  if (error) throw error;
  return {
    id: data.id,
    name: data.name,
    imageUrl: data.image_url ?? undefined,
    createdAt: data.created_at,
    trackCount: 0,
  };
}

/** A URL the app is willing to hand to an image view. */
export function isUsableImageUrl(url: string): boolean {
  return /^https?:\/\/\S+$/i.test(url.trim());
}

/**
 * Asks the server what is actually at the URL, because the common mistake is
 * pasting the address of a page that shows an image rather than the image
 * itself - a Pinterest pin, for instance, is HTML, and an image view given
 * HTML just draws nothing with no explanation.
 *
 * A request for one byte rather than HEAD, which plenty of image hosts refuse.
 * If the check cannot be made at all - offline, or a host that blocks this -
 * the link is allowed through rather than blocked on a guess.
 */
export async function describeImageUrl(url: string): Promise<string | null> {
  let response: Response;
  try {
    response = await fetch(url, { headers: { Range: 'bytes=0-0' } });
  } catch {
    return null;
  }
  if (!response.ok && response.status !== 206) {
    return `That link answered ${response.status}. Check it opens in a browser.`;
  }

  const type = response.headers.get('content-type')?.toLowerCase() ?? '';
  if (type.startsWith('image/')) return null;
  if (type.startsWith('text/html')) {
    return 'That is a web page, not an image. Open the image itself, then copy its address.';
  }
  return type ? `That link is ${type.split(';')[0]}, not an image.` : null;
}

/** Passing an empty string clears the cover. */
export async function setPlaylistImage(
  playlistId: string,
  url: string
): Promise<string | undefined> {
  const trimmed = url.trim();
  if (trimmed && !isUsableImageUrl(trimmed)) {
    throw new Error('That does not look like an image link');
  }
  const { error } = await supabase
    .from(PLAYLISTS_TABLE)
    .update({ image_url: trimmed || null })
    .eq('id', playlistId);
  if (error) throw error;
  return trimmed || undefined;
}

export async function getPlaylist(playlistId: string): Promise<Playlist | null> {
  const { data, error } = await supabase
    .from(PLAYLISTS_TABLE)
    .select('id, name, image_url, created_at')
    .eq('id', playlistId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    id: data.id,
    name: data.name,
    imageUrl: data.image_url ?? undefined,
    createdAt: data.created_at,
  };
}

export async function deletePlaylist(playlistId: string): Promise<void> {
  const { error } = await supabase.from(PLAYLISTS_TABLE).delete().eq('id', playlistId);
  if (error) throw error;
}

/**
 * Each playlist's songs as they last came back, for the same reason as the
 * listing above: a playlist that was opened once can still be opened with no
 * connection, and any of its songs that are downloaded still play from it.
 * Playlist ids are unique across accounts, so they need no account prefix.
 */
const TRACKS_CACHE_PREFIX = 'playlists.tracks.';

function readTracks(playlistId: string): TrackSummary[] | null {
  const cached = localStore.get(`${TRACKS_CACHE_PREFIX}${playlistId}`);
  if (!cached) return null;
  try {
    return JSON.parse(cached) as TrackSummary[];
  } catch {
    return null;
  }
}

export async function getPlaylistTracks(playlistId: string): Promise<TrackSummary[]> {
  if (isOffline()) {
    const cached = readTracks(playlistId);
    if (cached) return cached;
  }
  try {
    const { data, error } = await supabase
      .from(PLAYLIST_TRACKS_TABLE)
      .select('video_id, title, artist, artist_id, album, duration_seconds, thumbnail_url')
      .eq('playlist_id', playlistId)
      .order('position', { ascending: true });
    if (error) throw error;
    const tracks = (data ?? []).map(toTrack);
    try {
      localStore.set(`${TRACKS_CACHE_PREFIX}${playlistId}`, JSON.stringify(tracks));
    } catch {
      // Only the offline copy is lost.
    }
    return tracks;
  } catch (err) {
    const cached = readTracks(playlistId);
    if (cached) {
      console.warn('Playlist songs could not be loaded; showing the last copy', err);
      return cached;
    }
    throw err;
  }
}

/**
 * Gives a playlist with no cover the artwork of a song in it.
 *
 * Written once, into image_url, rather than worked out whenever a list is
 * drawn: the library and the home page would otherwise each have to ask the
 * server for a song per playlist just to show a thumbnail. The `is null` on
 * the update is what makes it one-time - a playlist that already has a cover,
 * whether chosen or adopted this way, is left alone, and the write is a no-op
 * server-side rather than a read followed by a decision.
 */
export async function adoptCover(playlistId: string, thumbnailUrl: string | undefined): Promise<void> {
  if (!thumbnailUrl) return;
  // Not awaited by callers for its result and never fatal: a playlist without
  // a cover is a cosmetic problem, and the song is already in it.
  await supabase
    .from(PLAYLISTS_TABLE)
    .update({ image_url: thumbnailUrl })
    .eq('id', playlistId)
    .is('image_url', null);
}

/**
 * Adds to the end. Positions are sparse doubles, so this only needs to know
 * the current last one - and removing a track never renumbers the rest.
 *
 * Answers whether the song was added, or false when it was already there.
 */
export async function addTrackToPlaylist(
  playlistId: string,
  track: TrackSummary
): Promise<boolean> {
  const { data, error: readError } = await supabase
    .from(PLAYLIST_TRACKS_TABLE)
    .select('position')
    .eq('playlist_id', playlistId)
    .order('position', { ascending: false })
    .limit(1);
  if (readError) throw readError;

  const { data: added, error } = await supabase.from(PLAYLIST_TRACKS_TABLE).upsert(
    {
      playlist_id: playlistId,
      video_id: track.videoId,
      title: track.title,
      artist: track.artist,
      artist_id: track.artistId ?? null,
      album: track.album ?? null,
      duration_seconds: track.durationSeconds ?? null,
      thumbnail_url: track.thumbnailUrl ?? null,
      position: (data?.[0]?.position ?? 0) + 1000,
    },
    // A song already in the playlist stays where it is rather than failing
    // the add or landing twice.
    { onConflict: 'playlist_id,video_id', ignoreDuplicates: true }
  )
    // Only rows actually written come back, which is how a duplicate shows.
    .select('video_id');
  if (error) throw error;
  await adoptCover(playlistId, track.thumbnailUrl).catch(() => {});
  noteChanged(playlistId);
  return !!added?.length;
}

/**
 * Adds many at once, for an import. One row at a time would be one round trip
 * per song, which for a few hundred is most of the wait.
 */
export async function addTracksToPlaylist(
  playlistId: string,
  tracks: TrackSummary[],
  /** Where this block starts in the playlist, counted in songs, not positions. */
  startIndex: number
): Promise<void> {
  if (!tracks.length) return;
  const { error } = await supabase.from(PLAYLIST_TRACKS_TABLE).upsert(
    tracks.map((track, index) => ({
      playlist_id: playlistId,
      video_id: track.videoId,
      title: track.title,
      artist: track.artist,
      artist_id: track.artistId ?? null,
      album: track.album ?? null,
      duration_seconds: track.durationSeconds ?? null,
      thumbnail_url: track.thumbnailUrl ?? null,
      // Numbered from the block's place in the whole playlist. Adding the
      // block's offset to positions that already restart at 1000 per block
      // made the blocks overlap, which shuffled the order.
      position: (startIndex + index + 1) * 1000,
    })),
    { onConflict: 'playlist_id,video_id', ignoreDuplicates: true }
  );
  if (error) throw error;
  // Only the first block of an import: the later ones cannot be the playlist's
  // first song, and the update is pointless once a cover is set.
  if (startIndex === 0) await adoptCover(playlistId, tracks[0].thumbnailUrl).catch(() => {});
}

/**
 * Renumbers the whole playlist to the order given. Positions are rewritten
 * rather than nudged between neighbours because the client does not carry
 * them, and a few hundred songs is three requests either way.
 *
 * The upsert updates on conflict here, unlike the one that adds songs: every
 * row already exists, and its position is the point.
 */
export async function setPlaylistOrder(playlistId: string, tracks: TrackSummary[]): Promise<void> {
  for (let offset = 0; offset < tracks.length; offset += ORDER_CHUNK) {
    const chunk = tracks.slice(offset, offset + ORDER_CHUNK);
    const { error } = await supabase.from(PLAYLIST_TRACKS_TABLE).upsert(
      chunk.map((track, index) => ({
        playlist_id: playlistId,
        video_id: track.videoId,
        title: track.title,
        artist: track.artist,
        artist_id: track.artistId ?? null,
        album: track.album ?? null,
        duration_seconds: track.durationSeconds ?? null,
        thumbnail_url: track.thumbnailUrl ?? null,
        position: (offset + index + 1) * 1000,
      })),
      { onConflict: 'playlist_id,video_id' }
    );
    if (error) throw error;
  }
}

export async function removeTrackFromPlaylist(playlistId: string, videoId: string): Promise<void> {
  const { error } = await supabase
    .from(PLAYLIST_TRACKS_TABLE)
    .delete()
    .eq('playlist_id', playlistId)
    .eq('video_id', videoId);
  if (error) throw error;
  noteChanged(playlistId);
}
