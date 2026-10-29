import { localStore } from './local-store';
import type { ArtistSummary } from './music';
import { isOffline } from './network';
import { FAVOURITE_ARTISTS_TABLE, storedSession, supabase } from './supabase';

const CACHE_PREFIX = 'favourites.listing.';

function cacheKey(): string | null {
  const userId = storedSession()?.user.id;
  return userId ? `${CACHE_PREFIX}${userId}` : null;
}

function readCached(key: string | null): ArtistSummary[] | null {
  const cached = key ? localStore.get(key) : null;
  if (!cached) return null;
  try {
    return JSON.parse(cached) as ArtistSummary[];
  } catch {
    return null;
  }
}

/**
 * An artist the account has asked to hear about, in the order they picked.
 *
 * The last answer is kept on the device, so the home page opened with no
 * connection still knows who was picked instead of asking to pick them again.
 */
export async function listFavouriteArtists(): Promise<ArtistSummary[]> {
  const key = cacheKey();
  if (isOffline()) {
    const cached = readCached(key);
    if (cached) return cached;
  }
  try {
    const { data, error } = await supabase
      .from(FAVOURITE_ARTISTS_TABLE)
      .select('artist_id, name, thumbnail_url')
      .order('added_at', { ascending: true });
    if (error) throw error;

    const artists = (data ?? []).map((row) => ({
      id: row.artist_id,
      name: row.name,
      thumbnailUrl: row.thumbnail_url ?? undefined,
    }));
    if (key) {
      try {
        localStore.set(key, JSON.stringify(artists));
      } catch {
        // Only the offline copy is lost.
      }
    }
    return artists;
  } catch (err) {
    const cached = readCached(key);
    if (cached) return cached;
    throw err;
  }
}

export async function addFavouriteArtist(artist: ArtistSummary, userId: string): Promise<void> {
  const { error } = await supabase.from(FAVOURITE_ARTISTS_TABLE).upsert(
    {
      user_id: userId,
      artist_id: artist.id,
      name: artist.name,
      thumbnail_url: artist.thumbnailUrl ?? null,
    },
    // Picking an artist already picked is a no-op, not an error.
    { onConflict: 'user_id,artist_id', ignoreDuplicates: true }
  );
  if (error) throw error;
}

export async function removeFavouriteArtist(artistId: string): Promise<void> {
  const { error } = await supabase.from(FAVOURITE_ARTISTS_TABLE).delete().eq('artist_id', artistId);
  if (error) throw error;
}
