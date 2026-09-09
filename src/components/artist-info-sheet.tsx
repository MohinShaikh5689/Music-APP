import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ArtworkHeader } from '@/components/artwork-header';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

interface ArtistInfoSheetProps {
  visible: boolean;
  onClose: () => void;
  name: string;
  heroUri?: string;
  tint: string | null;
  description?: string;
}

/**
 * Everything YouTube Music knows about an artist, which is their picture,
 * their name and a paragraph. It carries no birthplace, birth date or genre -
 * the artist page's header holds a title, a description and a thumbnail, and
 * nothing else - so this shows what there is rather than empty labels.
 */
export function ArtistInfoSheet({
  visible,
  onClose,
  name,
  heroUri,
  tint,
  description,
}: ArtistInfoSheetProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [pageHeight, setPageHeight] = useState(0);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <ThemedView style={styles.container}>
        <ScrollView
          showsVerticalScrollIndicator={false}
          onContentSizeChange={(_width, height) => setPageHeight(height)}
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + Spacing.six }]}>
          <ArtworkHeader uri={heroUri} tint={tint} pageHeight={pageHeight} />

          <View style={styles.body}>
            <ThemedText style={styles.name}>{name}</ThemedText>

            <ThemedText style={styles.heading}>About</ThemedText>
            <ThemedText style={styles.paragraph}>
              {description?.trim() || `No description available for ${name}.`}
            </ThemedText>
          </View>
        </ScrollView>

        {/* Over the picture rather than in a bar above it, which would cut the
            artwork off at the top. */}
        <Pressable
          onPress={onClose}
          hitSlop={12}
          accessibilityLabel="Close"
          style={({ pressed }) => [
            styles.close,
            { top: insets.top + Spacing.two, backgroundColor: theme.background + '80' },
            pressed && styles.pressed,
          ]}>
          <SymbolView
            name={{ ios: 'xmark', android: 'close', web: 'close' }}
            size={18}
            tintColor={theme.text}
            fallback={<ThemedText>✕</ThemedText>}
          />
        </Pressable>
      </ThemedView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: MaxContentWidth,
  },
  body: {
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.two,
    gap: Spacing.three,
  },
  name: {
    fontSize: 40,
    lineHeight: 46,
    fontWeight: '800',
  },
  heading: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '700',
  },
  paragraph: {
    fontSize: 17,
    lineHeight: 25,
  },
  close: {
    position: 'absolute',
    left: Spacing.three,
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.6,
  },
});
