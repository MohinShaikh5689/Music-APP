import { Image } from 'expo-image';
import { useState } from 'react';
import { StyleSheet } from 'react-native';

import { FULL_FADE_GRADIENT_URI } from '@/components/backdrop-gradient';

/** Until the file loads and reports its own shape. */
const WIDE_ASPECT = 16 / 9;
/** The share of the picture that dissolves into the page's colour. */
const DISSOLVE = 0.45;
/** Until the page has been measured. */
const MIN_TINT_HEIGHT = 560;

interface ArtworkHeaderProps {
  uri?: string;
  /** The artwork's own colour, from averageArtworkColor. */
  tint: string | null;
  /** Height of the whole scrollable page, so the colour can reach its end. */
  pageHeight: number;
}

/**
 * The artist's picture at the top of a page, shown whole and dissolving into
 * the artwork's own colour, which the page then carries on with.
 *
 * A fragment rather than a container: the colour has to run past the picture
 * and down the rest of the page, and a wrapper would clip it. So this expects
 * to be the first thing in a positioned parent, and everything after it in
 * the tree paints on top.
 */
export function ArtworkHeader({ uri, tint, pageHeight }: ArtworkHeaderProps) {
  // The picture is shown at its own proportions, which are not known until it
  // loads - `cover` would crop the image this is meant to show whole.
  const [aspect, setAspect] = useState(WIDE_ASPECT);
  const [height, setHeight] = useState(0);

  if (!uri) return null;

  return (
    <>
      <Image
        source={{ uri }}
        contentFit="contain"
        style={[styles.picture, { aspectRatio: aspect }]}
        onLayout={({ nativeEvent }) => setHeight(nativeEvent.layout.height)}
        onLoad={({ source }) => {
          if (source?.width && source?.height) setAspect(source.width / source.height);
        }}
      />

      {tint && height ? (
        <>
          <Image
            source={{ uri: FULL_FADE_GRADIENT_URI }}
            contentFit="fill"
            tintColor={tint}
            style={[styles.dissolve, { top: height * (1 - DISSOLVE), height: height * DISSOLVE }]}
          />
          <Image
            source={{ uri: FULL_FADE_GRADIENT_URI }}
            contentFit="fill"
            tintColor={tint}
            style={[
              styles.pageTint,
              { top: height, height: Math.max(MIN_TINT_HEIGHT, pageHeight - height) },
            ]}
          />
        </>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  picture: {
    width: '100%',
  },
  dissolve: {
    position: 'absolute',
    left: 0,
    right: 0,
  },
  pageTint: {
    position: 'absolute',
    left: 0,
    right: 0,
    // Full colour where the picture left off, thinning out down the page.
    transform: [{ scaleY: -1 }],
  },
});
