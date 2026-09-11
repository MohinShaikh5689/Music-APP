/**
 * A uniform shuffle, as a copy.
 *
 * Fisher-Yates rather than `sort(() => Math.random() - 0.5)`, which is the
 * usual one-liner for this and is not a shuffle: a comparator that answers
 * differently every time it is asked breaks the contract sort relies on, and
 * what comes out stays biased towards the order that went in - more so the
 * longer the list, which is exactly the case a shuffle button is pressed in.
 */
export function shuffled<T>(items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
