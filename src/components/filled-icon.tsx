import { Image } from 'expo-image';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { Platform } from 'react-native';

const SOURCES = {
  heart: require('@/assets/images/glyphs/heart.png'),
  play: require('@/assets/images/glyphs/play.png'),
  pause: require('@/assets/images/glyphs/pause.png'),
  next: require('@/assets/images/glyphs/next.png'),
  previous: require('@/assets/images/glyphs/previous.png'),
};

export type FilledIconName = keyof typeof SOURCES;

const SYMBOLS: Record<FilledIconName, SymbolViewProps['name']> = {
  heart: { ios: 'heart.fill', android: 'favorite', web: 'favorite' },
  play: { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' },
  pause: { ios: 'pause.fill', android: 'pause', web: 'pause' },
  next: { ios: 'forward.fill', android: 'skip_next', web: 'skip_next' },
  previous: { ios: 'backward.fill', android: 'skip_previous', web: 'skip_previous' },
};

/**
 * A solid glyph on both platforms.
 *
 * The Material Symbols font that expo-symbols ships has only the outlined
 * shapes, so on Android a "filled" heart came out identical to the empty one
 * and liking a song appeared to do nothing. These are drawn from images there;
 * iOS has real filled symbols and keeps them.
 */
export function FilledIcon({
  name,
  size,
  color,
}: {
  name: FilledIconName;
  size: number;
  color: string;
}) {
  if (Platform.OS !== 'android') {
    return <SymbolView name={SYMBOLS[name]} size={size} tintColor={color} />;
  }
  return (
    <Image
      source={SOURCES[name]}
      tintColor={color}
      contentFit="contain"
      style={{ width: size, height: size }}
    />
  );
}
