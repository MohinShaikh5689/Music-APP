import { NativeModule, requireOptionalNativeModule } from 'expo-modules-core';

export interface MusicHapticsStatus {
  /** Whether the listener has Music Haptics switched on in Accessibility. */
  active: boolean;
  /** The recording the system is reporting about, or null for the setting itself. */
  isrc: string | null;
  /** Whether a haptic track is playing along with that recording right now. */
  playing: boolean;
}

type MusicHapticsEvents = {
  onStatusChange: (status: MusicHapticsStatus) => void;
};

declare class MusicHapticsModule extends NativeModule<MusicHapticsEvents> {
  /** False below iOS 18, where none of the rest means anything. */
  isSupported(): boolean;
  isActive(): boolean;
  /** Whether Apple holds a haptic track for one recording. */
  hasHapticTrack(isrc: string): Promise<boolean>;
}

/**
 * Null on Android, on web, and on any build made before this module existed.
 * Callers fall back rather than assuming it is there.
 */
export const MusicHaptics = requireOptionalNativeModule<MusicHapticsModule>('MusicHaptics');
