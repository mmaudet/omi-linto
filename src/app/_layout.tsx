import { ThemeProvider } from 'expo-router';
import { Stack } from 'expo-router/stack';
import { StatusBar } from 'expo-status-bar';

import { appEngine } from '@/adapters/app-engine';
import { EngineProvider } from '@/ui/engine';
import { PauseAnnouncer } from '@/ui/pause-announcer';
import { useStrings } from '@/ui/strings';
import { useNavigationTheme } from '@/ui/theme';

/** The tabs, and the screens opened from them on top, such as a Conversation's. */
export default function RootLayout() {
  const theme = useNavigationTheme();
  const strings = useStrings();
  return (
    <EngineProvider engine={appEngine()}>
      <PauseAnnouncer />
      <ThemeProvider value={theme}>
        <StatusBar style="auto" />
        <Stack>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="conversation/[id]" options={{ title: strings.conversation.title }} />
        </Stack>
      </ThemeProvider>
    </EngineProvider>
  );
}
