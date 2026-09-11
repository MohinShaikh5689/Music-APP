// Reading a Spotify playlist, two ways.
//
// Without any setup: the player Spotify serves for embedding carries a track
// list as JSON in the page, which is all this import wants - titles and
// artists to search YouTube Music with. That page stops somewhere around a
// hundred tracks - fifty on one playlist I checked, ninety-eight on another -
// and it is somebody else's page, so it can change shape without warning.
// Every step of that read is guarded and failure is a sentence.
//
// With a client id and secret, from an app registered at
// developer.spotify.com: the official Web API, which pages through a playlist
// of any length. The credentials stay on the device. They belong to the
// person's own Spotify app rather than to a user account, so they grant
// reading public catalogue data and nothing else - no access to anybody's
// account, including their own.

// [\s\S] rather than the dotAll flag, which Hermes has been shakier about.
import { localStore } from './local-store';

const NEXT_DATA = /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/;

export interface SpotifyTrack {
  title: string;
  artist: string;
  durationSeconds?: number;
}

export interface SpotifyPlaylist {
  name: string;
  imageUrl?: string;
  tracks: SpotifyTrack[];
  /** Set when the read was cut short, with the reason to show the user. */
  note?: string;
}

/** Accepts a link, a spotify: URI, or a bare id. */
export function parsePlaylistId(input: string): string | null {
  const trimmed = input.trim();
  const match =
    trimmed.match(/playlist[/:]([A-Za-z0-9]+)/) ?? trimmed.match(/^([A-Za-z0-9]{20,})$/);
  return match?.[1] ?? null;
}

/**
 * The API reads a playlist of any length but needs credentials, and Spotify
 * now requires the account those credentials belong to to have Premium. When
 * that is missing the embed page is still there, so the import falls back to
 * it rather than failing - with a note, because it holds only the first
 * hundred or so songs.
 */
export async function fetchSpotifyPlaylist(
  playlistId: string,
  onProgress?: (loaded: number, total: number) => void
): Promise<SpotifyPlaylist> {
  const credentials = getSpotifyCredentials();
  if (!credentials) return fetchViaEmbed(playlistId);

  try {
    return await fetchViaApi(playlistId, credentials, onProgress);
  } catch (err) {
    if (!(err instanceof PremiumRequiredError)) throw err;
    const playlist = await fetchViaEmbed(playlistId);
    return { ...playlist, note: err.message };
  }
}

/**
 * Spotify's answer to an app whose owner is on a free account. Its own words
 * are "Active premium subscription required for the owner of the app".
 */
class PremiumRequiredError extends Error {
  constructor() {
    super(
      'Spotify only allows API access to apps owned by a Premium account, so this read ' +
        'came from the public page instead - the first hundred songs or so.'
    );
  }
}

async function fetchViaEmbed(playlistId: string): Promise<SpotifyPlaylist> {
  const response = await fetch(`https://open.spotify.com/embed/playlist/${playlistId}`);
  if (!response.ok) {
    throw new Error(
      response.status === 404
        ? 'No playlist at that link. It has to be public.'
        : `Spotify answered ${response.status}`
    );
  }

  const json = NEXT_DATA.exec(await response.text())?.[1];
  if (!json) throw new Error('Could not read that playlist page');

  let entity: any;
  try {
    entity = JSON.parse(json)?.props?.pageProps?.state?.data?.entity;
  } catch {
    throw new Error('Could not read that playlist page');
  }
  // A playlist that does not exist, or is private, still answers 200 - with a
  // page that has no playlist on it.
  if (!entity?.trackList) {
    throw new Error('No playlist there. Check the link, and that it is public.');
  }

  const tracks: SpotifyTrack[] = (entity.trackList ?? [])
    .filter((item: any) => item?.title)
    .map((item: any) => ({
      title: String(item.title),
      artist: String(item.subtitle ?? ''),
      durationSeconds: item.duration ? Math.round(item.duration / 1000) : undefined,
    }));

  return {
    name: String(entity.title ?? entity.name ?? 'Spotify playlist'),
    imageUrl: entity.coverArt?.sources?.[0]?.url,
    tracks,
  };
}

