// YouTube Music's search results only carry 120x120 and 60x60 thumbnails,
// which look terrible blown up to a full-screen player or handed to the iOS
// lock screen. Google's image CDN encodes the rendition in a URL suffix
// ("=w120-h120-l90-rj"), and larger ones are real rather than upscaled -
// verified against the CDN: 480x480 is 99KB and 1200x1200 is 411KB for a
// source whose 120x120 is 8KB.
const SIZE_BUCKETS = [120, 240, 480, 720, 1080, 1200];

/**
 * Rendition used by the full-screen player and the iOS lock screen. Fixed
 * rather than derived from the exact view size so that prefetching, rendering
 * and the lock screen all request the *same* URL and therefore share one
 * download and one cache entry.
 */
export const FULL_ART_PX = 1080;

/**
 * Rendition used by the list rows and mini bar. Also serves as the player
 * screen's placeholder: by the time a track is playing this one is already
 * cached, so the big artwork can fade in over it instead of over nothing.
 */
export const THUMB_ART_PX = 240;

/**
 * Rendition the artwork's average colour is read from. An average is the same
 * at any size, and reading it from the full frame meant fetching and decoding
 * 106KB before the page could be tinted, against 4KB here - which was most of
 * the delay before the gradient appeared.
 */
export const TINT_SAMPLE_PX = 120;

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

/**
 * The same artwork with no crop applied.
 *
 * An artist's header and their avatar are one image on the CDN, cut to shape
 * by the suffix: "=w2880-h1200-p-l90-rj" is a 2.4:1 slice of it, and the
 * square avatar is a centre cut of the same picture. The `-p` flag is what
 * crops, and the height pins the shape. Asking for a width alone returns the
 * whole frame at its own proportions - for the header above, 1200x675 rather
 * than a band cut out of the middle.
 */
export function uncroppedArtworkUrl(
  url: string | undefined,
  pixelWidth: number
): string | undefined {
  if (!url) return url;
  const suffix = url.lastIndexOf('=');
  if (suffix === -1) return url;
  const target = SIZE_BUCKETS.find((bucket) => bucket >= pixelWidth) ?? SIZE_BUCKETS.at(-1)!;
  return `${url.slice(0, suffix)}=w${target}-l90-rj`;
}
