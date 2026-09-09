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

export interface AlbumSummary {
  id: string;
  title: string;
  subtitle?: string;
  thumbnailUrl?: string;
}

export interface ArtistDetail {
  name: string;
  /** Wide header image (up to 1557x648), for the artist page hero. */
  heroUrl?: string;
  description?: string;
  tracks: TrackSummary[];
  albums: AlbumSummary[];
}

/** A card on the home page: an album or a playlist, both playable. */
export interface HomeItem {
  id: string;
  kind: 'album' | 'playlist';
  title: string;
  subtitle?: string;
  thumbnailUrl?: string;
}

export interface HomeShelf {
  title: string;
  items: HomeItem[];
}

export interface StreamResolution {
  videoId: string;
  url: string;
  mimeType: string;
  bitrate: number;
  audioSampleRate?: number;
  approxDurationMs?: number;
}

/**
 * Nodes expose their images as either `thumbnails` or a singular `thumbnail`
 * array, and the lists are not consistently ordered (artist search returns
 * 120px then 60px), so pick the widest rather than trusting the last.
 */
function largestThumbnail(node: any): string | undefined {
  const list = Array.isArray(node?.thumbnails)
    ? node.thumbnails
    : Array.isArray(node?.thumbnail)
      ? node.thumbnail
      : (node?.thumbnail?.contents ?? []);
  if (!Array.isArray(list) || !list.length) return undefined;
  return [...list].sort((a, b) => (b?.width ?? 0) - (a?.width ?? 0))[0]?.url;
}

/** Song search results and an artist's top songs are the same node shape. */
function toTrackSummary(item: any): TrackSummary {
  return {
    videoId: item.id!,
    title: item.title!,
    artist: item.artists?.map((a: { name: string }) => a.name).join(', ') ?? 'Unknown artist',
    album: item.album?.name,
    durationSeconds: item.duration?.seconds,
    thumbnailUrl: largestThumbnail(item),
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
      thumbnailUrl: largestThumbnail(item),
    }));
}

/**
 * The "Top songs" shelf on an artist page holds only about five entries, but
 * carries an endpoint to the playlist with their full catalogue - following it
 * turns 5 songs into 30 for a typical artist. Albums, singles and EPs come
 * from the page's carousels.
 */
export async function getArtist(artistId: string): Promise<ArtistDetail> {
  const yt = await getClient();
  const artist = await yt.music.getArtist(artistId);
  const shelf = artist.sections?.find((section) => section.type === 'MusicShelf') as any;

  let tracks: TrackSummary[] = [];
  const browseId = shelf?.endpoint?.payload?.browseId;
  if (browseId) {
    try {
      const playlist = await yt.music.getPlaylist(browseId);
      tracks = ((playlist as any).items ?? (playlist as any).contents ?? [])
        .filter((item: any) => item?.id && item?.title)
        .map(toTrackSummary);
    } catch {
      // Fall back to the shelf rather than failing the whole page.
    }
  }
  if (!tracks.length) {
    tracks = (shelf?.contents ?? [])
      .filter((item: any) => item?.id && item?.title)
      .map(toTrackSummary);
  }

  const albums: AlbumSummary[] = [];
  for (const section of artist.sections ?? []) {
    if (section.type !== 'MusicCarouselShelf') continue;
    for (const item of (section as any).contents ?? []) {
      if (item?.item_type !== 'album' || !item.id) continue;
      albums.push({
        id: item.id,
        title: typeof item.title === 'string' ? item.title : (item.title?.text ?? ''),
        subtitle: item.subtitle?.text,
        // These nodes expose `thumbnail`, not `thumbnails`; reading the latter
        // left every album cover blank.
        thumbnailUrl: largestThumbnail(item),
      });
    }
  }

  return {
    name: artist.header?.title?.text ?? '',
    heroUrl: largestThumbnail(artist.header),
    description: (artist.header as any)?.description?.text,
    tracks,
    albums,
  };
}

/**
 * YouTube Music's own home page: shelves of albums and playlists. Signed out,
 * which is what this is, there are no personalised picks - so everything here
 * is something to browse rather than something already chosen.
 */
export async function getHomeFeed(): Promise<HomeShelf[]> {
  const yt = await getClient();
  const home = await yt.music.getHomeFeed();

  const shelves: HomeShelf[] = [];
  for (const section of (home as any).sections ?? []) {
    const title = section?.header?.title?.text ?? section?.title?.text;
    if (!title) continue;
    const items: HomeItem[] = [];
    for (const item of section.contents ?? []) {
      const kind = item?.item_type;
      if ((kind !== 'album' && kind !== 'playlist') || !item.id) continue;
      items.push({
        id: item.id,
        kind,
        title: typeof item.title === 'string' ? item.title : (item.title?.text ?? ''),
        subtitle:
          item.subtitle?.text ?? item.artists?.map((a: { name: string }) => a.name).join(', '),
        thumbnailUrl: largestThumbnail(item),
      });
    }
    if (items.length) shelves.push({ title, items });
  }
  return shelves;
}

/**
 * One of YouTube's own playlists. Named for its source to keep it apart from
 * the user's playlists, which live in Supabase.
 *
 * YouTube hands over about a hundred songs at a time and a token for the
 * rest, so a long playlist is several requests rather than one. The cap is
 * there only to stop something pathological running forever.
 */
const MAX_PLAYLIST_TRACKS = 5000;

export async function getYouTubePlaylist(
  playlistId: string,
  onProgress?: (loaded: number) => void
): Promise<{ name: string; imageUrl?: string; tracks: TrackSummary[] }> {
  const yt = await getClient();
  let page: any = await yt.music.getPlaylist(playlistId);
  const header = page.header;

  const tracks: TrackSummary[] = [];
  const collect = (node: any) => {
    for (const item of node?.items ?? node?.contents ?? []) {
      if (item?.id && item?.title) tracks.push(toTrackSummary(item));
    }
    onProgress?.(tracks.length);
  };

  collect(page);
  while (page?.has_continuation && tracks.length < MAX_PLAYLIST_TRACKS) {
    try {
      page = await page.getContinuation();
    } catch {
      // Keep what was read rather than losing the lot to one bad page.
      break;
    }
    collect(page);
  }

  return {
    name: header?.title?.text ?? 'YouTube playlist',
    imageUrl: largestThumbnail(header),
    tracks,
  };
}

export async function getYouTubePlaylistTracks(playlistId: string): Promise<TrackSummary[]> {
  return (await getYouTubePlaylist(playlistId)).tracks;
}

/**
 * Album track nodes carry no artist or artwork of their own - both are
 * inherited from the album - so the caller supplies them.
 */
export async function getAlbumTracks(
  albumId: string,
  context: { artist?: string; thumbnailUrl?: string } = {}
): Promise<TrackSummary[]> {
  const yt = await getClient();
  const album = await yt.music.getAlbum(albumId);
  const cover = context.thumbnailUrl ?? largestThumbnail(album.header);

  return ((album as any).contents ?? [])
    .filter((item: any) => item?.id && item?.title)
    .map((item: any) => ({
      ...toTrackSummary(item),
      artist:
        item.artists?.map((a: { name: string }) => a.name).join(', ') ??
        context.artist ??
        'Unknown artist',
      album: album.header?.title?.text,
      thumbnailUrl: largestThumbnail(item) ?? cover,
    }));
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
export async function fetchLyrics(
  query: LyricsQuery & { videoId: string }
): Promise<Lyrics | null> {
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
