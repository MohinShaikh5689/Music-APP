import { Image } from 'expo-image';

// Blurhash packs its lowest-frequency term - the image's average colour - into
// the four characters after the header, as plain sRGB. Asking for a 1x1 hash
// therefore asks for exactly that colour and nothing else. It is the only way
// to read a colour out of an image here: pixel access is a native module, and
// this has to stay a JS-only change.
const BASE83 =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~';

function decodeAverageColor(hash: string): string | null {
  if (hash.length < 6) return null;
  let value = 0;
  for (let index = 2; index < 6; index++) {
    const digit = BASE83.indexOf(hash[index]);
    if (digit < 0) return null;
    value = value * 83 + digit;
  }
  const channels = [(value >> 16) & 255, (value >> 8) & 255, value & 255];
  return `#${channels.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

/** The artwork's average colour as a hex string, or null if it can't be read. */
export async function averageArtworkColor(uri: string): Promise<string | null> {
  try {
    const hash = await Image.generateBlurhashAsync(uri, [1, 1]);
    return hash ? decodeAverageColor(hash) : null;
  } catch {
    // Not implemented on web, and a hash of an image that failed to load is
    // no reason to fail the page around it.
    return null;
  }
}