const CLIENT_ID_KEY = 'spotify.clientId';
const CLIENT_SECRET_KEY = 'spotify.clientSecret';
/** Spotify caps a page of playlist tracks at a hundred. */
const PAGE_SIZE = 100;

export interface SpotifyCredentials {
  clientId: string;
  clientSecret: string;
}

export function getSpotifyCredentials(): SpotifyCredentials | null {
  const clientId = localStore.get(CLIENT_ID_KEY);
  const clientSecret = localStore.get(CLIENT_SECRET_KEY);
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export function setSpotifyCredentials(credentials: SpotifyCredentials | null): void {
  if (!credentials) {
    localStore.remove(CLIENT_ID_KEY);
    localStore.remove(CLIENT_SECRET_KEY);
    accessToken = null;
    searchRefused = false;
    return;
  }
  localStore.set(CLIENT_ID_KEY, credentials.clientId.trim());
  localStore.set(CLIENT_SECRET_KEY, credentials.clientSecret.trim());
  accessToken = null;
  // New keys could belong to an account that is allowed where the last was not.
  searchRefused = false;
}

// Tokens last an hour; kept in memory only, with a minute of slack so one
// never expires mid-import.
let accessToken: { value: string; expiresAt: number } | null = null;

async function getAccessToken(credentials: SpotifyCredentials): Promise<string> {
  if (accessToken && accessToken.expiresAt > Date.now()) return accessToken.value;

  const response = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
    }).toString(),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(
      body?.error === 'invalid_client'
        ? 'Spotify rejected those keys. Check the client ID and secret.'
        : `Spotify would not issue a token (${response.status})`
    );
  }

  accessToken = {
    value: body.access_token,
    expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 - 60_000,
  };
  return accessToken.value;
}

/** The whole playlist, however long, through the official API. */
async function fetchViaApi(
  playlistId: string,
  credentials: SpotifyCredentials,
  onProgress?: (loaded: number, total: number) => void
): Promise<SpotifyPlaylist> {
  const token = await getAccessToken(credentials);
  const auth = { Authorization: `Bearer ${token}` };

  const details = await fetch(
    `https://api.spotify.com/v1/playlists/${playlistId}?fields=name,images`,
    { headers: auth }
  );
  if (details.status === 403) throw new PremiumRequiredError();
  if (!details.ok) {
    throw new Error(
      details.status === 404
        ? 'No playlist at that link. It has to be public.'
        : `Spotify answered ${details.status}`
    );
  }
  const meta = await details.json();

  const tracks: SpotifyTrack[] = [];
  let offset = 0;
  let total = 0;
  do {
    const page = await fetch(
      `https://api.spotify.com/v1/playlists/${playlistId}/tracks` +
        `?limit=${PAGE_SIZE}&offset=${offset}` +
        `&fields=total,items(track(name,duration_ms,artists(name)))`,
      { headers: auth }
    );
    if (page.status === 403) throw new PremiumRequiredError();
    if (!page.ok) throw new Error(`Spotify answered ${page.status} reading the songs`);
    const body = await page.json();
    total = body.total ?? 0;

    for (const item of body.items ?? []) {
      const track = item?.track;
      // Local files and removed songs come back as holes in the list.
      if (!track?.name) continue;
      tracks.push({
        title: String(track.name),
        artist: (track.artists ?? []).map((a: { name: string }) => a.name).join(', '),
        durationSeconds: track.duration_ms ? Math.round(track.duration_ms / 1000) : undefined,
      });
    }
    offset += PAGE_SIZE;
    onProgress?.(tracks.length, total);
  } while (offset < total);

  return {
    name: String(meta.name ?? 'Spotify playlist'),
    imageUrl: meta.images?.[0]?.url,
    tracks,
  };
}

