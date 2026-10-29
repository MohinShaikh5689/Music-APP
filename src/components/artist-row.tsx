import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { artworkUrl, THUMB_ART_PX } from '@/lib/artwork';
import type { ArtistSummary } from '@/lib/music';

const AVATAR = 52;

export function ArtistRow({ artist, onPress }: { artist: ArtistSummary; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
      {artist.thumbnailUrl ? (
        <Image
          transition={180}
          source={{ uri: artworkUrl(artist.thumbnailUrl, THUMB_ART_PX) }}
          contentFit="cover"
          style={styles.avatar}
        />
      ) : (
        <View style={[styles.avatar, { backgroundColor: theme.backgroundElement }]} />
      )}
      <View style={styles.text}>
        <ThemedText numberOfLines={1} style={styles.title}>
          {artist.name}
        </ThemedText>
        {artist.subtitle ? (
          <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
            {artist.subtitle}
          </ThemedText>
        ) : null}
      </View>
      <SymbolView
        name={{
          ios: 'chevron.right',
          android: 'chevron_right',
          web: 'chevron_right',
        }}
        size={14}
        tintColor={theme.textSecondary}
        fallback={<ThemedText themeColor="textSecondary">›</ThemedText>}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingVertical: Spacing.two,
  },
  pressed: {
    opacity: 0.6,
  },
  avatar: {
    width: AVATAR,
    height: AVATAR,
    borderRadius: AVATAR / 2,
  },
  text: {
    flex: 1,
    gap: 1,
  },
  title: {
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '500',
  },
});
