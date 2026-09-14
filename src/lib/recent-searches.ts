import { localStore } from './local-store';

/**
 * What was searched for lately, newest first, kept on the device.
 *
 * Searching is mostly searching again - the song from yesterday, the artist
 * whose name is hard to spell - and retyping it is the whole cost of that.
 */
const KEY = 'search.recent';
const MAX_RECENT = 10;

export function getRecentSearches(): string[] {
  try {
    const parsed = JSON.parse(localStore.get(KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    // Anything unreadable is treated as no history rather than a broken screen.
    return [];
  }
}

function save(list: string[]): string[] {
  try {
    localStore.set(KEY, JSON.stringify(list));
  } catch {
    // Remembering is a convenience, not the search.
  }
  return list;
}

/**
 * Moves a search to the front. Matched without regard to case, so "ado" and
 * "Ado" are one entry - the latest spelling wins.
 */
export function rememberSearch(query: string): string[] {
  const trimmed = query.trim();
  if (!trimmed) return getRecentSearches();
  const rest = getRecentSearches().filter((q) => q.toLowerCase() !== trimmed.toLowerCase());
  return save([trimmed, ...rest].slice(0, MAX_RECENT));
}

export function forgetSearch(query: string): string[] {
  return save(getRecentSearches().filter((q) => q !== query));
}

export function clearRecentSearches(): string[] {
  return save([]);
}
