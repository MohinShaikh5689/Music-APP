import {
  downloadTrack,
  getDownloadsSnapshot,
  isDownloaded,
  removeTrackDownload,
} from './downloads';
import type { TrackSummary } from './music';
import { showToast } from './toast';

/** Saves a song to the phone, or takes it off if it is saved or on its way. */
export function toggleTrackDownload(track: TrackSummary): void {
  const { pending, active } = getDownloadsSnapshot();
  const saved = isDownloaded(track.videoId);
  const saving =
    pending.includes(track.videoId) || active.some((item) => item.videoId === track.videoId);
  if (saved || saving) {
    removeTrackDownload(track.videoId);
    showToast(saved ? 'Download removed' : 'Download cancelled');
    return;
  }
  downloadTrack(track);
  showToast('Downloading', { ios: 'arrow.down.circle', android: 'download', web: 'download' });
}
