import { requireOptionalNativeModule } from 'expo-modules-core';

declare class NowPlayingWidgetModule {
  /** False when the app group is missing, which is a build problem, not a runtime one. */
  isSupported(): boolean;
  publish(
    title: string,
    artist: string,
    artworkUrl: string | null,
    isPlaying: boolean
  ): Promise<boolean>;
  clear(): void;
}

/** Null on Android, on web, and on any build made before this module existed. */
export const NowPlayingWidget =
  requireOptionalNativeModule<NowPlayingWidgetModule>('NowPlayingWidget');
