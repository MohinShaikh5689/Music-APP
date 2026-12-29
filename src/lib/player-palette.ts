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

/** Halfway between two hex colours. */
export function mixHex(a: string, b: string, amount = 0.5): string {
  const pa = parseInt(a.slice(1, 7), 16);
  const pb = parseInt(b.slice(1, 7), 16);
  const channel = (shift: number) => {
    const ca = (pa >> shift) & 255;
    const cb = (pb >> shift) & 255;
    return Math.round(ca + (cb - ca) * amount)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${channel(16)}${channel(8)}${channel(0)}`;
}

interface Tuning {
  /** How much of the cover's own lightness survives, before the clamp. */
  keep: number;
  min: number;
  max: number;
  /** White for the player, as Apple Music; a pale tint of the cover on pages. */
  accent: 'white' | 'tint';
}

function build(artColor: string | null, tuning: Tuning): Palette {
  const [h, s, l] = hexToHsl(artColor ?? FALLBACK);
  // Muted averages are lifted so the colour reads as the cover's rather than
  // as mud; greys stay grey.
  const saturation = s < 0.08 ? s : Math.min(Math.max(s * 1.35, 0.35), 0.78);
  const lightness = Math.min(Math.max(l * tuning.keep, tuning.min), tuning.max);
  const background = hslToHex(h, saturation, lightness);
  const accent =
    tuning.accent === 'white' || s < 0.08
      ? '#FFFFFF'
      : hslToHex(h, Math.min(saturation + 0.1, 0.9), 0.8);
  return {
    text: '#FFFFFF',
    background,
    backgroundElement: '#FFFFFF1F',
    backgroundSelected: '#FFFFFF33',
    textSecondary: '#FFFFFFA8',
    accent,
    accentText: background,
    danger: '#FF8A7A',
  };
}

/**
 * The player's colours, taken from the cover.
 *
 * Apple Music's player is always the cover's own colour, deep enough for white
 * type, whatever the phone's light or dark setting - so this is too. Controls
 * are white, and everything secondary is white at reduced strength, which
 * picks up the colour underneath rather than sitting on top of it as grey.
 *
 * Kept as six- and eight-digit hex: some components add an alpha suffix to
 * text, accent and danger, which only works on six.
 */
export function playerPalette(artColor: string | null): Palette {
  return build(artColor, { keep: 0.75, min: 0.22, max: 0.36, accent: 'white' });
}

/**
 * A page's colours, from its artwork - an artist, an album, a playlist - in
 * the same spirit, a shade deeper so long lists stay calm, and with a pale
 * tint of the colour for links such as "Show all".
 */
export function pagePalette(artColor: string): Palette {
  return build(artColor, { keep: 0.6, min: 0.16, max: 0.28, accent: 'tint' });
}

/**
 * What the full-bleed cover in the player dissolves into: between the cover's
 * own average and the player's background, which is about what the blurred
 * copy of the cover behind it shows at that height.
 */
export function heroFadeColour(artColor: string | null): string {
  const palette = playerPalette(artColor);
  return artColor ? mixHex(artColor, palette.background, 0.4) : palette.background;
}
