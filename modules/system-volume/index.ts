import { NativeModule, requireOptionalNativeModule } from 'expo-modules-core';

type SystemVolumeEvents = {
  onVolumeChange: (payload: { volume: number }) => void;
};

declare class SystemVolumeModule extends NativeModule<SystemVolumeEvents> {
  /** The device output volume, 0..1. */
  getVolume(): number;
  /** Moves the device output volume. Resolves once the change has been made. */
  setVolume(volume: number): Promise<void>;
}

/**
 * Null on web, and on any build made before this module existed - callers are
 * expected to fall back rather than assume it is there.
 */
export const SystemVolume = requireOptionalNativeModule<SystemVolumeModule>('SystemVolume');
