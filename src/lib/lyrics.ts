// YouTube Music's own lyrics are plain text with no timestamps, so they can be
// read but never highlighted against playback. LRCLIB is a free, open lyrics
// database that serves LRC-format synced lyrics with no key or auth, and it is
// called straight from the device like everything else here.
export interface SyncedLine {
  timeSec: number;
  text: string;
}

export interface Lyrics {
  /** Always present, so a track with unsynced lyrics is still readable. */
  text: string;
  /** Present only when time-synced lyrics were found. */
  lines?: SyncedLine[];
  /** Attribution to display alongside the text. */
  source?: string;
}

export interface LyricsQuery {
  title: string;
  artist: string;
  album?: string;
  durationSeconds?: number;
}

const LRCLIB_BASE = 'https://lrclib.net/api';
// LRCLIB asks clients to identify themselves rather than send a browser UA.
const HEADERS = { 'User-Agent': 'Music-app (https://github.com/mohin-shaikh-5689/Music-app)' };

const TIME_TAG = /\[(\d+):(\d+(?:[.:]\d+)?)\]/g;

/**
 * Parses LRC text into timed lines. Metadata tags ([ti:], [ar:], [by:] …) fall
 * out naturally because they don't match the mm:ss shape, and a line carrying
 * several timestamps (a repeated chorus) yields one entry per timestamp.
 */
export function parseLrc(lrc: string): SyncedLine[] {
  const lines: SyncedLine[] = [];
  for (const raw of lrc.split('\n')) {
    const tags = [...raw.matchAll(TIME_TAG)];
    if (!tags.length) continue;
    const text = raw.replace(TIME_TAG, '').trim();
    for (const tag of tags) {
      lines.push({
        timeSec: Number(tag[1]) * 60 + Number(tag[2].replace(':', '.')),
        text,
      });
    }
  }
  return lines.sort((a, b) => a.timeSec - b.timeSec);
}

/** Index of the line playing at `positionSec`, or -1 before the first one. */
export function activeLineIndex(lines: SyncedLine[], positionSec: number): number {
  let index = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].timeSec <= positionSec) index = i;
    else break;
  }
  return index;
}

async function getJson(url: string): Promise<any | null> {
  try {
    const response = await fetch(url, { headers: HEADERS });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

function toLyrics(record: any): Lyrics | null {
  if (!record || record.instrumental) return null;
  const synced = typeof record.syncedLyrics === 'string' ? parseLrc(record.syncedLyrics) : [];
  const plain =
    (typeof record.plainLyrics === 'string' && record.plainLyrics.trim()) ||
    synced.map((line) => line.text).join('\n');
  if (!plain.trim()) return null;
  return {
    text: plain,
    lines: synced.length ? synced : undefined,
    source: 'Lyrics from LRCLIB',
  };
}

export async function fetchLrclibLyrics(query: LyricsQuery): Promise<Lyrics | null> {
  if (!query.title || !query.artist) return null;

  const params = new URLSearchParams({ track_name: query.title, artist_name: query.artist });
  if (query.album) params.set('album_name', query.album);
  if (query.durationSeconds) params.set('duration', String(Math.round(query.durationSeconds)));

  const exact = toLyrics(await getJson(`${LRCLIB_BASE}/get?${params.toString()}`));
  if (exact) return exact;

  // /get requires album and duration to line up, and YouTube's metadata often
  // won't (remasters, "(Official Video)" titles, durations off by a second).
  // Search is looser: prefer a synced result whose duration is close to ours.
  const results = await getJson(
    `${LRCLIB_BASE}/search?q=${encodeURIComponent(`${query.artist} ${query.title}`)}`
  );
  if (!Array.isArray(results) || !results.length) return null;

  const withinDuration = (record: any) =>
    !query.durationSeconds ||
    typeof record.duration !== 'number' ||
    Math.abs(record.duration - query.durationSeconds) <= 5;

  const best =
    results.find((r) => r.syncedLyrics && withinDuration(r)) ??
    results.find((r) => r.syncedLyrics) ??
    results.find((r) => withinDuration(r)) ??
    results[0];
  return toLyrics(best);
}
