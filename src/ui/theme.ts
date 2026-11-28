import { DarkTheme, DefaultTheme, type Theme } from 'expo-router';
import { useColorScheme } from 'react-native';

export interface Palette {
  readonly background: string;
  readonly surface: string;
  readonly border: string;
  readonly text: string;
  readonly mutedText: string;
  readonly primary: string;
  readonly onPrimary: string;
  readonly danger: string;
}

// Text colours keep a contrast of at least 4.5:1 on both backgrounds (WCAG AA).
const light: Palette = {
  background: '#ffffff',
  surface: '#f3f4f6',
  border: '#d1d5db',
  text: '#111827',
  mutedText: '#4b5563',
  primary: '#1d4ed8',
  onPrimary: '#ffffff',
  danger: '#b91c1c',
};

const dark: Palette = {
  background: '#111418',
  surface: '#1c2128',
  border: '#374151',
  text: '#f3f4f6',
  mutedText: '#9ca3af',
  primary: '#93c5fd',
  onPrimary: '#0b1220',
  danger: '#fca5a5',
};

/** The palette for the phone's light or dark theme. */
export function usePalette(): Palette {
  return useColorScheme() === 'dark' ? dark : light;
}

/** The same palette for the navigation's headers and tab bar. */
export function useNavigationTheme(): Theme {
  const isDark = useColorScheme() === 'dark';
  const base = isDark ? DarkTheme : DefaultTheme;
  const palette = isDark ? dark : light;
  return {
    ...base,
    colors: {
      ...base.colors,
      primary: palette.primary,
      background: palette.background,
      card: palette.surface,
      text: palette.text,
      border: palette.border,
    },
  };
}
