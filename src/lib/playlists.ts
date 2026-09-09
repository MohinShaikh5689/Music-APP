import { PLAYLISTS_TABLE, PLAYLIST_TRACKS_TABLE, supabase } from './supabase';
import type { TrackSummary } from './music';

export interface Playlist {
  id: string;
  name: string;
  createdAt: string;
  /** Only present on listings, which count rows rather than fetching them. */
  trackCount?: number;
}

interface TrackRow {
  video_id: string;
  title: string;
  artist: string;
  album: string | null;
  duration_seconds: number | null;
  thumbnail_url: string | null;
}

function toTrack(row: TrackRow): TrackSummary {
  return {
    videoId: row.video_id,
    title: row.title,
    artist: row.artist,
    album: row.album ?? undefined,
    durationSeconds: row.duration_seconds ?? undefined,
    thumbnailUrl: row.thumbnail_url ?? undefined,
  };
}

export async function listPlaylists(): Promise<Playlist[]> {
  // The count comes back as an aggregate on the join rather than a second
  // round trip per playlist.
  const { data, error } = await supabase
    .from(PLAYLISTS_TABLE)
    .select(`id, name, created_at, ${PLAYLIST_TRACKS_TABLE}(count)`)
    .order('created_at', { ascending: false });
  if (error) throw error;

  return (data ?? []).map((row: any) => ({
    id: row.id,
    name: row.name,
    createdAt: row.created_at,
    trackCount: row[PLAYLIST_TRACKS_TABLE]?.[0]?.count ?? 0,
  }));
}

export async function createPlaylist(name: string, userId: string): Promise<Playlist> {
  const { data, error } = await supabase
    .from(PLAYLISTS_TABLE)
    .insert({ name: name.trim(), user_id: userId })
    .select('id, name, created_at')
    .single();
  if (error) throw error;
  return { id: data.id, name: data.name, createdAt: data.created_at, trackCount: 0 };
}

export async function deletePlaylist(playlistId: string): Promise<void> {
  const { error } = await supabase.from(PLAYLISTS_TABLE).delete().eq('id', playlistId);
  if (error) throw error;
}

export async function getPlaylistTracks(playlistId: string): Promise<TrackSummary[]> {
  const { data, error } = await supabase
    .from(PLAYLIST_TRACKS_TABLE)
    .select('video_id, title, artist, album, duration_seconds, thumbnail_url')
    .eq('playlist_id', playlistId)
    .order('position', { ascending: true });
  if (error) throw error;
  return (data ?? []).map(toTrack);
}

/**
 * Adds to the end. Positions are sparse doubles, so this only needs to know
 * the current last one - and removing a track never renumbers the rest.
 */
export async function addTrackToPlaylist(playlistId: string, track: TrackSummary): Promise<void> {
  const { data, error: readError } = await supabase
    .from(PLAYLIST_TRACKS_TABLE)
    .select('position')
    .eq('playlist_id', playlistId)
    .order('position', { ascending: false })
    .limit(1);
  if (readError) throw readError;

  const { error } = await supabase.from(PLAYLIST_TRACKS_TABLE).upsert(
    {
      playlist_id: playlistId,
      video_id: track.videoId,
      title: track.title,
      artist: track.artist,
      album: track.album ?? null,
      duration_seconds: track.durationSeconds ?? null,
      thumbnail_url: track.thumbnailUrl ?? null,
      position: (data?.[0]?.position ?? 0) + 1000,
    },
    // A song already in the playlist stays where it is rather than failing
    // the add or landing twice.
    { onConflict: 'playlist_id,video_id', ignoreDuplicates: true }
  );
  if (error) throw error;
}

export async function removeTrackFromPlaylist(playlistId: string, videoId: string): Promise<void> {
  const { error } = await supabase
    .from(PLAYLIST_TRACKS_TABLE)
    .delete()
    .eq('playlist_id', playlistId)
    .eq('video_id', videoId);
  if (error) throw error;
}
