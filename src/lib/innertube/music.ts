import {
  fetchKugouLyrics,
  fetchLrclibLyrics,
  fetchNeteaseLyrics,
  fetchYouTubeMusicNativeNames,
  fetchYouTubeMusicTimedLyrics,
  isJapanese,
  withRomajiFrom,
  type Lyrics,
  type LyricsQuery,
} from '../lyrics';
import { localStore } from '../local-store';
import { getClient } from './client';

export interface TrackSummary {
  videoId: string;
  title: string;
  artist: string;
  /** Browse id of the first credited artist, for opening their page. */
  artistId?: string;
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
  /** YouTube Music's own "fans might also like" picks, in its order. */
  similarArtists: ArtistSummary[];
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
  /**
   * YouTube's own HLS playlist for the audio alone, when asked for and
   * offered. Only iOS asks: see resolveStream.
   */
  hlsAudioUrl?: string;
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

/** The page type YouTube Music marks an artist's browse endpoint with. */
const ARTIST_PAGE = 'MUSIC_PAGE_TYPE_ARTIST';

const runPageType = (run: any) =>
  run?.endpoint?.payload?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig
    ?.pageType;

/**
 * Who a song row credits, and the browse id of the artist page behind the name.
 *
 * `item.artists` is the obvious place to look, and search results and an
 * artist's own shelves do fill it in. Playlist rows and album tracks leave it
 * empty though: they spell their artists out only as runs in one of the row's
 * flex columns, and it is those runs that carry the browse ids. Reading them is
 * what makes the artist tappable for an imported playlist, and it is also where
 * those rows' names come from - without it they read as "Unknown artist".
 *
 * That column holds the album and duration too, separated by bullets, so only
 * the runs ahead of the first bullet are part of the credit.
 */
function artistCredits(item: any): { name?: string; id?: string } {
  const parsed = (item?.artists ?? []).filter((a: any) => a?.name);
  if (parsed.length) {
    return {
      name: parsed.map((a: { name: string }) => a.name).join(', '),
      id: parsed.find((a: { channel_id?: string }) => a.channel_id)?.channel_id,
    };
  }

  for (const column of item?.flex_columns ?? []) {
    const runs: any[] = column?.title?.runs ?? [];
    const bullet = runs.findIndex((run) => run?.text?.includes('\u2022'));
    const credit = bullet < 0 ? runs : runs.slice(0, bullet);
    const artist = credit.find((run) => runPageType(run) === ARTIST_PAGE);
    if (!artist) continue;
    // Joined verbatim rather than per name, so a pairing stays "A & B" instead
    // of being rewritten as "A, B".
    return {
      name: credit.map((run) => run.text).join('').trim() || undefined,
      id: artist.endpoint?.payload?.browseId,
    };
  }

  return {};
}

/** Song search results and an artist's top songs are the same node shape. */
function toTrackSummary(item: any): TrackSummary {
  const credits = artistCredits(item);
  return {
    videoId: item.id!,
    title: item.title!,
    artist: credits.name ?? 'Unknown artist',
    artistId: credits.id,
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

/** "(From "Film")", "[Official Video]" and punctuation gone, for comparing titles. */
function plainTitle(value: string): string {
  return value
    .toLowerCase()
    .replace(/[([].*?[)\]]/g, ' ')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

/** Song results kept ahead of every video, whether or not the words line up. */
const TRUSTED_SONGS = 3;

/** Versions nobody means unless they ask for them by name. */
const ALTERNATE =
  /\b(slowed|reverb|lofi|lo-fi|karaoke|instrumental|vocals only|cover|remix|mashup|sped up|8d|nightcore|ringtone|eclipsa)\b/i;

/**
 * What a listener searching for a song wants to see, best first.
 *
 * YouTube Music's own song results, with the ones that carry every word that
 * was typed moved ahead of the loosely related, and altered versions put after
 * the original unless they were asked for. Its videos follow, since plenty of
 * songs - lofi edits, covers, live takes - exist only as one. Within each group
 * YouTube's own order stands.
 */
export async function searchSongs(query: string): Promise<TrackSummary[]> {
  const yt = await getClient();
  const [songs, videos] = await Promise.all([
    searchTracks(query),
    yt.music
      .search(query, { type: 'video' })
      .then((results) =>
        (results.videos?.contents ?? [])
          .filter((item) => item.id && item.title)
          .map((item: any) => {
            const track = toTrackSummary(item);
            // A video credits its channel rather than an artist.
            const channel = (item.authors ?? [])
              .map((author: any) => author?.name)
              .filter(Boolean)
              .join(', ');
            return track.artist === 'Unknown artist' && channel
              ? { ...track, artist: channel }
              : track;
          })
      )
      // The songs are the answer; the videos are extra.
      .catch(() => [] as TrackSummary[]),
  ]);

  const wanted = plainTitle(query);
  const words = wanted.split(' ').filter(Boolean);
  const wantsAlternate = ALTERNATE.test(query);
  const rank = (track: TrackSummary): number => {
    const title = plainTitle(track.title);
    const all = `${title} ${plainTitle(track.artist)} ${plainTitle(track.album ?? '')}`.split(' ');
    // Run together as well, so "ar rahman" finds "A.R. Rahman".
    const joined = all.join('');
    const matches = words.every(
      (word) => all.some((part) => part.startsWith(word)) || (word.length > 1 && joined.includes(word))
    );
    if (!matches) return 3;
    if (!wantsAlternate && ALTERNATE.test(track.title)) return 2;
    return title === wanted || words.some((word) => title.split(' ').includes(word)) ? 0 : 1;
  };
  // Stable, so equal ranks keep the order they came in.
  const ordered = songs
    .map((track, index) => ({
      track,
      // YouTube's own first few are believed over the word match, which knows
      // nothing of misspellings - unless an altered version was asked for.
      rank: Math.min(rank(track), !wantsAlternate && index < TRUSTED_SONGS ? 2 : 3),
    }))
    .sort((a, b) => a.rank - b.rank);

  const seen = new Set<string>();
  const out: TrackSummary[] = [];
  const take = (track: TrackSummary) => {
    if (seen.has(track.videoId)) return;
    seen.add(track.videoId);
    out.push(track);
  };
  // Songs that match, then videos that match, then the rest of the songs.
  ordered.filter((entry) => entry.rank < 3).forEach((entry) => take(entry.track));
  videos.filter((track) => rank(track) < 3).forEach(take);
  ordered.forEach((entry) => take(entry.track));
  return out;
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

/** How many suggestions are worth a row each under the field. */
const MAX_SUGGESTIONS = 8;

/**
 * What YouTube Music would complete the text to, as plain strings.
 *
 * The same list its own search box shows while typing. The response mixes
 * suggestions with entries from the account's own search history, which this
 * client has none of, so only the text of each is kept, once.
 */
export async function getSearchSuggestions(query: string): Promise<string[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const yt = await getClient();
  const sections = await yt.music.getSearchSuggestions(trimmed);
  const texts = sections
    .flatMap((section) => [...(section.contents ?? [])])
    .map((item) => (item as { suggestion?: { toString(): string } }).suggestion?.toString().trim())
    .filter((text): text is string => !!text);
  return [...new Set(texts)].slice(0, MAX_SUGGESTIONS);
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
  const similarArtists: ArtistSummary[] = [];
  const seenArtists = new Set<string>();
  for (const section of artist.sections ?? []) {
    if (section.type !== 'MusicCarouselShelf') continue;
    for (const item of (section as any).contents ?? []) {
      if (!item?.id) continue;
      if (item.item_type === 'album') {
        albums.push({
          id: item.id,
          title: typeof item.title === 'string' ? item.title : (item.title?.text ?? ''),
          subtitle: item.subtitle?.text,
          // These nodes expose `thumbnail`, not `thumbnails`; reading the latter
          // left every album cover blank.
          thumbnailUrl: largestThumbnail(item),
        });
        continue;
      }
      // The related-artists shelf. Taken by the item's own type rather than by
      // the shelf's title, which is localised and worded differently depending
      // on whether the artist is a person, a group or a channel.
      if (item.item_type !== 'artist') continue;
      const name =
        item.name ?? (typeof item.title === 'string' ? item.title : item.title?.text) ?? '';
      // An artist can be both a feature and a suggestion, and a page that lists
      // the same name twice looks broken.
      if (!name || item.id === artistId || seenArtists.has(item.id)) continue;
      seenArtists.add(item.id);
      similarArtists.push({
        id: item.id,
        name,
        subtitle: item.subtitle?.text,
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
    similarArtists,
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

/**
 * The artist behind a track, looked up from the track itself.
 *
 * For tracks whose row never carried a browse id: ones saved to a playlist
 * before the id was being kept, and the few whose credits are plain text. The
 * up-next panel is the source because it is the one place a bare video id leads
 * to a properly credited row. The track's own metadata names its uploader
 * instead, which is frequently a label rather than the artist, and sending
 * someone to a label's page would be worse than not offering the link.
 */
export async function getTrackArtist(
  videoId: string
): Promise<{ name: string; id: string } | null> {
  const yt = await getClient();
  const info = await yt.music.getInfo(videoId);
  const upNext = await info.getUpNext();
  const rows: any[] = (upNext as any)?.contents ?? (upNext as any)?.items ?? [];
  // Only the row for this exact track: the rest of the panel is what plays
  // next, by other artists entirely.
  const row = rows.find((item) => item?.video_id === videoId);
  const credits = artistCredits(row);
  return credits.id && credits.name ? { name: credits.name, id: credits.id } : null;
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
    .map((item: any) => {
      const track = toTrackSummary(item);
      return {
        ...track,
        // The album's artist only where the row credits nobody itself.
        artist: track.artistId ? track.artist : (context.artist ?? track.artist),
        album: album.header?.title?.text,
        thumbnailUrl: largestThumbnail(item) ?? cover,
      };
    });
}

/**
 * The songs YouTube Music would play on from this one.
 *
 * Its own radio for the track, which is the same thing the site queues up when
 * a song is played on its own. The first entry is almost always the song asked
 * about, so it is dropped: this is asked for at the end of a queue, and the
 * answer must not be the song that just finished.
 *
 * An empty list rather than a throw when there is nothing, because the caller
 * is the end of a queue and "nothing follows" is an ordinary answer there.
 */
export async function getRadioTracks(videoId: string): Promise<TrackSummary[]> {
  const yt = await getClient();
  const panel = await yt.music.getUpNext(videoId, true);
  const out: TrackSummary[] = [];
  for (const node of panel?.contents ?? []) {
    // Wrapped entries hide the real one a level down, and the automix preview
    // is a placeholder for songs the server has not chosen yet.
    const item: any = (node as any)?.primary ?? node;
    const id = item?.video_id;
    if (!id || id === videoId) continue;
    if (out.some((track) => track.videoId === id)) continue;
    const artists = item.artists ?? [];
    out.push({
      videoId: id,
      title: item.title?.text ?? item.title ?? 'Unknown',
      artist: artists.map((a: any) => a.name).join(', ') || item.author || 'Unknown artist',
      artistId: artists.find((a: any) => a.channel_id)?.channel_id,
      album: item.album?.name,
      durationSeconds: item.duration?.seconds,
      thumbnailUrl: largestThumbnail(item),
    });
  }
  return out;
}

export async function resolveStream(
  videoId: string,
  options: { hls?: boolean } = {}
): Promise<StreamResolution> {
  const yt = await getClient();
  // Asked as visionOS rather than as the web client the rest of this module
  // browses with. YouTube now refuses to hand stream formats to a web client
  // it has not attested - it answers with images and nothing else - and the
  // attestation it wants is BotGuard's, which a WebView can no longer satisfy
  // well enough: every token minted was accepted by us and rejected by the
  // media servers, so tracks died about a megabyte in and whole-file
  // downloads were refused outright. The visionOS client is handed ordinary
  // pre-signed URLs and is asked for no token at all.
  const info = await yt.getInfo(videoId, { client: 'VISIONOS' });
  // codec: 'mp4a' pins AAC/MP4 explicitly rather than trusting "best
  // quality" to avoid picking Opus/WebM, which iOS's AVFoundation can't
  // decode at all. In practice YT Music's chooseFormat({quality:'best'})
  // has landed on AAC/itag 140 for every video tested either way, so this
  // wasn't the cause of ios_track_unplayable - but it's cheap insurance
  // against a video where that isn't true, so keeping it.
  const format = info.chooseFormat({ type: 'audio', quality: 'best', codec: 'mp4a' });
  // The sample rate matters beyond fidelity. A downloaded song was reporting
  // exactly twice its real length while the same song streamed reported it
  // correctly, and the two differ only in who reads the duration: streaming
  // computes it from the file's own segment index, where a local file is
  // handed to AVFoundation to parse. An exact doubling is the signature of a
  // half-rate core with SBR on top - HE-AAC - which a parser that misses the
  // SBR extension reads as twice the running time. Logged so the next such
  // report says which format it was rather than needing to be reasoned about.
  console.log(
    `Stream ${videoId}: itag=${format.itag} ${format.mime_type}` +
      ` ${format.audio_sample_rate ?? '?'}Hz ${Math.round((format.bitrate ?? 0) / 1000)}kbps` +
      ` ${Math.round(Number(format.approx_duration_ms) / 1000)}s`
  );
  // No `pot` appended: the visionOS client's URLs carry their own
  // authorisation, and a token minted for a different client is not something
  // the media servers are expecting to see on one.
  const url = await format.decipher(yt.session.player);

  // The file URL above is now served only up to about its first megabyte to
  // some phones - measured on an iPhone: every song stopped at 39.9s, the
  // start of the first synthesized segment to reach past 1MB, and a freshly
  // resolved URL stopped at the same byte. YouTube's own HLS playlist splits
  // the audio into separate ~7s files instead, so no request reaches that far
  // into anything, and AVPlayer plays it as it is. Best effort: without one,
  // the caller still has the file URL.
  let hlsAudioUrl: string | undefined;
  const manifestUrl = info.streaming_data?.hls_manifest_url;
  if (options.hls && manifestUrl) {
    hlsAudioUrl = await pickHlsAudioPlaylist(manifestUrl).catch((err) => {
      console.warn(`No HLS audio for ${videoId}`, err);
      return undefined;
    });
  }

  return {
    videoId,
    url,
    mimeType: format.mime_type,
    bitrate: format.bitrate,
    audioSampleRate: format.audio_sample_rate,
    approxDurationMs: format.approx_duration_ms,
    hlsAudioUrl,
  };
}

/**
 * The audio-only renditions in YouTube's HLS master playlist, best first:
 * 234 is AAC-LC at ~128kbps, 233 HE-AAC at ~48kbps. The master itself would
 * have AVPlayer fetch a video track too, so the audio playlist is used alone.
 */
const HLS_AUDIO_ITAGS = ['234', '233'];

async function pickHlsAudioPlaylist(manifestUrl: string): Promise<string | undefined> {
  const res = await fetch(manifestUrl);
  if (!res.ok) throw new Error(`HLS manifest request failed with status ${res.status}`);
  const audio = (await res.text())
    .split('\n')
    .filter((line) => line.startsWith('#EXT-X-MEDIA:') && line.includes('TYPE=AUDIO'))
    .map((line) => line.match(/URI="([^"]+)"/)?.[1])
    .filter((uri): uri is string => !!uri);
  for (const itag of HLS_AUDIO_ITAGS) {
    const match = audio.find((uri) => uri.includes(`/itag/${itag}/`));
    if (match) return match;
  }
  return undefined;
}

/**
 * Lyrics already looked up, or being looked up now.
 *
 * Words do not change, and the lookup can take a dozen requests across four
 * services. Holding the promise rather than the answer means the lookup begun
 * when a song starts is the one the player then waits on, not a second one.
 */
const lyricsCache = new Map<string, Promise<Lyrics | null>>();

/** Found lyrics are also kept on the phone, so a song heard before has them at once. */
const LYRICS_PREFIX = 'lyrics.v1.';
const LYRICS_INDEX = 'lyrics.v1.index';
const MAX_SAVED_LYRICS = 150;
/** How long "none found" is believed: it may only have been a bad connection. */
const NO_LYRICS_TTL_MS = 60_000;

function savedLyrics(videoId: string): Lyrics | null {
  try {
    const raw = localStore.get(LYRICS_PREFIX + videoId);
    return raw ? (JSON.parse(raw) as Lyrics) : null;
  } catch {
    return null;
  }
}

function saveLyrics(videoId: string, lyrics: Lyrics): void {
  try {
    const index: string[] = JSON.parse(localStore.get(LYRICS_INDEX) ?? '[]');
    const next = [videoId, ...index.filter((id) => id !== videoId)];
    for (const old of next.splice(MAX_SAVED_LYRICS)) localStore.remove(LYRICS_PREFIX + old);
    localStore.set(LYRICS_PREFIX + videoId, JSON.stringify(lyrics));
    localStore.set(LYRICS_INDEX, JSON.stringify(next));
  } catch {
    // Only the saved copy is lost.
  }
}

/**
 * Prefers timed lyrics from wherever they are: KuGou (timed by the word), then
 * YouTube Music's phone-app lyrics (timed by the line), then LRCLIB and NetEase.
 * YouTube Music's plain text is the last resort, readable but not followable.
 */
export async function fetchLyrics(
  query: LyricsQuery & { videoId: string }
): Promise<Lyrics | null> {
  const { videoId } = query;
  const running = lyricsCache.get(videoId);
  if (running) return running;
  const saved = savedLyrics(videoId);
  const lookup = saved ? Promise.resolve(saved) : lookUpLyrics(query);
  lyricsCache.set(videoId, lookup);
  try {
    const found = await lookup;
    if (!found) {
      setTimeout(() => lyricsCache.delete(videoId), NO_LYRICS_TTL_MS);
    } else if (!saved && found.lines) {
      // Untimed words are not kept: a timed version may turn up later.
      saveLyrics(videoId, found);
    }
    return found;
  } catch (err) {
    lyricsCache.delete(videoId);
    throw err;
  }
}

/** The share of a track's sung lines that carry a romanised reading. */
function romajiCoverage(lyrics: Lyrics | null): number {
  const sung = lyrics?.lines?.filter((line) => line.text) ?? [];
  return sung.length ? sung.filter((line) => line.romaji).length / sung.length : 0;
}

async function lookUpLyrics(query: LyricsQuery & { videoId: string }): Promise<Lyrics | null> {
  // Asked together, since all three are usually worth having. KuGou's word
  // timings win when it has them; YouTube Music's line timings come next, and
  // they belong to this exact video, so they cannot be someone else's song.
  const youtubeAsked = fetchYouTubeMusicTimedLyrics(query.videoId, query.durationSeconds);
  const nativeAsked = fetchYouTubeMusicNativeNames(query.videoId);
  // Nothing else can beat word timings, so those are taken as soon as they
  // land instead of waiting for the slower answers. Japanese goes on, because
  // its reading may have to come from elsewhere.
  const kugouByName = await fetchKugouLyrics(query);
  if (kugouByName?.lines?.some((line) => line.words?.length) && !isJapanese(kugouByName.text)) {
    return kugouByName;
  }
  const [youtube, native] = await Promise.all([youtubeAsked, nativeAsked]);

  // The names as the act writes them, tried wherever the ones we were given
  // find nothing - which is every Japanese act YouTube Music romanises.
  const nativeQuery =
    native && (native.title !== query.title || native.artist !== query.artist)
      ? { ...query, ...native }
      : null;
  const byEitherName = async (lookUp: (q: LyricsQuery) => Promise<Lyrics | null>) => {
    const found = await lookUp(query);
    if (found?.lines || !nativeQuery) return found;
    return (await lookUp(nativeQuery)) ?? found;
  };

  const kugou =
    kugouByName?.lines || !nativeQuery
      ? kugouByName
      : ((await fetchKugouLyrics(nativeQuery)) ?? kugouByName);
  const synced =
    (kugou?.lines?.some((line) => line.words?.length) ? kugou : null) ??
    (youtube?.lines ? youtube : null) ??
    (kugou?.lines ? kugou : null);
  if (synced) {
    if (!isJapanese(synced.text)) return synced;
    // NetEase fills in the lines these have no reading for. Where it would
    // cover far more of the song - KuGou has no reading for some tracks, and
    // YouTube Music never has one - NetEase's own lyrics are taken whole, as a
    // reading is worth more than word timings to anyone who cannot read kana.
    const netease = await byEitherName(fetchNeteaseLyrics);
    const merged = withRomajiFrom(synced, netease);
    return netease?.lines && romajiCoverage(netease) > romajiCoverage(merged) + 0.25
      ? netease
      : merged;
  }

  // Asked now rather than after LRCLIB has failed; it is only used if it has.
  const neteaseAsked = byEitherName(fetchNeteaseLyrics);

  // LRCLIB next: it matches on album and duration, which is a firmer guard
  // against landing on a cover or a remix than a search result is.
  const lrclib = await byEitherName(fetchLrclibLyrics);
  if (lrclib?.lines) return lrclib;

  // Reached both when LRCLIB knows nothing and when it has the words but no
  // timings, because timings are the difference between lyrics you can follow
  // and a wall of text. Measured on ten tracks LRCLIB had nine of them synced
  // and one plain, and NetEase had that one synced.
  const netease = await neteaseAsked;
  if (netease?.lines) return netease;
  if (lrclib) return lrclib;
  if (netease) return netease;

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
