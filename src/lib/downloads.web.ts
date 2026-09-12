import type { TrackSummary } from './music';

/**
 * There are no downloads on the web build.
 *
 * The browser has no place to put a few hundred megabytes of audio that the
 * player could then be pointed at, and web playback goes through the backend
 * proxy anyway (see music.web.ts). Everything here answers "nothing is saved",
 * so the screens that offer downloads simply never show the offer.
 */
export interface DownloadsSnapshot {
  tracks: Readonly<Record<string, never>>;
  playlists: Readonly<Record<string, readonly string[]>>;
  pending: readonly string[];
  active: readonly { videoId: string; title: string }[];
  progress: Readonly<Record<string, number>>;
  failed: Readonly<Record<string, string>>;
  etaSeconds: number | null;
}

export interface PlaylistDownloadState {
  activeTitle: string | null;
  wanted: boolean;
  have: number;
  total: number;
  working: boolean;
  fraction: number;
  failed: number;
  etaSeconds: number | null;
}

const EMPTY: DownloadsSnapshot = {
  tracks: {},
  playlists: {},
  pending: [],
  active: [],
  progress: {},
  failed: {},
  etaSeconds: null,
};

export function subscribeToDownloads(_listener: () => void): () => void {
  return () => {};
}

export function getDownloadsSnapshot(): DownloadsSnapshot {
  return EMPTY;
}

export function isDownloaded(_videoId: string): boolean {
  return false;
}

export function localTrackUrl(_videoId: string): string | null {
  return null;
}

export function localArtworkUrl(_videoId: string): string | null {
  return null;
}

export function noteLocalPlaybackFailed(_videoId: string): void {}

export function resumeDownloads(): void {}

export function downloadPlaylist(_playlistId: string, _tracks: TrackSummary[]): void {}

export function removePlaylistDownload(_playlistId: string): void {}

export function downloadTrack(_track: TrackSummary): void {}

export function removeTrackDownload(_videoId: string): void {}

export function playlistDownloadState(
  _current: DownloadsSnapshot,
  _playlistId: string,
  tracks: readonly TrackSummary[]
): PlaylistDownloadState {
  return {
    activeTitle: null,
    wanted: false,
    have: 0,
    total: tracks.length,
    working: false,
    fraction: 0,
    failed: 0,
    etaSeconds: null,
  };
}
