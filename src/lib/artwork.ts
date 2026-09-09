// YouTube Music's search results only carry 120x120 and 60x60 thumbnails,
// which look terrible blown up to a full-screen player or handed to the iOS
// lock screen. Google's image CDN encodes the rendition in a URL suffix
// ("=w120-h120-l90-rj"), and larger ones are real rather than upscaled -
// verified against the CDN: 480x480 is 99KB and 1200x1200 is 411KB for a
// source whose 120x120 is 8KB.
const SIZE_BUCKETS = [120, 240, 480, 720, 1080, 1200];

/**
 * Rewrites a Google image CDN URL to the smallest rendition at least
 * `pixelSize` across. Snapping to buckets rather than using the exact size
 * keeps the URL identical across surfaces that need similar sizes, so the
 * list, mini bar and cache all share one download. URLs without a size suffix
 * are returned untouched.
 */
export function artworkUrl(url: string | undefined, pixelSize: number): string | undefined {
  if (!url) return url;
  const target = SIZE_BUCKETS.find((bucket) => bucket >= pixelSize) ?? SIZE_BUCKETS.at(-1)!;
  return url.replace(/=w\d+-h\d+/, `=w${target}-h${target}`);
}
