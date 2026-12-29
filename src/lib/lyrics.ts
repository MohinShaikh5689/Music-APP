import { strFromU8, unzlibSync } from 'fflate';

// Every source here is free, needs no key, and is called straight from the
// device like everything else: YouTube Music's own timed lyrics, KuGou (which
// times every word), LRCLIB (an open LRC database) and NetEase (for romaji).
/** One word of a line, with the moment it is sung. */
export interface SyncedWord {
  startSec: number;
  text: string;
}

export interface SyncedLine {
  timeSec: number;
  text: string;
  /** Romanised reading of `text`, where the source carries one. */
  romaji?: string;
  /**
   * The line's words with their own timings, where the source has them. Most
   * sources time lines only; see `timedWords` for how those are handled.
   */
  words?: SyncedWord[];
}

/** A word with the moment it ends as well, for drawing how much of it is sung. */
export interface TimedWord extends SyncedWord {
  endSec: number;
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
const NETEASE_BASE = 'https://music.163.com/api';
/** How far a candidate's runtime may differ from the track's, in seconds. */
const DURATION_TOLERANCE_SEC = 8;
// LRCLIB asks clients to identify themselves rather than send a browser UA.
const HEADERS = { 'User-Agent': 'Tactus (https://github.com/mohin-shaikh-5689/Music-app)' };
// NetEase serves its open endpoints only to requests that look like they came
// from its own site.
const NETEASE_HEADERS = { ...HEADERS, Referer: 'https://music.163.com/' };

const TIME_TAG = /\[(\d+):(\d+(?:[.:]\d+)?)\]/g;
/** Enhanced LRC's per-word stamp, written inline before each word: "<00:12.34>word". */
const WORD_TAG = /<(\d+):(\d+(?:[.:]\d+)?)>/g;

function tagSeconds(minutes: string, seconds: string): number {
  return Number(minutes) * 60 + Number(seconds.replace(':', '.'));
}

/** The words of an enhanced LRC line, or undefined for a line timed as a whole. */
function parseWordTags(body: string): SyncedWord[] | undefined {
  const stamps = [...body.matchAll(WORD_TAG)];
  if (!stamps.length) return undefined;
  const words: SyncedWord[] = [];
  stamps.forEach((stamp, at) => {
    const from = (stamp.index ?? 0) + stamp[0].length;
    const to = stamps[at + 1]?.index ?? body.length;
    const text = body.slice(from, to);
    if (text.trim()) words.push({ startSec: tagSeconds(stamp[1], stamp[2]), text });
  });
  return words.length ? words : undefined;
}

/** The longest a line is taken to last when estimating its words. */
const MAX_ESTIMATED_LINE_SEC = 10;
/**
 * How much of the gap to the next line is spent singing this one. A line
 * rarely runs right up to the next: there is a breath, or a bar of music.
 */
const SUNG_SHARE = 0.85;

/**
 * A line cut into the pieces that light up one at a time: words where the
 * text has spaces, and single characters where it has none, as Japanese and
 * Chinese do - where a character is the closest thing to a word there is.
 */
function splitWords(text: string): string[] {
  if (/\s/.test(text.trim())) return text.match(/\S+\s*/g) ?? [text];
  // No spaces is only a sign of a script written without them. A single
  // English word has none either, and lit up a letter at a time.
  if (UNSPACED_SCRIPT.test(text)) return Array.from(text);
  return [text];
}

/** Kana, CJK ideographs and Hangul: the scripts that run words together. */
const UNSPACED_SCRIPT = /[぀-ヿ㐀-鿿가-힯豈-﫿]/;

/**
 * Every word of one line with when it starts and ends.
 *
 * The source's own word timings are used where it has them. Everywhere else -
 * which is most songs, since most lyrics are timed a line at a time - the
 * line's time is shared out across its words by how long each one is. That is
 * an estimate, and it drifts on a line sung unevenly, but the line itself
 * still starts exactly on time, so the highlight is never more than a line
 * out of step with the voice.
 */
export function timedWords(lines: SyncedLine[], index: number, durationSec?: number): TimedWord[] {
  const line = lines[index];
  if (!line) return [];
  const nextStart = lines[index + 1]?.timeSec ?? durationSec ?? line.timeSec + MAX_ESTIMATED_LINE_SEC;
  const lineEnd = Math.min(nextStart, line.timeSec + MAX_ESTIMATED_LINE_SEC);

  if (line.words?.length) {
    const words = line.words;
    return words.map((word, at) => ({
      ...word,
      endSec: words[at + 1]?.startSec ?? Math.max(word.startSec + 0.3, lineEnd * SUNG_SHARE + word.startSec * (1 - SUNG_SHARE)),
    }));
  }

  const pieces = splitWords(line.text);
  const weights = pieces.map((piece) => Math.max(1, piece.trim().length));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const span = Math.max(0.5, lineEnd - line.timeSec) * SUNG_SHARE;
  let cursor = line.timeSec;
  return pieces.map((text, at) => {
    const length = (weights[at] / total) * span;
    const word = { text, startSec: cursor, endSec: cursor + length };
    cursor += length;
    return word;
  });
}

/**
 * The furniture YouTube titles carry that no lyrics database knows about:
 * "(Official Music Video)", "[4K]", "(feat. …)" and friends. Lyrics services
 * match on the track's name, so this noise is the difference between a hit and
 * nothing at all - searching six real titles raw found lyrics for three of
 * them, and found all six once stripped.
 */
const TITLE_NOISE =
  /\s*[([][^)\]]*\b(official|lyrics?|video|audio|visuali[sz]er|m\/?v|hd|4k|remaster(ed)?|full version|color coded)\b[^)\]]*[)\]]/gi;
