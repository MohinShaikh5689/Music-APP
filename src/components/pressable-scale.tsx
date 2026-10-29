import type { ReactNode } from 'react';
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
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
 */
export function PressableScale({
  style,
  children,
  scale = 0.96,
  onPressIn,
  onPressOut,
  ...rest
}: PressableScaleProps) {
  const pressed = useSharedValue(1);
  const animated = useAnimatedStyle(() => ({ transform: [{ scale: pressed.value }] }));

  return (
    <AnimatedPressable
      {...rest}
      onPressIn={(event) => {
        pressed.set(withSpring(scale, DOWN));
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
