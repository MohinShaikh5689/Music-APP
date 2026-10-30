/**
 * A short confirmation at the bottom of the screen - "Playing next" after a
 * swipe - for actions whose result is otherwise out of sight, in the queue.
 * One at a time: a new one replaces whatever is showing.
 */
export interface ToastMessage {
  id: number;
  text: string;
  /** SF Symbol shown before the text. */
  icon?: string;
}

let current: ToastMessage | null = null;
let nextId = 1;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((listener) => listener());

export function showToast(text: string, icon?: string, durationMs = 1800): void {
  current = { id: nextId++, text, icon };
  emit();
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    current = null;
    emit();
  }, durationMs);
}

export function getToast(): ToastMessage | null {
  return current;
}

export function subscribeToToast(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
