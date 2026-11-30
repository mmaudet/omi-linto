import { useRef, useState, type ReactNode } from 'react';
import {
  KeyboardAvoidingView,
  Switch as NativeSwitch,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ViewInstance,
} from 'react-native';

import { usePalette } from './theme';

/**
 * A screen: one scrolling column, kept to a readable width on foldables and tablets. It ends above the keyboard, which
 * Android draws over the app (edge to edge), so that the field being typed in can scroll into view.
 */
export function Screen({ children }: { children: ReactNode }) {
  const palette = usePalette();
  const area = useRef<ViewInstance>(null);
  // KeyboardAvoidingView places the keyboard by its top in the window, but itself in its parent, which starts below the
  // status bar and the header: it needs where that parent starts in the window.
  const [top, setTop] = useState(0);
  return (
    <View ref={area} style={styles.fill} onLayout={() => area.current?.measureInWindow((_x, y) => setTop(y))}>
      <KeyboardAvoidingView
        behavior="padding"
        keyboardVerticalOffset={top}
        style={[styles.fill, { backgroundColor: palette.background }]}
      >
        <ScrollView style={{ backgroundColor: palette.background }} contentContainerStyle={styles.screen}>
          <View style={styles.column}>{children}</View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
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

/**
 * Body text. `announceChanges` makes the screen reader announce each change, as for a connection status;
 * `accessibilityLabel` replaces the text for the screen reader, as for abbreviations.
 */
export function Body({
  children,
  muted,
  announceChanges,
  accessibilityLabel,
}: {
  children: ReactNode;
  muted?: boolean;
  announceChanges?: boolean;
  accessibilityLabel?: string;
}) {
  const palette = usePalette();
  return (
    <Text
      accessibilityLabel={accessibilityLabel}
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

interface RadioGroupProps<T> {
  readonly label: string;
  readonly options: readonly { readonly value: T; readonly label: string }[];
  readonly value: T;
  readonly onChange: (value: T) => void;
}

/** A choice of one option among a few, read by the screen reader as a group of radio buttons. */
export function RadioGroup<T extends string | number>({ label, options, value, onChange }: RadioGroupProps<T>) {
  const palette = usePalette();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.radioGroup}>
      <Text style={[styles.body, styles.radioGroupLabel, { color: palette.text }]}>{label}</Text>
      {options.map((option) => {
        const checked = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityLabel={option.label}
            accessibilityState={{ checked }}
            onPress={() => onChange(option.value)}
            style={({ pressed }) => [styles.radio, { opacity: pressed ? 0.8 : 1 }]}
          >
            <View style={[styles.radioOuter, { borderColor: checked ? palette.primary : palette.mutedText }]}>
              {checked && <View style={[styles.radioInner, { backgroundColor: palette.primary }]} />}
            </View>
            <Text style={[styles.body, { color: palette.text }]}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

interface SwitchProps {
  readonly label: string;
  readonly value: boolean;
  readonly onChange: (value: boolean) => void;
}

/** A setting the user turns on or off, read by the screen reader as a switch named by its label. */
export function Switch({ label, value, onChange }: SwitchProps) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value }}
      onPress={() => onChange(!value)}
      style={({ pressed }) => [styles.switch, { opacity: pressed ? 0.8 : 1 }]}
    >
      <Text style={[styles.body, styles.switchLabel, { color: palette.text }]}>{label}</Text>
      <NativeSwitch
        value={value}
        onValueChange={onChange}
        trackColor={{ false: palette.border, true: palette.primary }}
        importantForAccessibility="no-hide-descendants"
      />
    </Pressable>
  );
}

interface SecretFieldProps {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}

/**
 * A line of text the user types under its label, such as a token: hidden as it is typed, and kept out of the
 * keyboard's suggestions and autofill. The screen reader says the label as the field's name.
 */
export function SecretField({ label, value, onChange }: SecretFieldProps) {
  const palette = usePalette();
  return (
    <View style={styles.textField}>
      <Text style={[styles.body, styles.radioGroupLabel, { color: palette.text }]}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChange}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        importantForAutofill="no"
        style={[
          styles.body,
          styles.textInput,
          { color: palette.text, borderColor: palette.border, backgroundColor: palette.surface },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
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
  radioGroup: {
    gap: 4,
  },
  radioGroupLabel: {
    fontWeight: '600',
  },
  radio: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  radioOuter: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioInner: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  switch: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  switchLabel: {
    flex: 1,
    fontWeight: '600',
  },
  textField: {
    gap: 4,
  },
  textInput: {
    minHeight: 48,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 12,
  },
});
