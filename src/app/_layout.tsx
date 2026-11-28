import { Slot, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { appEngine } from '@/adapters/app-engine';
import { EngineProvider } from '@/ui/engine';
import { useNavigationTheme } from '@/ui/theme';

export default function RootLayout() {
  const theme = useNavigationTheme();
  return (
    <EngineProvider engine={appEngine()}>
      <ThemeProvider value={theme}>
        <StatusBar style="auto" />
        <Slot />
      </ThemeProvider>
    </EngineProvider>
  );
}