const FEATURED = /\s*[([]\s*(feat|ft)\.?\s[^)\]]*[)\]]/gi;
/** A film song's "(From "Brahmastra")", which no lyrics service puts in the name. */
const SOUNDTRACK = /\s*[([]\s*from\s[^)\]]*[)\]]/gi;
const TRAILING_JOIN = /\s*[-–—|]\s*$/;

/**
 * The track's name as a lyrics database would know it.
 *
 * Uploads routinely repeat the artist in the title ("Marshmello, ILLENIUM -
 * Close My Eyes"), so a leading run that matches the artist is dropped too -
 * but only when it does match, since plenty of song titles contain a dash of
 * their own.
 */
export function lyricsTitle(title: string, artist: string): string {
  let cleaned = title
    .replace(TITLE_NOISE, '')
    .replace(FEATURED, '')
    .replace(SOUNDTRACK, '')
    .replace(TRAILING_JOIN, '');

  const separator = cleaned.match(/\s[-–—]\s/);
  if (separator?.index) {
    const lead = cleaned.slice(0, separator.index).trim().toLowerCase();
    const names = artist
      .toLowerCase()
      .split(/[,&]|\sand\s|\sx\s/)
      .map((name) => name.trim())
      .filter(Boolean);
    if (lead === artist.trim().toLowerCase() || names.some((name) => name && lead === name)) {
      cleaned = cleaned.slice(separator.index + separator[0].length).trim();
    }
  }

  cleaned = cleaned.trim();
  // A title that was nothing but furniture is worse than the original.
  return cleaned || title.trim();
}

/**
 * The forms of a title worth searching for.
 *
 * YouTube Music writes a Japanese release as "原題 - Romanisation", and sending
 * that pair as one query buries the track: searching NetEase for
 * "Ado 好きでいて" puts it first, the pair puts it out of the top three, and the
 * romanised half alone puts it sixth. Which half a database knows varies, so
 * each is tried in turn.
 */
export function lyricsTitleVariants(title: string, artist: string): string[] {
  const cleaned = lyricsTitle(title, artist);
  const halves = cleaned.split(/\s+[-\u2013\u2014]\s+/);
  const variants = halves.length === 2 ? [cleaned, halves[0].trim(), halves[1].trim()] : [cleaned];
  return variants.filter((value, index) => value && variants.indexOf(value) === index);
}

