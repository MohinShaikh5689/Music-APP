import { getHistorySnapshot, getStatsSnapshot } from './history';
import { localStore } from './local-store';
import { getRadioTracks, type TrackSummary } from './music';
import { shuffled } from './shuffle';

const CACHE_KEY = 'home.daily-mix.v1';
/** Songs the mix is grown from; each one is a request. */
const SEEDS = 4;
const MIX_SIZE = 25;
/** Songs heard this recently are left out: the shelf is for something else. */
const RECENT_SKIP = 15;

interface StoredMix {
  day: string;
  tracks: TrackSummary[];
}

/** The phone's own date, so the mix turns over at its midnight and not UTC's. */
export function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
}

function read(): StoredMix | null {
  try {
    const raw = localStore.get(CACHE_KEY);
    const saved = raw ? (JSON.parse(raw) as StoredMix) : null;
    return saved?.tracks?.length ? saved : null;
  } catch {
    return null;
  }
}

/** The last mix made, whatever its day, for drawing before a new one lands. */
export function cachedDailyMix(): TrackSummary[] {
  return read()?.tracks ?? [];
}

/**
 * Songs to start from: what is played most and what was played lately, picked
 * at random from the top of each so two days do not grow from the same four.
 * Someone new has neither, and starts from the artists they chose.
 */
function pickSeeds(fallback: readonly TrackSummary[]): TrackSummary[] {
  const most = Object.values(getStatsSnapshot())
    .sort((a, b) => b.seconds - a.seconds)
    .slice(0, 20)
    .map((entry) => entry.track);
  const pools = [shuffled(most), shuffled(getHistorySnapshot().slice(0, 20)), shuffled(fallback)];
  const seeds: TrackSummary[] = [];
  const artists = new Set<string>();
  // One artist each where there are enough to go round.
  for (const unique of [true, false]) {
    for (let i = 0; seeds.length < SEEDS && pools.some((pool) => i < pool.length); i += 1) {
      for (const pool of pools) {
        const track = pool[i];
        if (!track || seeds.length >= SEEDS) continue;
        if (seeds.some((seed) => seed.videoId === track.videoId)) continue;
        if (unique && artists.has(track.artist)) continue;
        artists.add(track.artist);
        seeds.push(track);
      }
    }
  }
  return seeds;
}

/**
 * Today's recommendations: YouTube Music's radio for a few songs this listener
 * plays, dealt together. Made once a day and kept, so the shelf is the same
 * each time the app opens until tomorrow; `fresh` makes a new one now.
 */
export async function getDailyMix(
  fallback: readonly TrackSummary[],
  fresh = false
): Promise<TrackSummary[]> {
  const saved = read();
  if (!fresh && saved?.day === today()) return saved.tracks;

  const seeds = pickSeeds(fallback);
  if (!seeds.length) return [];
  const stations = await Promise.all(
    seeds.map((seed) => getRadioTracks(seed.videoId).catch(() => [] as TrackSummary[]))
  );

  const skip = new Set(
    [...seeds, ...getHistorySnapshot().slice(0, RECENT_SKIP)].map((track) => track.videoId)
  );
  const tracks: TrackSummary[] = [];
  const decks = stations.map((station) => shuffled(station));
  const deepest = Math.max(0, ...decks.map((deck) => deck.length));
  for (let i = 0; i < deepest && tracks.length < MIX_SIZE; i += 1) {
    for (const deck of decks) {
      const track = deck[i];
      if (!track || skip.has(track.videoId) || tracks.length >= MIX_SIZE) continue;
      skip.add(track.videoId);
      tracks.push(track);
    }
  }
  // Yesterday's is a better answer than an empty shelf on a bad connection.
  if (!tracks.length) return saved?.tracks ?? [];
  try {
    localStore.set(CACHE_KEY, JSON.stringify({ day: today(), tracks } satisfies StoredMix));
  } catch {
    // It is made again next time.
  }
  return tracks;
}
