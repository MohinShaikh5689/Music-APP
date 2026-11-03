import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { Children, Fragment, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { MATERIAL, ripple } from '@/lib/ripple';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

const ICON = 30;

/**
 * A group of rows on one rounded card, with a heading above and a note below,
 * the way iOS Settings lays out its lists - so a page of settings reads as
 * settings, at a glance, rather than as a column of loose cards.
 */
export function SettingsSection({
  title,
  footer,
  children,
}: {
  title?: string;
  footer?: string;
  children: ReactNode;
}) {
  const theme = useTheme();
  const rows = Children.toArray(children).filter(Boolean);
  return (
    <View style={styles.section}>
      {title ? (
        <ThemedText type="smallBold" themeColor="textSecondary" style={styles.sectionTitle}>
          {title.toUpperCase()}
        </ThemedText>
      ) : null}
      <View style={[styles.card, { backgroundColor: theme.backgroundElement }]}>
        {rows.map((row, i) => (
          <Fragment key={i}>
            {i > 0 ? (
              <View style={[styles.separator, { backgroundColor: theme.backgroundSelected }]} />
            ) : null}
            {row}
          </Fragment>
        ))}
      </View>
      {footer ? (
        <ThemedText type="small" themeColor="textSecondary" style={styles.footer}>
          {footer}
        </ThemedText>
      ) : null}
    </View>
  );
}

/**
 * One row: a glyph on a coloured tile, a label, the current value, and a
 * chevron when it goes somewhere. Red throughout when it destroys something.
 */
export function SettingsRow({
  icon,
  colour,
  label,
  value,
  onPress,
  chevron = !!onPress,
  destructive = false,
  disabled = false,
  busy = false,
}: {
  icon: SymbolViewProps['name'];
  colour: string;
  label: string;
  value?: string;
  onPress?: () => void;
  chevron?: boolean;
  destructive?: boolean;
  disabled?: boolean;
  busy?: boolean;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress || disabled}
      android_ripple={ripple(theme.text + '1F')}
      style={({ pressed }) => [
        styles.row,
        disabled && styles.disabled,
        pressed && !MATERIAL && { backgroundColor: theme.backgroundSelected },
      ]}>
      <View style={[styles.icon, { backgroundColor: colour }]}>
        <SymbolView name={icon} size={16} tintColor="#FFFFFF" weight="semibold" />
      </View>
      <ThemedText
        numberOfLines={2}
        style={[styles.label, destructive && { color: theme.danger }]}>
        {label}
      </ThemedText>
      {busy ? (
        <ActivityIndicator size="small" color={theme.textSecondary} />
      ) : value ? (
        <ThemedText themeColor="textSecondary" numberOfLines={1} style={styles.value}>
          {value}
        </ThemedText>
      ) : null}
      {chevron ? (
        <SymbolView
          name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
          size={13}
          weight="semibold"
          tintColor={theme.textSecondary}
        />
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: Spacing.two - 2,
  },
  sectionTitle: {
    fontSize: 12,
    letterSpacing: 0.6,
    paddingHorizontal: Spacing.three,
  },
  card: {
    borderRadius: 14,
    overflow: 'hidden',
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    // Inset to start under the label, past the icon, as iOS draws it.
    marginLeft: Spacing.three + ICON + Spacing.three,
  },
  footer: {
    paddingHorizontal: Spacing.three,
    lineHeight: 18,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingHorizontal: Spacing.three,
    minHeight: 52,
    paddingVertical: Spacing.two,
  },
  icon: {
    width: ICON,
    height: ICON,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    flex: 1,
    fontSize: 16,
    lineHeight: 21,
  },
  value: {
    maxWidth: '45%',
    fontSize: 15,
  },
  disabled: {
    opacity: 0.4,
  },
});
