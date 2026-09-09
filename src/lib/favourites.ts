import type { ArtistSummary } from './music';
import { FAVOURITE_ARTISTS_TABLE, supabase } from './supabase';

/** An artist the account has asked to hear about, in the order they picked. */
export async function listFavouriteArtists(): Promise<ArtistSummary[]> {
  const { data, error } = await supabase
    .from(FAVOURITE_ARTISTS_TABLE)
    .select('artist_id, name, thumbnail_url')
    .order('added_at', { ascending: true });
  if (error) throw error;

  return (data ?? []).map((row) => ({
    id: row.artist_id,
    name: row.name,
    thumbnailUrl: row.thumbnail_url ?? undefined,
  }));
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
