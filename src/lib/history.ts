import { HISTORY_TABLE, supabase } from './supabase';
import type { TrackSummary } from './music';

/**
 * How many rows the home page reads. One row per play, so this is a window on
 * recent listening rather than the whole history - enough to rank artists
 * from without paging through months of it.
 */
const WINDOW = 200;

interface HistoryRow {
  video_id: string;
  title: string;
  artist: string;
  album: string | null;
  duration_seconds: number | null;
  thumbnail_url: string | null;
}

function toTrack(row: HistoryRow): TrackSummary {
  return {
    videoId: row.video_id,
    title: row.title,
    artist: row.artist,
    album: row.album ?? undefined,
    durationSeconds: row.duration_seconds ?? undefined,
    thumbnailUrl: row.thumbnail_url ?? undefined,
  };
}

/**
 * Records a play, if anyone is signed in to record it for. Deliberately
 * quiet: nothing about playback should fail because a history row did not
 * land, and playing music signed out is a normal thing to do.
 */
export async function recordPlay(track: TrackSummary): Promise<void> {
  const { data } = await supabase.auth.getSession();
  const userId = data.session?.user.id;
  if (!userId) return;

  await supabase.from(HISTORY_TABLE).insert({
    user_id: userId,
    video_id: track.videoId,
    title: track.title,
    artist: track.artist,
    album: track.album ?? null,
    duration_seconds: track.durationSeconds ?? null,
    thumbnail_url: track.thumbnailUrl ?? null,
  });
}

export interface Listening {
  /** Most recently played first, one entry per song. */
  recent: TrackSummary[];
  /** Artist names, most played first. */
  topArtists: string[];
}

export async function getListening(): Promise<Listening> {
  const { data, error } = await supabase
    .from(HISTORY_TABLE)
    .select('video_id, title, artist, album, duration_seconds, thumbnail_url')
    .order('played_at', { ascending: false })
    .limit(WINDOW);
  if (error) throw error;

  const rows = (data ?? []) as HistoryRow[];

  // Deduplicated here rather than in SQL: the rows are already in hand and in
  // order, and "distinct on" through PostgREST costs a view.
  const seen = new Set<string>();
  const recent: TrackSummary[] = [];
  const playsPerArtist = new Map<string, number>();
  for (const row of rows) {
    if (!seen.has(row.video_id)) {
      seen.add(row.video_id);
      recent.push(toTrack(row));
    }
    playsPerArtist.set(row.artist, (playsPerArtist.get(row.artist) ?? 0) + 1);
  }

  const topArtists = [...playsPerArtist.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([artist]) => artist);

  return { recent, topArtists };
}
