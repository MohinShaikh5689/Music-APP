import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { GlassSurface } from '@/components/glass-surface';
import { MaxContentWidth, MaxFontScale, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { friendlyError } from '@/lib/friendly-error';
import { artworkUrl, THUMB_ART_PX } from '@/lib/artwork';
import { useAuth } from '@/lib/auth';
import { addFavouriteArtist, removeFavouriteArtist } from '@/lib/favourites';
import { searchArtists, type ArtistSummary } from '@/lib/music';

interface ArtistPickerSheetProps {
  visible: boolean;
  onClose: () => void;
  /** The artists already picked, so they show as picked here. */
  chosen: ArtistSummary[];
  /** Called after every change, so the page behind can catch up. */
  onChange: (artists: ArtistSummary[]) => void;
}

/**
 * Pick the artists the home page is built from. Search, tap to add, tap again
 * to drop - the picked ones stay at the top so the list never loses them.
 */
export function ArtistPickerSheet({ visible, onClose, chosen, onChange }: ArtistPickerSheetProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const userId = session?.user.id;
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ArtistSummary[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runSearch = useCallback(async () => {
    const trimmed = query.trim();
    if (!trimmed) return;
    setSearching(true);
    setError(null);
    try {
      setResults(await searchArtists(trimmed));
    } catch (err) {
      setError(friendlyError(err, 'Search failed'));
    } finally {
      setSearching(false);
    }
  }, [query]);

  const toggle = useCallback(
    async (artist: ArtistSummary) => {
      if (!userId) return;
      const picked = chosen.some((item) => item.id === artist.id);
      // Changed here first so the tap lands immediately; a failure reverts it
      // and says why.
      onChange(picked ? chosen.filter((item) => item.id !== artist.id) : [...chosen, artist]);
      try {
        if (picked) await removeFavouriteArtist(artist.id);
        else await addFavouriteArtist(artist, userId);
      } catch (err) {
        onChange(chosen);
        setError(friendlyError(err, 'Could not save that'));
      }
    },
    [chosen, onChange, userId]
  );

  // Picked artists first, then anything found that is not already picked.
  const rows = [
    ...chosen,
    ...results.filter((artist) => !chosen.some((item) => item.id === artist.id)),
  ];

  return (
    <Modal
      visible={visible}
      animationType="slide"
      // Transparent so the glass below has the page behind it to work from.
      // Opaque, it would be sampling the system's own empty backdrop and come
      // out as flat grey.
      transparent
      onRequestClose={onClose}
      // Cleared as it opens rather than in an effect, which would be setting
      // state as the effect runs.
      onShow={() => {
        setQuery('');
        setResults([]);
        setError(null);
      }}>
      <GlassSurface style={styles.container}>
        <View style={[styles.body, { paddingTop: insets.top + Spacing.two }]}>
          <View style={styles.header}>
            <ThemedText style={styles.title}>Artists you like</ThemedText>
            <Pressable onPress={onClose} hitSlop={10}>
              <ThemedText type="smallBold" style={{ color: theme.accent }}>
                Done
              </ThemedText>
            </Pressable>
          </View>
          <ThemedText type="small" themeColor="textSecondary">
            Your home page is built from these.
          </ThemedText>

          {/* The frame is the glass and the input inside it is left clear: the
              effect is a view, and text has to sit on top of it rather than
              inside it. */}
          <GlassSurface style={styles.searchBar}>
            <SymbolView
              name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
              size={17}
              tintColor={theme.textSecondary}
              fallback={<ThemedText themeColor="textSecondary">⌕</ThemedText>}
            />
            <TextInput
              maxFontSizeMultiplier={MaxFontScale}
              value={query}
              onChangeText={setQuery}
              onSubmitEditing={runSearch}
              placeholder="Search artists"
              placeholderTextColor={theme.textSecondary}
              returnKeyType="search"
              autoCorrect={false}
              style={[styles.input, { color: theme.text }]}
            />
            {searching ? <ActivityIndicator size="small" color={theme.textSecondary} /> : null}
          </GlassSurface>

          {error ? (
            <ThemedText type="small" style={{ color: theme.danger }}>
              {error}
            </ThemedText>
          ) : null}
        </View>

        <FlatList
          data={rows}
          keyExtractor={(item) => item.id}
          style={styles.list}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: insets.bottom + Spacing.four },
          ]}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={
            <ThemedText themeColor="textSecondary" style={styles.empty}>
              Search for an artist to add them.
            </ThemedText>
          }
          renderItem={({ item }) => {
            const picked = chosen.some((artist) => artist.id === item.id);
            return (
              <Pressable
                onPress={() => toggle(item)}
                style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
                <Image
                  source={{ uri: artworkUrl(item.thumbnailUrl, THUMB_ART_PX) }}
                  contentFit="cover"
                  style={[styles.avatar, { backgroundColor: theme.backgroundElement }]}
                />
                <ThemedText style={styles.rowTitle} numberOfLines={1}>
                  {item.name}
                </ThemedText>
                <SymbolView
                  name={{
                    ios: picked ? 'checkmark.circle.fill' : 'plus.circle',
                    android: picked ? 'check_circle' : 'add_circle',
                    web: picked ? 'check_circle' : 'add_circle',
                  }}
                  size={24}
                  tintColor={picked ? theme.accent : theme.textSecondary}
                  fallback={
                    <ThemedText style={{ color: picked ? theme.accent : theme.textSecondary }}>
                      {picked ? '✓' : '+'}
                    </ThemedText>
                  }
                />
              </Pressable>
            );
          }}
        />
      </GlassSurface>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  body: {
    paddingHorizontal: Spacing.three,
    gap: Spacing.two,
    alignSelf: 'center',
    width: '100%',
    maxWidth: MaxContentWidth,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '700',
  },
  searchBar: {
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderRadius: Spacing.two + 2,
    paddingHorizontal: Spacing.two + 2,
    height: 40,
    marginTop: Spacing.two,
  },
  input: {
    flex: 1,
    fontSize: 17,
    height: '100%',
  },
  list: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: Spacing.three,
    alignSelf: 'center',
    width: '100%',
    maxWidth: MaxContentWidth,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingVertical: Spacing.two,
  },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
  },
  rowTitle: {
    flex: 1,
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '500',
  },
  empty: {
    textAlign: 'center',
    paddingTop: Spacing.six,
  },
  pressed: {
    opacity: 0.6,
  },
});