/**
 * One recording as Spotify knows it, for identifying a song by its code.
 *
 * Spotify publishes the ISRC on every track it has, which is the reason this
 * is worth a request at all: it is one round trip, against a service with no
 * per-second limit to queue behind, where the alternative is a register that
 * asks to be called once a second and sheds load when it is busy.
 */
export interface SpotifyRecording {
  isrc: string;
  durationMs?: number;
  /** 0-100, used only to break a tie between pressings of the same length. */
  popularity?: number;
}

/** Enough pressings to cover the album cut, the single, and the remasters. */
const SEARCH_LIMIT = 20;
/** Spotify answers in a few hundred milliseconds or it is not going to. */
const SEARCH_TIMEOUT_MS = 5000;

/**
 * Set once Spotify has refused this app, so every later song does not pay a
 * failed round trip to learn the same thing.
 *
 * Spotify restricts the Web API to apps owned by a Premium account, and an app
 * that is not allowed says so with the same 403 every time. Cleared when the
 * credentials change, since that is the one thing that could alter the answer.
 */
let searchRefused = false;

/** Why Spotify is or is not going to answer, so a caller can say which. */
export type SpotifySearchStatus = 'ready' | 'no-keys' | 'refused';

export function spotifySearchStatus(): SpotifySearchStatus {
  if (!getSpotifyCredentials()) return 'no-keys';
  return searchRefused ? 'refused' : 'ready';
}

/**
 * Every ISRC Spotify holds for a title and artist, unfiltered.
 *
 * Nothing is chosen here. Which pressing a song actually is depends on its
 * length, and that judgement belongs with the code that already makes it for
 * the other source rather than being made twice, differently.
 *
 * An empty array means no credentials, no permission, or nothing found - all
 * of which are simply "ask the other source instead". Only a genuine failure
 * throws.
 */
export async function searchRecordings(
  title: string,
  artist: string
): Promise<SpotifyRecording[]> {
  const credentials = getSpotifyCredentials();
  if (!credentials || searchRefused || !title.trim()) return [];

  const query = artist.trim() ? `${title} ${artist}` : title;
  const url =
    `https://api.spotify.com/v1/search?type=track&limit=${SEARCH_LIMIT}` +
    `&q=${encodeURIComponent(query)}`;

  const token = await getAccessToken(credentials);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }

  if (response.status === 401) {
    // The cached token went stale early. One retry, with a fresh one.
    accessToken = null;
    const retry = await fetch(url, {
      headers: { Authorization: `Bearer ${await getAccessToken(credentials)}` },
    });
    if (!retry.ok) throw new Error(`Spotify answered ${retry.status} searching`);
    return readRecordings(await retry.json());
  }
  if (response.status === 403) {
    searchRefused = true;
    // Spotify's own words, because a 403 here has more than one cause - an app
    // whose owner is not Premium, and an app still restricted to the accounts
    // listed in its dashboard, say the same status and different sentences,
    // and only one of those is something the owner can fix.
    const reason = await response.text().catch(() => '');
    console.warn(
      `Spotify will not let this app search; falling back to MusicBrainz alone. ${reason}`.trim()
    );
    return [];
  }
  if (!response.ok) throw new Error(`Spotify answered ${response.status} searching`);
  return readRecordings(await response.json());
}

function readRecordings(body: any): SpotifyRecording[] {
  const items = body?.tracks?.items;
  if (!Array.isArray(items)) return [];
  const out: SpotifyRecording[] = [];
  for (const item of items) {
    const isrc = item?.external_ids?.isrc;
    // Plenty of tracks carry no code, and a track object can come back null
    // where the catalogue has a hole.
    if (typeof isrc !== 'string' || !isrc) continue;
    out.push({
      isrc: isrc.toUpperCase(),
      durationMs: typeof item.duration_ms === 'number' ? item.duration_ms : undefined,
      popularity: typeof item.popularity === 'number' ? item.popularity : undefined,
    });
  }
  return out;
}
