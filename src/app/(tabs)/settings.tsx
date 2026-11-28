import Constants from 'expo-constants';

import { SILENCE_DURATIONS } from '@/engine';
import { Body, RadioGroup, Screen } from '@/ui/components';
import { useEngine, useEngineState } from '@/ui/engine';
import { useStrings } from '@/ui/strings';

export default function SettingsScreen() {
  const { settings } = useEngineState();
  const { commands } = useEngine();
  const strings = useStrings();
  const version = Constants.expoConfig?.version ?? '';
  return (
    <Screen>
      <RadioGroup
        label={strings.settings.silenceDuration}
        options={SILENCE_DURATIONS.map((duration) => ({ value: duration, label: strings.duration.long(duration) }))}
        value={settings.silenceDurationMs}
        onChange={(duration) => void commands.setSilenceDuration(duration)}
      />
      <Body muted>{strings.settings.version(version)}</Body>
    </Screen>
  );
}
