import Constants from 'expo-constants';
import { useState } from 'react';
import { Linking } from 'react-native';

import { SILENCE_DURATIONS, type CallAccess, type EngineCommands } from '@/engine';
import { Body, Button, Card, Heading, RadioGroup, Screen, Switch } from '@/ui/components';
import { useEngine, useEngineState } from '@/ui/engine';
import { useStrings, type Strings } from '@/ui/strings';

export default function SettingsScreen() {
  const { settings, callAccess } = useEngineState();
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
      <CallDetection on={settings.callDetection} access={callAccess} commands={commands} strings={strings.settings} />
      <Body muted>{strings.settings.version(version)}</Body>
    </Screen>
  );
}

interface CallDetectionProps {
  readonly on: boolean;
  readonly access: CallAccess;
  readonly commands: EngineCommands;
  readonly strings: Strings['settings'];
}

/**
 * Call detection, with what it does. Turning it on first explains why the app needs the Phone permission, unless it
 * has it: Android asks for the permission once the user continues.
 */
function CallDetection({ on, access, commands, strings }: CallDetectionProps) {
  const [explaining, setExplaining] = useState(false);

  function change(value: boolean) {
    // Once the user has blocked the permission, Android no longer asks: the text below says where to allow it.
    if (value && (access === 'unknown' || access === 'notGranted')) {
      setExplaining(true);
    } else {
      void commands.setCallDetection(value);
    }
  }

  function allow() {
    setExplaining(false);
    void commands.setCallDetection(true);
  }

  return (
    <>
      <Switch label={strings.callDetection} value={on} onChange={change} />
      <Body muted>{strings.callDetectionExplanation}</Body>
      {explaining && (
        <Card>
          <Heading>{strings.callAccessTitle}</Heading>
          <Body>{strings.callAccessExplanation}</Body>
          <Button label={strings.callAccessContinue} onPress={allow} />
          <Button label={strings.callAccessCancel} onPress={() => setExplaining(false)} />
        </Card>
      )}
      {access === 'blocked' && !on && (
        <>
          <Body>{strings.callAccessBlocked}</Body>
          <Button label={strings.openSettings} onPress={() => void Linking.openSettings()} />
        </>
      )}
    </>
  );
}
