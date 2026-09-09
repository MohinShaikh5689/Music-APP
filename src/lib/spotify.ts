// Reading a Spotify playlist without a Spotify account.
//
// The Web API would need an app registration and a client secret, which has
// no safe home in a phone app. The player Spotify serves for embedding needs
// neither: the page carries the whole track list as JSON, which is all this
// import wants - titles and artists to search YouTube Music with.
//
// It is somebody else's page, so it can change shape without warning. Every
// step below is guarded and the failure is a sentence, not a crash.

// [\s\S] rather than the dotAll flag, which Hermes has been shakier about.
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

export async function fetchSpotifyPlaylist(playlistId: string): Promise<SpotifyPlaylist> {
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
