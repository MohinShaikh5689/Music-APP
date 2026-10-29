import { NativeModule, requireOptionalNativeModule } from 'expo-modules-core';

export type OutputKind = 'speaker' | 'headphones' | 'bluetooth' | 'airplay' | 'car' | 'external';

export interface OutputRoute {
  /** The device's own name, such as "AirPods Pro", or the phone itself. */
  name: string;
  kind: OutputKind;
}

type SystemVolumeEvents = {
  onVolumeChange: (payload: { volume: number }) => void;
  onRouteChange: (payload: OutputRoute) => void;
};

declare class SystemVolumeModule extends NativeModule<SystemVolumeEvents> {
  /** The device output volume, 0..1. */
  getVolume(): number;
  /** Moves the device output volume. Resolves once the change has been made. */
  setVolume(volume: number): Promise<void>;
  /** Where the sound is going now. Absent on builds made before 1.2.0. */
  getOutputRoute?(): OutputRoute;
  /** The system's output picker on iOS, the Bluetooth settings on Android. */
  showRoutePicker?(): Promise<void>;
}

/**
 * Null on web, and on any build made before this module existed - callers are
 * expected to fall back rather than assume it is there.
 */
export const SystemVolume = requireOptionalNativeModule<SystemVolumeModule>('SystemVolume');
