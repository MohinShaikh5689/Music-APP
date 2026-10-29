import type { Palette } from '@/hooks/use-theme';

/** For covers with no colour to read, or before it has been read. */
const FALLBACK = '#2A2A30';

function hexToHsl(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1, 7), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

/**
 * The player's colours, taken from the cover.
 *
 * Apple Music's player is always the cover's own colour, deep enough for white
 * type, whatever the phone's light or dark setting - so this is too. The hue
 * is kept, the saturation is lifted a little so a muted average does not turn
 * to mud, and the lightness is pinned to a dark band. Controls are white, and
 * everything secondary is white at reduced strength, which picks up the
 * colour underneath it rather than sitting on top as grey.
 *
 * Kept as six- and eight-digit hex: some components add an alpha suffix to
 * text, accent and danger, which only works on six.
 */
export function playerPalette(artColor: string | null): Palette {
  const [h, s, l] = hexToHsl(artColor ?? FALLBACK);
  const saturation = s < 0.08 ? s : Math.min(s * 1.15, 0.72);
  const lightness = Math.min(Math.max(l * 0.6, 0.14), 0.3);
  const background = hslToHex(h, saturation, lightness);
  return {
    text: '#FFFFFF',
    background,
    backgroundElement: '#FFFFFF1F',
    backgroundSelected: '#FFFFFF33',
    textSecondary: '#FFFFFFA3',
    accent: '#FFFFFF',
    accentText: background,
    danger: '#FF8A7A',
  };
}
