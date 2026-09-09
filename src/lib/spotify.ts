// Reading a Spotify playlist, two ways.
//
// Without any setup: the player Spotify serves for embedding carries a track
// list as JSON in the page, which is all this import wants - titles and
// artists to search YouTube Music with. That page holds fifty tracks and no
// more, and it is somebody else's page, so it can change shape without
// warning. Every step of that read is guarded and failure is a sentence.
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
}

/** Accepts a link, a spotify: URI, or a bare id. */
export function parsePlaylistId(input: string): string | null {
  const trimmed = input.trim();
  const match =
    trimmed.match(/playlist[/:]([A-Za-z0-9]+)/) ?? trimmed.match(/^([A-Za-z0-9]{20,})$/);
  return match?.[1] ?? null;
}

/**
 * Uses the API when there are credentials for it, and the embed page
 * otherwise - which is why an import can quietly stop at fifty songs.
 */
export async function fetchSpotifyPlaylist(
  playlistId: string,
  onProgress?: (loaded: number, total: number) => void
): Promise<SpotifyPlaylist> {
  const credentials = getSpotifyCredentials();
  if (credentials) return fetchViaApi(playlistId, credentials, onProgress);
  return fetchViaEmbed(playlistId);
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
    return;
  }
  localStore.set(CLIENT_ID_KEY, credentials.clientId.trim());
  localStore.set(CLIENT_SECRET_KEY, credentials.clientSecret.trim());
  accessToken = null;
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
