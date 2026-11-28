import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { usePalette } from './theme';

/** A screen: one scrolling column, kept to a readable width on foldables and tablets. */
export function Screen({ children }: { children: ReactNode }) {
  const palette = usePalette();
  return (
    <ScrollView style={{ backgroundColor: palette.background }} contentContainerStyle={styles.screen}>
      <View style={styles.column}>{children}</View>
    </ScrollView>
  );
}

export function Heading({ children }: { children: ReactNode }) {
  const palette = usePalette();
  return (
    <Text accessibilityRole="header" style={[styles.heading, { color: palette.text }]}>
      {children}
    </Text>
  );
}

/** Body text. `announceChanges` makes the screen reader announce each change, as for a connection status. */
export function Body({
  children,
  muted,
  announceChanges,
}: {
  children: ReactNode;
  muted?: boolean;
  announceChanges?: boolean;
}) {
  const palette = usePalette();
  return (
    <Text
      accessibilityLiveRegion={announceChanges ? 'polite' : 'none'}
      style={[styles.body, { color: muted ? palette.mutedText : palette.text }]}
    >
      {children}
    </Text>
  );
}

/** Something that went wrong, announced at once by the screen reader. */
export function Problem({ children }: { children: ReactNode }) {
  const palette = usePalette();
  return (
    <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={[styles.body, { color: palette.danger }]}>
      {children}
    </Text>
  );
}

export function Card({ children }: { children: ReactNode }) {
  const palette = usePalette();
  return <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>{children}</View>;
}

interface ButtonProps {
  readonly label: string;
  /** What the screen reader says, when the label alone is ambiguous (such as which Device to pair). */
  readonly accessibilityLabel?: string;
  readonly onPress: () => void;
  readonly disabled?: boolean;
  readonly busy?: boolean;
}

export function Button({ label, accessibilityLabel, onPress, disabled = false, busy = false }: ButtonProps) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: palette.primary, opacity: disabled ? 0.6 : pressed ? 0.8 : 1 },
      ]}
    >
      <Text style={[styles.buttonLabel, { color: palette.onPrimary }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: {
    flexGrow: 1,
    alignItems: 'center',
    padding: 16,
  },
  column: {
    width: '100%',
    maxWidth: 640,
    gap: 16,
  },
  heading: {
    fontSize: 22,
    fontWeight: '600',
  },
  body: {
    fontSize: 16,
    lineHeight: 24,
  },
  card: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
    gap: 8,
  },
  button: {
    minHeight: 48,
    borderRadius: 24,
    paddingHorizontal: 20,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonLabel: {
    fontSize: 16,
    fontWeight: '600',
  },
});
