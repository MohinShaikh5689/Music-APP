import { fetchLrclibLyrics, type Lyrics, type LyricsQuery } from '../lyrics';
import { getClient } from './client';
import { mintPoToken } from './po-token';

export interface TrackSummary {
  videoId: string;
  title: string;
  artist: string;
  album?: string;
  durationSeconds?: number;
  thumbnailUrl?: string;
}

export interface ArtistSummary {
  id: string;
  name: string;
  subtitle?: string;
  thumbnailUrl?: string;
}

export interface StreamResolution {
  videoId: string;
  url: string;
  mimeType: string;
  bitrate: number;
  audioSampleRate?: number;
  approxDurationMs?: number;
}

/** Song search results and an artist's top songs are the same node shape. */
function toTrackSummary(item: any): TrackSummary {
  return {
    videoId: item.id!,
    title: item.title!,
    artist: item.artists?.map((a: { name: string }) => a.name).join(', ') ?? 'Unknown artist',
    album: item.album?.name,
    durationSeconds: item.duration?.seconds,
    thumbnailUrl: item.thumbnails?.at(-1)?.url,
  };
}

export async function searchTracks(query: string): Promise<TrackSummary[]> {
  const yt = await getClient();
  const results = await yt.music.search(query, { type: 'song' });

  return (results.songs?.contents ?? [])
    .filter((item) => item.id && item.title)
    .map(toTrackSummary);
}

export async function searchArtists(query: string): Promise<ArtistSummary[]> {
  const yt = await getClient();
  const results = await yt.music.search(query, { type: 'artist' });

  return (results.artists?.contents ?? [])
    .filter((item) => item.id && item.name)
    .map((item) => ({
      id: item.id!,
      name: item.name!,
      subtitle: item.subtitle?.text,
      thumbnailUrl: item.thumbnails?.at(-1)?.url,
    }));
}

/**
 * An artist page is a list of shelves: the plain MusicShelf is "Top songs",
 * the carousels are albums, videos and playlists. Only the songs are returned,
 * since those are the only thing this app can play.
 */
export async function getArtistTracks(artistId: string): Promise<TrackSummary[]> {
  const yt = await getClient();
  const artist = await yt.music.getArtist(artistId);
  const shelf = artist.sections?.find((section) => section.type === 'MusicShelf') as
    | { contents?: any[] }
    | undefined;

  return (shelf?.contents ?? [])
    .filter((item) => item.id && item.title)
    .map(toTrackSummary);
}

export async function resolveStream(videoId: string): Promise<StreamResolution> {
  const yt = await getClient();
  const info = await yt.music.getInfo(videoId);
  // codec: 'mp4a' pins AAC/MP4 explicitly rather than trusting "best
  // quality" to avoid picking Opus/WebM, which iOS's AVFoundation can't
  // decode at all. In practice YT Music's chooseFormat({quality:'best'})
  // has landed on AAC/itag 140 for every video tested either way, so this
  // wasn't the cause of ios_track_unplayable - but it's cheap insurance
  // against a video where that isn't true, so keeping it.
  const format = info.chooseFormat({ type: 'audio', quality: 'best', codec: 'mp4a' });
  let url = await format.decipher(yt.session.player);

  // Without a proof-of-origin token YouTube's media servers serve roughly the
  // first megabyte of the stream and 403 everything past it (see po-token.ts),
  // which is what cut tracks off partway through. Degrade rather than fail if
  // attestation is unavailable: ~60s of audio still beats no playback, and the
  // reason is in the log rather than showing up as a mystery 403 later.
  try {
    url = `${url}&pot=${await mintPoToken(videoId)}`;
  } catch (err) {
    console.warn('Could not mint a PO token; playback will stop after ~1MB', err);
  }

  return {
    videoId,
    url,
    mimeType: format.mime_type,
    bitrate: format.bitrate,
    audioSampleRate: format.audio_sample_rate,
    approxDurationMs: format.approx_duration_ms,
  };
}

/**
 * Prefers LRCLIB, which has time-synced lyrics; falls back to YouTube Music's
 * own, which are plain text with no timestamps and so can only be read, not
 * followed. Plenty of tracks have neither.
 */
export async function fetchLyrics(query: LyricsQuery & { videoId: string }): Promise<Lyrics | null> {
  const synced = await fetchLrclibLyrics(query);
  if (synced) return synced;

  const yt = await getClient();
  try {
    const shelf = await yt.music.getLyrics(query.videoId);
    const text = shelf?.description?.text?.trim();
    if (!text) return null;
    return { text, source: shelf?.footer?.text };
  } catch {
    // YouTube raises rather than returning empty when a track has none.
    return null;
  }
}