/** Loose enough to survive punctuation, spacing and width differing by service. */
function normalise(value: string): string {
  return value
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[-\u2013\u2014_.,!?:;'"\u201c\u201d\u2018\u2019()[\]{}\u3001\u3002\u30fb\u300c\u300d\u300e\u300f\uff08\uff09\uff5e\uff01\uff1f\uff1a\uff1b]/g, '');
}

/** Placeholders that stand in for an artist rather than naming one. */
const UNNAMED_ARTIST = /^(unknown artist|unknown|various artists|va)$/i;

function isNamedArtist(artist: string): boolean {
  return !!artist.trim() && !UNNAMED_ARTIST.test(artist.trim());
}

function sameTitle(candidate: string, wanted: string): boolean {
  if (!candidate || !wanted) return false;
  if (candidate === wanted) return true;
  // Containment covers "好きでいて" against "好きでいて(Instrumental)", but only once both are long
  // enough that it is not matching on a syllable or two.
  return candidate.length > 3 && wanted.length > 3 && (candidate.includes(wanted) || wanted.includes(candidate));
}

interface Candidate {
  title: string;
  artist: string;
  durationSeconds?: number;
}

/**
 * Whether a search result is the track that was asked for.
 *
 * Every source here is searched rather than looked up by id, so a result is a
 * guess until it is checked. Accepting one on duration alone handed back
 * whatever unrelated song of a similar length happened to rank first, which is
 * how one track's words ended up shown against another's - and why it changed
 * from one lookup to the next, as the ranking moved.
 *
 * The title always has to correspond. The artist does too whenever we know it;
 * where the track carries no real artist name, a known duration stands in, so a
 * different singer's song of the same name is not taken on the title alone.
 */
function isSameTrack(candidate: Candidate, variants: string[], query: LyricsQuery): boolean {
  const name = normalise(candidate.title);
  if (!variants.map(normalise).some((wanted) => sameTitle(name, wanted))) return false;

  const withinDuration =
    !!query.durationSeconds &&
    !!candidate.durationSeconds &&
    Math.abs(candidate.durationSeconds - query.durationSeconds) <= DURATION_TOLERANCE_SEC;
  if (query.durationSeconds && candidate.durationSeconds && !withinDuration) return false;

  // With no real artist name to go on, a known runtime is the only thing
  // separating this track from someone else's song of the same name.
  if (!isNamedArtist(query.artist)) return withinDuration;

  const wanted = normalise(query.artist);
  const performer = normalise(candidate.artist);
  if (!performer) return withinDuration;
  // Deliberately not rescued by a matching runtime: a cover keeps both the
  // title and roughly the length, and the artist is what tells them apart.
  return performer === wanted || performer.includes(wanted) || wanted.includes(performer);
}

/**
 * How to name the match, when it is not plainly the track that was asked for.
 *
 * Every source here is searched, so a match is a judgement. Where that
 * judgement lands on a differently named record the words might belong to
 * another song, and saying so under the lyrics beats leaving it to be guessed
 * at from the words themselves.
 */
function matchNote(candidate: Candidate, variants: string[], query: LyricsQuery): string | undefined {
  const knownTitle = variants.map(normalise).includes(normalise(candidate.title));
  const knownArtist =
    !isNamedArtist(query.artist) || normalise(candidate.artist) === normalise(query.artist);
  if (knownTitle && knownArtist) return undefined;
  return [candidate.title, candidate.artist].filter(Boolean).join(' — ');
}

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
    const body = raw.replace(TIME_TAG, '');
    // Stripped from the text either way: left in, enhanced LRC's word stamps
    // showed up in the lyrics as "<00:12.34>".
    const text = body.replace(WORD_TAG, '').trim();
    const words = parseWordTags(body);
    const firstTime = tagSeconds(tags[0][1], tags[0][2]);
    for (const tag of tags) {
      const timeSec = tagSeconds(tag[1], tag[2]);
      // A repeated chorus carries one set of word stamps for its first time
      // through; every later repeat is the same words, moved along.
      const shift = timeSec - firstTime;
      lines.push({
        timeSec,
        text,
        ...(words
          ? { words: words.map((word) => ({ ...word, startSec: word.startSec + shift })) }
          : {}),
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

/**
 * How long one lyrics service gets to answer. Without a limit a single stalled
 * request on a weak connection held up every other source's answer with it.
 */
const LOOKUP_TIMEOUT_MS = 6000;

async function fetchWithin(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LOOKUP_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function getJson(url: string, headers: Record<string, string> = HEADERS): Promise<any | null> {
  try {
    const response = await fetchWithin(url, { headers });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

/**
 * The share of a track its timings have to reach before they are trusted.
 *
 * Community entries are sometimes collapsed: one 245-second track's record held
 * all 34 of its lines inside the first 33 seconds, so the words raced past
 * during the intro and the final line then sat highlighted for three and a half
 * minutes, which reads as the wrong lyrics entirely. Words genuinely finishing
 * early is common enough - any instrumental outro does it - so the bar is low,
 * catching only timings that cannot be right.
 */
const MIN_SYNC_COVERAGE = 0.4;

function hasUsableTimings(lines: SyncedLine[], durationSeconds?: number): boolean {
  if (!lines.length) return false;
  if (!durationSeconds) return true;
  return lines[lines.length - 1].timeSec / durationSeconds >= MIN_SYNC_COVERAGE;
}

function toLyrics(record: any, durationSeconds?: number, note?: string): Lyrics | null {
  if (!record || record.instrumental) return null;
  const synced = typeof record.syncedLyrics === 'string' ? parseLrc(record.syncedLyrics) : [];
  const plain =
    (typeof record.plainLyrics === 'string' && record.plainLyrics.trim()) ||
    synced.map((line) => line.text).join('\n');
  if (!plain.trim()) return null;
  return {
    text: plain,
    // Dropped rather than shown when they cannot be right: the words are still
    // worth reading, and another source may have them properly timed.
    lines: hasUsableTimings(synced, durationSeconds) ? synced : undefined,
    source: note ? `Lyrics from LRCLIB · ${note}` : 'Lyrics from LRCLIB',
  };
}

export async function fetchLrclibLyrics(query: LyricsQuery): Promise<Lyrics | null> {
  if (!query.title || !query.artist) return null;

  const title = lyricsTitle(query.title, query.artist);
  const params = new URLSearchParams({ track_name: title, artist_name: query.artist });
  if (query.album) params.set('album_name', query.album);
  if (query.durationSeconds) params.set('duration', String(Math.round(query.durationSeconds)));

  const exact = toLyrics(
    await getJson(`${LRCLIB_BASE}/get?${params.toString()}`),
    query.durationSeconds
  );
  if (exact) return exact;

  // /get requires album and duration to line up, and YouTube's metadata often
  // won't (remasters, "(Official Video)" titles, durations off by a second).
  // Search is looser, so every result it offers has to be checked against the
  // track before it is believed.
  const variants = lyricsTitleVariants(query.title, query.artist);
  for (const variant of variants) {
    const results = await getJson(
      `${LRCLIB_BASE}/search?q=${encodeURIComponent(`${query.artist} ${variant}`)}`
    );
    if (!Array.isArray(results) || !results.length) continue;

    const matches = results.filter((record) =>
      isSameTrack(
        {
          title: String(record?.trackName ?? ''),
          artist: String(record?.artistName ?? ''),
          durationSeconds: typeof record?.duration === 'number' ? record.duration : undefined,
        },
        variants,
        query
      )
    );
    const best = matches.find((record) => record.syncedLyrics) ?? matches[0];
    if (!best) continue;
    const found = toLyrics(
      best,
      query.durationSeconds,
      matchNote(
        { title: String(best.trackName ?? ''), artist: String(best.artistName ?? '') },
        variants,
        query
      )
    );
    if (found) return found;
  }
  return null;
}


/**
 * Lines NetEase puts in the lyric body that are credits rather than words -
 * "作词 : …", "Produced by …". Left in they would be highlighted as the first
 * lines of the song, over the intro.
 */
const CREDIT_LINE =
  /^\s*(作词|作曲|编曲|制作人|混音|录音|监制|和声|吉他|贝斯|鼓|Produced|Written|Composed|Arranged|Lyrics?|Music)\s*(by)?\s*[:：]/i;

/**
 * Romanised lines are matched to the original by time rather than by position.
 * The two lists are never the same length, because the original carries credit
 * lines the romanisation leaves out, and the timestamps are written to a
 * different number of decimal places in each - "[00:18.57]" against
 * "[00:18.570]" - so they have to be compared as numbers. Matched that way they
 * line up exactly: 199 of 199 romanised lines across four tracks.
 */
const PAIR_TOLERANCE_SEC = 0.05;

function romajiAt(romaji: SyncedLine[], timeSec: number): string | undefined {
  const hit = romaji.find((line) => Math.abs(line.timeSec - timeSec) < PAIR_TOLERANCE_SEC);
  return hit?.text || undefined;
}

function toNeteaseLyrics(
  lrc: string,
  durationSeconds?: number,
  romalrc?: string,
  note?: string
): Lyrics | null {
  const lines = parseLrc(lrc).filter((line) => line.text && !CREDIT_LINE.test(line.text));
  const romaji = romalrc ? parseLrc(romalrc) : [];
  const paired = romaji.length
    ? lines.map((line) => ({ ...line, romaji: romajiAt(romaji, line.timeSec) }))
    : lines;
  const plain = lines.length
    ? lines.map((line) => line.text).join('\n')
    : lrc.replace(TIME_TAG, '').trim();
  if (!plain.trim()) return null;
  return {
    text: plain,
    lines: hasUsableTimings(paired, durationSeconds) ? paired : undefined,
    source: note
      ? `Lyrics from NetEase Cloud Music · ${note}`
      : 'Lyrics from NetEase Cloud Music',
  };
}

/**
 * The search result that is actually this track, or nothing.
 *
 * The title has to correspond - matching on duration alone handed back whatever
 * unrelated song of a similar length the search happened to rank first, which
 * meant one track's words shown against another's, changing from one lookup to
 * the next as the ranking moved.
 */
function bestNeteaseMatch(songs: any, variants: string[], query: LyricsQuery): any | null {
  if (!Array.isArray(songs) || !songs.length) return null;

  const wantedArtist = normalise(query.artist);
  let best: any = null;
  let bestScore = 0;

  for (const song of songs) {
    // NetEase reports durations in milliseconds.
    const seconds = typeof song?.duration === 'number' ? song.duration / 1000 : undefined;
    const performers = (song?.artists ?? []).map((a: any) => String(a?.name ?? ''));
    if (
      !isSameTrack(
        { title: String(song?.name ?? ''), artist: performers.join(', '), durationSeconds: seconds },
        variants,
        query
      )
    ) {
      continue;
    }

    // Among the results that are this track, prefer the one agreeing on both
    // the performer and the runtime.
    let score = 1;
    if (seconds && query.durationSeconds) score += 1;
    if (
      wantedArtist &&
      performers.some((name: string) => {
        const performer = normalise(name);
        return (
          performer &&
          (performer === wantedArtist ||
            performer.includes(wantedArtist) ||
            wantedArtist.includes(performer))
        );
      })
    ) {
      score += 2;
    }
    if (score > bestScore) {
      best = song;
      bestScore = score;
    }
  }
  return best;
}

/**
 * NetEase Cloud Music, tried after LRCLIB.
 *
 * Its search and lyric endpoints are open, need no key, and return real LRC, so
 * a track it knows gets timed lyrics rather than a wall of text. It carries the
 * Japanese and wider Asian catalogue far better than LRCLIB does - it has
 * LiSA's 紅蓮華, which LRCLIB does not - which is the half of a library most
 * likely to come up empty.
 *
 * Matching is by search rather than on metadata, so the duration is the only
 * guard against landing on a cover or a remix. Where a duration is known, a
 * result that disagrees with it is refused outright.
 */
export async function fetchNeteaseLyrics(query: LyricsQuery): Promise<Lyrics | null> {
  if (!query.title || !query.artist) return null;

  const variants = lyricsTitleVariants(query.title, query.artist);
  let match: any = null;
  for (const variant of variants) {
    const search = await getJson(
      `${NETEASE_BASE}/search/get?type=1&limit=10&s=${encodeURIComponent(`${query.artist} ${variant}`)}`,
      NETEASE_HEADERS
    );
    match = bestNeteaseMatch(search?.result?.songs, variants, query);
    if (match) break;
  }
  if (!match?.id) return null;

  // rv asks for the romanised reading alongside the words, which is the whole
  // reason this is worth reaching for on a Japanese track.
  const lyric = await getJson(
    `${NETEASE_BASE}/song/lyric?id=${encodeURIComponent(match.id)}&lv=1&kv=1&tv=-1&rv=-1`,
    NETEASE_HEADERS
  );
  const lrc = lyric?.lrc?.lyric;
  if (typeof lrc !== 'string') return null;
  const romalrc = lyric?.romalrc?.lyric;
  return toNeteaseLyrics(
    lrc,
    query.durationSeconds,
    typeof romalrc === 'string' ? romalrc : undefined,
    matchNote(
      {
        title: String(match.name ?? ''),
        artist: (match.artists ?? []).map((a: any) => String(a?.name ?? '')).join(', '),
      },
      variants,
      query
    )
  );
}

const YOUTUBE_MUSIC_BASE = 'https://music.youtube.com/youtubei/v1';
// Asked as the iPhone app, because only the phone apps are sent the timings.
const YOUTUBE_MUSIC_APP = { clientName: 'IOS_MUSIC', clientVersion: '7.27.0', hl: 'en' };
const YOUTUBE_MUSIC_APP_UA =
  'com.google.ios.youtubemusic/7.27.0 (iPhone16,2; U; CPU iOS 18_0 like Mac OS X)';

async function askYouTubeMusicApp(
  path: 'next' | 'browse',
  body: Record<string, string>,
  locale: { hl: string; gl?: string } = { hl: 'en' }
): Promise<any | null> {
  try {
    const response = await fetchWithin(`${YOUTUBE_MUSIC_BASE}/${path}?prettyPrint=false`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': YOUTUBE_MUSIC_APP_UA },
      body: JSON.stringify({ context: { client: { ...YOUTUBE_MUSIC_APP, ...locale } }, ...body }),
    });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

/** The first value anywhere in a response that `accept` takes. */
function findDeep(node: any, accept: (key: string, value: any) => boolean): any {
  if (!node || typeof node !== 'object') return undefined;
  for (const [key, value] of Object.entries(node)) {
    if (accept(key, value)) return value;
    const found = findDeep(value, accept);
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * YouTube Music's own lyrics, with a start time on every line.
 *
 * The web client is only ever given the plain text, but the phone apps get the
 * same lyrics timed. Measured on five tracks across Hindi, Japanese and
 * English, the web client had timings for none and the phone client for all
 * five.
 *
 * Nothing is matched on a name: the lyrics belong to this exact video, so this
 * cannot land on a cover or a remix the way a search can.
 */
export async function fetchYouTubeMusicTimedLyrics(
  videoId: string,
  durationSeconds?: number
): Promise<Lyrics | null> {
  const next = await askYouTubeMusicApp('next', { videoId });
  const browseId = findDeep(
    next,
    (key, value) => key === 'browseId' && typeof value === 'string' && value.startsWith('MPLY')
  );
  if (!browseId) return null;

  const page = await askYouTubeMusicApp('browse', { browseId });
  const cues = findDeep(page, (key, value) => key === 'timedLyricsData' && Array.isArray(value));
  if (!Array.isArray(cues) || !cues.length) return null;

  const lines: SyncedLine[] = cues
    .map((cue: any) => {
      const text = String(cue?.lyricLine ?? '').trim();
      // "♪" marks the music between lines; an empty line already means that.
      return { timeSec: Number(cue?.cueRange?.startTimeMilliseconds) / 1000, text: text === '♪' ? '' : text };
    })
    .filter((line: SyncedLine) => Number.isFinite(line.timeSec))
    .sort((a: SyncedLine, b: SyncedLine) => a.timeSec - b.timeSec);
  const text = lines.map((line) => line.text).filter(Boolean).join('\n');
  if (!text) return null;
  return {
    text,
    lines: hasUsableTimings(lines, durationSeconds) ? lines : undefined,
    source: 'Lyrics from YouTube Music',
  };
}

/**
 * The track's title and artist as they are written at home.
 *
 * Asked in English, YouTube Music romanises a Japanese act for the listener -
 * "Kenshi Yonezu", "Yuuri", "OFFICIAL HIGE DANDISM" - while KuGou and NetEase
 * know them only as 米津玄師, 優里 and Official髭男dism, so every one of those
 * searches found nothing. Asked in Japanese, it gives the real names back.
 */
export async function fetchYouTubeMusicNativeNames(
  videoId: string
): Promise<{ title: string; artist: string } | null> {
  const next = await askYouTubeMusicApp('next', { videoId }, { hl: 'ja', gl: 'JP' });
  const item = findDeep(
    next,
    (key, value) => key === 'playlistPanelVideoRenderer' && value?.videoId === videoId
  );
  const title = (item?.title?.runs ?? []).map((run: any) => run?.text ?? '').join('').trim();
  // The byline runs on past the artist - "米津玄師 • Lemon • 2018" - so it is cut
  // at the first separator.
  const runs: any[] = item?.longBylineText?.runs ?? [];
  const cut = runs.findIndex((run) => String(run?.text ?? '').trim() === '•');
  const artist = (cut >= 0 ? runs.slice(0, cut) : runs)
    .map((run) => run?.text ?? '')
    .join('')
    .trim();
  return title && artist ? { title, artist } : null;
}

/** Kana, which only Japanese is written in. */
const KANA = /[぀-ヿ]/;

/** Whether lyrics are Japanese, and so worth a romanised reading. */
export function isJapanese(text: string): boolean {
  return KANA.test(text);
}

/**
 * Timed lyrics with the gaps in their romaji filled from another source.
 *
 * KuGou's own reading is kept where it has one, since it is joined into words;
 * NetEase's comes a syllable at a time, but beats no reading at all - and
 * KuGou has none for some tracks. Lines are paired on their words, which both
 * sources write the same, and the nearer in time wins where a chorus repeats.
 */
export function withRomajiFrom(lyrics: Lyrics, other: Lyrics | null): Lyrics {
  const readings = other?.lines?.filter((line) => line.text && line.romaji);
  if (!lyrics.lines || !readings?.length || other === lyrics) return lyrics;

  const byText = new Map<string, SyncedLine[]>();
  for (const line of readings) {
    const key = normalise(line.text);
    byText.set(key, [...(byText.get(key) ?? []), line]);
  }
  let paired = 0;
  const lines = lyrics.lines.map((line) => {
    const matches = line.text && !line.romaji ? byText.get(normalise(line.text)) : undefined;
    if (!matches?.length) return line;
    const nearest = matches.reduce((best, match) =>
      Math.abs(match.timeSec - line.timeSec) < Math.abs(best.timeSec - line.timeSec) ? match : best
    );
    paired += 1;
    return { ...line, romaji: nearest.romaji };
  });
  return paired ? { ...lyrics, lines } : lyrics;
}

const KUGOU_SEARCH = 'https://mobileservice.kugou.com/api/v3/search/song';
const KUGOU_LYRICS_SEARCH = 'https://krcs.kugou.com/search';
const KUGOU_DOWNLOAD = 'https://lyrics.kugou.com/download';
/** The fixed key a KRC file is scrambled with, after its "krc1" header. */
const KRC_KEY = [64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105];
/** "[lineStartMs,lineLengthMs]" then the words, each "<offsetMs,lengthMs,0>word". */
const KRC_LINE = /^\[(\d+),(\d+)\](.*)$/;
const KRC_WORD = /<(\d+),(\d+),\d+>([^<]*)/g;
/**
 * KuGou's credit lines, which it times as if they were sung over the intro:
 * "Lyrics by：…", and in Chinese any short label before a colon - "词：",
 * "合声编写：" - of which there are too many kinds to list.
 */
const KUGOU_CREDIT =
  /^\s*((Lyrics?|Composed|Produced|Arranged|Written|Music)\s*by|[㐀-鿿]{1,6})\s*[:：]/i;

/** A KRC file as text: base64, then XOR-scrambled, then zlib-compressed. */
function decodeKrc(content: string): string | null {
  try {
    const binary = atob(content);
    if (!binary.startsWith('krc1')) return null;
    const bytes = new Uint8Array(binary.length - 4);
    for (let at = 0; at < bytes.length; at++) {
      bytes[at] = binary.charCodeAt(at + 4) ^ KRC_KEY[at % KRC_KEY.length];
    }
    return strFromU8(unzlibSync(bytes));
  } catch {
    return null;
  }
}

/**
 * KRC's romaji, one reading per line of lyrics, from the base64 JSON in its
 * [language:] tag. Entry type 0 is the reading; type 1 is a Chinese translation.
 */
function krcRomaji(krc: string): string[][] | null {
  const tag = krc.match(/\[language:([^\]]+)\]/)?.[1];
  if (!tag) return null;
  try {
    const json = strFromU8(Uint8Array.from(atob(tag), (char) => char.charCodeAt(0)));
    const entry = JSON.parse(json)?.content?.find((item: any) => item?.type === 0);
    if (!Array.isArray(entry?.lyricContent)) return null;
    // One reading per timed token of the line, written a syllable at a time
    // ("yu me "); closed up here, and joined into words by `romajiWords`.
    return entry.lyricContent.map((tokens: unknown) =>
      // The apostrophe KuGou sometimes leaves before a doubled consonant ("na'tte") goes too.
      Array.isArray(tokens) ? tokens.map((token) => String(token).replace(/[\s']+/g, '')) : []
    );
  } catch {
    return null;
  }
}

/**
 * Particles, which are read as words of their own. Only the ones seldom found
 * inside a word: と, も and よ are particles too, but splitting on them broke
 * こと into "ko to" and ように into "yo u ni".
 */
const PARTICLES = new Set(['は', 'が', 'を', 'に', 'の', 'で', 'へ']);
const HIRAGANA_ONLY = /^[぀-ゟー]+$/;

/**
 * A line's romaji in words - "imada ni anata no koto wo yume ni miru" - where
 * every source writes it a syllable at a time: "i ma da ni a na ta no ko to".
 *
 * KuGou gives a reading per character, so the characters say where words
 * fall. A particle stands on its own; kana run on after a kanji, as its
 * ending does; and a kanji or katakana after kana begins a new word. KuGou
 * already writes a small っ into the reading beside it ("kki", "ccha").
 * Japanese has no spaces to go by, so this is a rule of thumb - "ながら" comes
 * out "na ga ra" - but it reads as words.
 */
function romajiWords(sources: string[], readings: string[]): string {
  const words: string[] = [];
  let previous: 'particle' | 'kana' | 'other' | 'latin' | 'space' | null = null;
  sources.forEach((raw, at) => {
    const source = raw.trim();
    if (!source) {
      previous = 'space';
      return;
    }
    // A token read as part of its neighbour - small っ, a long ー - is listed
    // with no reading of its own.
    const reading = readings[at] ?? '';
    if (!reading) return;

    const kind = !UNSPACED_SCRIPT.test(source)
      ? 'latin'
      : PARTICLES.has(source)
        ? 'particle'
        : HIRAGANA_ONLY.test(source)
          ? 'kana'
          : 'other';
    const startsWord =
      !words.length ||
      kind === 'particle' ||
      kind === 'latin' ||
      previous === 'particle' ||
      previous === 'latin' ||
      previous === 'space' ||
      (kind === 'other' && previous === 'kana');
    if (startsWord) words.push(reading);
    else words[words.length - 1] += reading;
    previous = kind;
  });
  return words.join(' ');
}

/** Parses KuGou's KRC into lines that carry their own word timings, and romaji where it has it. */
export function parseKrc(krc: string): SyncedLine[] {
  const readings = krcRomaji(krc);
  const lines: SyncedLine[] = [];
  // Readings are listed one per timed line, in the file's order.
  let row = -1;
  for (const raw of krc.split(/\r?\n/)) {
    const line = raw.match(KRC_LINE);
    if (!line) continue;
    row += 1;
    const startMs = Number(line[1]);
    const words: SyncedWord[] = [];
    // Every token as written, spaces included, since that is what the readings
    // are listed against.
    const tokens: string[] = [];
    for (const word of line[3].matchAll(KRC_WORD)) {
      const text = word[3];
      tokens.push(text);
      if (!text) continue;
      // KuGou times the spaces between words as words of their own. Folded into
      // the word before, the line keeps its spacing without lighting up a gap.
      if (!text.trim()) {
        const last = words[words.length - 1];
        if (last) words[words.length - 1] = { ...last, text: last.text + text };
        continue;
      }
      words.push({ startSec: (startMs + Number(word[1])) / 1000, text });
    }
    const text = words.map((word) => word.text).join('').trim();
    const romaji = readings?.[row]?.length ? romajiWords(tokens, readings[row]) : undefined;
    lines.push({
      timeSec: startMs / 1000,
      text,
      ...(words.length ? { words } : {}),
      // Not on a line already in Latin letters, where it would only repeat it.
      ...(romaji && UNSPACED_SCRIPT.test(text) ? { romaji } : {}),
    });
  }
  lines.sort((a, b) => a.timeSec - b.timeSec);
  // Only Japanese is given a reading here: on a Chinese track it would be
  // pinyin, under a button that says Romaji.
  return lines.some((line) => isJapanese(line.text))
    ? lines
    : lines.map((line) => (line.romaji ? { ...line, romaji: undefined } : line));
}

function kugouCandidate(song: any): Candidate {
  return {
    title: String(song?.songname ?? ''),
    // Performers arrive joined with "、".
    artist: String(song?.singername ?? '').replace(/、/g, ', '),
    durationSeconds: typeof song?.duration === 'number' ? song.duration : undefined,
  };
}

/**
 * KuGou, whose lyrics time every word rather than every line, so karaoke lights
 * up what is actually being sung instead of an estimate.
 *
 * Its catalogue is wide - on a mix of Hindi, Japanese, Chinese and English
 * tracks it had every one - and Hindi comes romanised, as most people read it.
 * Found by search, so the result is held to the same checks as every other.
 */
export async function fetchKugouLyrics(query: LyricsQuery): Promise<Lyrics | null> {
  if (!query.title || !query.artist) return null;

  const variants = lyricsTitleVariants(query.title, query.artist);
  let match: any = null;
  // Searched with the first performer only: a query naming three of them finds
  // nothing, and the match is still checked against them all.
  const leadArtist = query.artist.split(/,|&|\sx\s/i)[0].trim() || query.artist;
  for (const variant of variants) {
    // Built by hand: KuGou takes the "+" URLSearchParams writes for a space
    // literally, and finds nothing.
    const search = await getJson(
      `${KUGOU_SEARCH}?format=json&page=1&pagesize=10&showtype=1&keyword=${encodeURIComponent(`${leadArtist} - ${variant}`)}`
    );
    const songs = search?.data?.info;
    if (!Array.isArray(songs)) continue;
    match = songs.find((song: any) => isSameTrack(kugouCandidate(song), variants, query)) ?? null;
    if (match) break;
  }
  if (!match?.hash) return null;

  const found = kugouCandidate(match);
  const seconds = query.durationSeconds ?? found.durationSeconds;
  const candidates = await getJson(
    `${KUGOU_LYRICS_SEARCH}?ver=1&man=yes&client=mobi&hash=${encodeURIComponent(String(match.hash))}` +
      `&keyword=${encodeURIComponent(`${found.artist} - ${found.title}`)}` +
      (seconds ? `&duration=${Math.round(seconds * 1000)}` : '')
  );
  const best = candidates?.candidates?.[0];
  if (!best?.id || !best?.accesskey) return null;

  const download = await getJson(
    `${KUGOU_DOWNLOAD}?ver=1&client=pc&fmt=krc&charset=utf8&id=${encodeURIComponent(best.id)}&accesskey=${encodeURIComponent(best.accesskey)}`
  );
  const krc = typeof download?.content === 'string' ? decodeKrc(download.content) : null;
  if (!krc) return null;

  const lines = parseKrc(krc).filter(
    (line, index) =>
      // The first line is the song's own "Title - Artist", shown over the intro.
      !(index === 0 && line.timeSec < 1 && /\s-\s/.test(line.text)) &&
      !KUGOU_CREDIT.test(line.text)
  );
  const text = lines.map((line) => line.text).filter(Boolean).join('\n');
  if (!text) return null;
  const note = matchNote(found, variants, query);
  return {
    text,
    lines: hasUsableTimings(lines, query.durationSeconds) ? lines : undefined,
    source: note ? `Lyrics from KuGou · ${note}` : 'Lyrics from KuGou',
  };
}
