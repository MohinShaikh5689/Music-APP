import type { ReactNode } from 'react';
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';

import { useTheme } from '@/hooks/use-theme';
import { MATERIAL, ripple } from '@/lib/ripple';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

const DOWN = { damping: 20, stiffness: 420, mass: 0.6 } as const;
const UP = { damping: 14, stiffness: 260, mass: 0.6 } as const;

interface PressableScaleProps extends Omit<PressableProps, 'style' | 'children'> {
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
  /** How far it gives under the finger. Cards a little, small buttons more. */
  scale?: number;
}

/**
 * A card that gives under the finger and springs back, as the covers in Apple
 * Music do - where dimming to 60% read as the card switching off rather than
 * as being pressed. Runs on the UI thread, so it keeps up with the finger.
 * On Android it stays put and ripples instead, as Material surfaces do.
 */
export function PressableScale({
  style,
  children,
  scale = 0.96,
  onPressIn,
  onPressOut,
  ...rest
}: PressableScaleProps) {
  const theme = useTheme();
  const pressed = useSharedValue(1);
  // Material answers a touch with ink, not by moving the surface.
  const give = MATERIAL ? 1 : scale;
  const animated = useAnimatedStyle(() => ({ transform: [{ scale: pressed.value }] }));

  return (
    <AnimatedPressable
      android_ripple={ripple(theme.text + '1F')}
      {...rest}
      onPressIn={(event) => {
        pressed.set(withSpring(give, DOWN));
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        pressed.set(withSpring(1, UP));
        onPressOut?.(event);
      }}
      style={[style, animated]}>
      {children}
    </AnimatedPressable>
  );
}
