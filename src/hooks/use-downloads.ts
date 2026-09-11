import { useSyncExternalStore } from 'react';

import { getDownloadsSnapshot, subscribeToDownloads } from '@/lib/downloads';

/** What is saved on the phone, redrawn as songs arrive. */
export function useDownloads() {
  return useSyncExternalStore(subscribeToDownloads, getDownloadsSnapshot, getDownloadsSnapshot);
}
