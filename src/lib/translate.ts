import { localStore } from './local-store';

export interface LyricsTranslation {
  /** One English line per line of lyrics, in the same order; blank where the lyric is. */
  lines: string[];
  /** The language the lyrics were found to be in, as a code: "ja", "hi", "en". */
  language: string;
}

// Google's translation endpoint for its Chrome dictionary extension: free, no
// key, and it takes many lines in one request and hands them back one for one.
// No lyrics source has English translations - KuGou's and NetEase's are into
// Chinese - so machine translation is the only kind there is.
const ENDPOINT = 'https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=en';
/** Lines sent per request; a song is usually one or two. */
const BATCH_SIZE = 50;
const CACHE_PREFIX = 'lyrics.translation.';

/**
 * A song's lyrics in English, line for line.
 *
 * Kept on the device once made: a song's words do not change, and opening the
 * same song twice should not ask twice.
 */
export async function translateLyrics(
  videoId: string,
  lines: string[]
): Promise<LyricsTranslation | null> {
  const key = `${CACHE_PREFIX}${videoId}`;
  const cached = readCached(key, lines.length);
  if (cached) return cached;

  try {
    const translated: string[] = [];
    const languages = new Map<string, number>();
    for (let from = 0; from < lines.length; from += BATCH_SIZE) {
      const batch = lines.slice(from, from + BATCH_SIZE);
      const response = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: batch.map((line) => `q=${encodeURIComponent(line)}`).join('&'),
      });
      if (!response.ok) throw new Error(`Translation answered ${response.status}`);
      const rows = await response.json();
      if (!Array.isArray(rows) || rows.length !== batch.length) {
        throw new Error('Translation came back a different length');
      }
      rows.forEach((row, at) => {
        const [text, language] = Array.isArray(row) ? row : [row, undefined];
        const sung = !!batch[at].trim();
        translated.push(sung ? String(text ?? '') : '');
        if (sung && typeof language === 'string') {
          languages.set(language, (languages.get(language) ?? 0) + 1);
        }
      });
    }
    // Decided by most lines rather than the first: a Japanese song with an
    // English chorus is still a Japanese song.
    const language = [...languages].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'und';
    const result = { lines: translated, language };
    localStore.set(key, JSON.stringify(result));
    return result;
  } catch (err) {
    console.warn('Could not translate the lyrics', err);
    return null;
  }
}

function readCached(key: string, count: number): LyricsTranslation | null {
  try {
    const parsed = JSON.parse(localStore.get(key) ?? 'null');
    // A different line count means the lyrics came from another source since.
    if (Array.isArray(parsed?.lines) && parsed.lines.length === count) return parsed;
  } catch {
    // Unreadable is the same as absent.
  }
  return null;
}
