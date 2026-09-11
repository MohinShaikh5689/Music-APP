import { StyleSheet, View } from 'react-native';

interface ProgressRingProps {
  /** 0 to 1. Values outside that are clamped. */
  fraction: number;
  size: number;
  colour: string;
  /** The unfilled part of the ring. */
  trackColour: string;
  thickness?: number;
}

/**
 * A ring that fills clockwise from twelve o'clock.
 *
 * Drawn out of borders rather than with a drawing library, because the app
 * carries no SVG or canvas and a download indicator is not worth adding one
 * for. The trick is old and exact: a circle whose top and right borders are
 * coloured and the other two transparent is a half-ring, and half of one of
 * those, clipped to one side of the square and rotated, is an arc of any
 * length. Two of them cover the whole circle, the second only appearing once
 * the first has gone all the way round.
 */
export function ProgressRing({
  fraction,
  size,
  colour,
  trackColour,
  thickness = 2.5,
}: ProgressRingProps) {
  const angle = Math.min(1, Math.max(0, fraction)) * 360;
  // Both halves take the same rotation: the clip either side of the square is
  // what makes them describe different parts of the sweep.
  const rotate = `${angle - 135}deg`;
  const half = { width: size / 2, height: size, overflow: 'hidden' as const };
  const arc = {
    width: size,
    height: size,
    borderRadius: size / 2,
    borderWidth: thickness,
    borderTopColor: colour,
    borderRightColor: colour,
    borderBottomColor: 'transparent',
    borderLeftColor: 'transparent',
    transform: [{ rotate }],
  };

  return (
    <View style={{ width: size, height: size }}>
      <View
        style={[
          StyleSheet.absoluteFill,
          { borderRadius: size / 2, borderWidth: thickness, borderColor: trackColour },
        ]}
      />
      {/* The right half of the sweep, from twelve round to six. */}
      <View style={[styles.side, half, { left: size / 2 }]}>
        <View style={[arc, { marginLeft: -size / 2 }]} />
      </View>
      {/* The left half, which only exists past halfway. */}
      {angle > 180 ? (
        <View style={[styles.side, half, { left: 0 }]}>
          <View style={arc} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  side: {
    position: 'absolute',
    top: 0,
  },
});
