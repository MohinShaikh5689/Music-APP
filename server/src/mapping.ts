import type { AlbumSummary, TrackSummary } from './types.js';

/**
 * Nodes expose their images as either `thumbnails` or a singular `thumbnail`
 * array, and the lists are not consistently ordered, so pick the widest.
 */
export function largestThumbnail(node: any): string | undefined {
  const list = Array.isArray(node?.thumbnails)
    ? node.thumbnails
    : Array.isArray(node?.thumbnail)
      ? node.thumbnail
      : (node?.thumbnail?.contents ?? []);
  if (!Array.isArray(list) || !list.length) return undefined;
  return [...list].sort((a, b) => (b?.width ?? 0) - (a?.width ?? 0))[0]?.url;
}

/** Shared by song search and an artist's top songs, which return the same node. */
export function toTrackSummary(item: any): TrackSummary {
  return {
    videoId: item.id!,
    title: item.title!,
    artist: item.artists?.map((a: { name: string }) => a.name).join(', ') ?? 'Unknown artist',
    album: item.album?.name,
    durationSeconds: item.duration?.seconds,
    thumbnailUrl: largestThumbnail(item),
  };
}

/**
 * An artist's "Top songs" shelf holds only about five entries, but carries an
 * endpoint to the playlist with their full catalogue. Follow it when present.
 */
export async function artistTracks(yt: any, artistId: string): Promise<TrackSummary[]> {
  const artist = await yt.music.getArtist(artistId);
  const shelf = artist.sections?.find((section: any) => section.type === 'MusicShelf');
  const browseId = shelf?.endpoint?.payload?.browseId;

  if (browseId) {
    try {
      const playlist = await yt.music.getPlaylist(browseId);
      const items = (playlist.items ?? playlist.contents ?? []).filter(
        (item: any) => item?.id && item?.title
      );
      if (items.length) return items.map(toTrackSummary);
    } catch {
      // Fall back to the shelf below rather than failing the whole page.
    }
  }
  return (shelf?.contents ?? [])
    .filter((item: any) => item?.id && item?.title)
    .map(toTrackSummary);
}

/** Albums, singles and EPs from an artist page's carousels. */
export function artistAlbums(artist: any): AlbumSummary[] {
  const albums: AlbumSummary[] = [];
  for (const section of artist.sections ?? []) {
    if (section.type !== 'MusicCarouselShelf') continue;
    for (const item of section.contents ?? []) {
      if (item?.item_type !== 'album' || !item.id) continue;
      albums.push({
        id: item.id,
        title: typeof item.title === 'string' ? item.title : (item.title?.text ?? ''),
        subtitle: item.subtitle?.text,
        // Album carousel nodes expose `thumbnail`, not `thumbnails`; reading
        // the latter left every album cover blank.
        thumbnailUrl: largestThumbnail(item),
      });
    }
  }
  return albums;
}

/**
 * Album tracks carry no artist or artwork of their own - they inherit the
 * album's - so the caller supplies those.
 */
export function albumTracks(
  album: any,
  context: { artist?: string; thumbnailUrl?: string }
): TrackSummary[] {
  const cover = context.thumbnailUrl ?? largestThumbnail(album.header);

  return (album.contents ?? album.items ?? [])
    .filter((item: any) => item?.id && item?.title)
    .map((item: any) => ({
      ...toTrackSummary(item),
      artist:
        item.artists?.map((a: { name: string }) => a.name).join(', ') ??
        context.artist ??
        'Unknown artist',
      album: typeof album.header?.title?.text === 'string' ? album.header.title.text : undefined,
      thumbnailUrl: largestThumbnail(item) ?? cover,
    }));
}
