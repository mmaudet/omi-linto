import Constants from 'expo-constants';

import { Body, Screen } from '@/ui/components';
import { useStrings } from '@/ui/strings';

export default function SettingsScreen() {
  const { settings } = useStrings();
  const version = Constants.expoConfig?.version ?? '';
  return (
    <Screen>
      <Body muted>{settings.version(version)}</Body>
    </Screen>
  );
}
