const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "3hr ago", the way a playlist header reads it. */
export function relativeTime(iso: string | undefined): string | null {
  if (!iso) return null;
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return null;

  const elapsed = Date.now() - then;
  if (elapsed < HOUR) return `${Math.max(1, Math.round(elapsed / MINUTE))}min ago`;
  if (elapsed < DAY) return `${Math.round(elapsed / HOUR)}hr ago`;
  if (elapsed < 30 * DAY) return `${Math.round(elapsed / DAY)}d ago`;
  return new Date(then).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
