import Constants from 'expo-constants';
import { useState } from 'react';
import { Linking } from 'react-native';

import {
  SILENCE_DURATIONS,
  type CallAccess,
  type EngineCommands,
  type TokenCheck,
  type TranscriptionState,
} from '@/engine';
import { Body, Button, Card, Heading, Problem, RadioGroup, Screen, SecretField, Switch } from '@/ui/components';
import { useEngine, useEngineState } from '@/ui/engine';
import { useStrings, type Strings } from '@/ui/strings';

export default function SettingsScreen() {
  const settings = useEngineState((state) => state.settings);
  const callAccess = useEngineState((state) => state.callAccess);
  const transcription = useEngineState((state) => state.transcription);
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
      <LinToToken transcription={transcription} commands={commands} strings={strings.settings} />
      <Body muted>{strings.settings.version(version)}</Body>
    </Screen>
  );
}

interface LinToTokenProps {
  readonly transcription: TranscriptionState;
  readonly commands: EngineCommands;
  readonly strings: Strings['settings'];
}

/**
 * The user's LinTO token: where transcription stands with it, and a field to enter one, which LinTO checks before the
 * app keeps it. The field never shows the token kept.
 */
function LinToToken({ transcription, commands, strings }: LinToTokenProps) {
  const [entered, setEntered] = useState('');
  const [checking, setChecking] = useState(false);
  const [check, setCheck] = useState<TokenCheck | 'notKept' | null>(null);

  async function save() {
    setChecking(true);
    setCheck(null);
    try {
      const result = await commands.setLinToToken(entered);
      setCheck(result);
      if (result === 'accepted') setEntered('');
    } catch {
      setCheck('notKept');
    } finally {
      setChecking(false);
    }
  }

  function remove() {
    setCheck(null);
    void commands.removeLinToToken();
  }

  const status = statusOf(transcription, strings);
  return (
    <>
      <Heading>{strings.linTo}</Heading>
      {status.problem ? <Problem>{status.text}</Problem> : <Body muted>{status.text}</Body>}
      <SecretField label={strings.linToToken} value={entered} onChange={setEntered} />
      <Button
        label={strings.linToSave}
        onPress={() => void save()}
        disabled={checking || entered.trim() === ''}
        busy={checking}
      />
      {check === 'accepted' && <Body announceChanges>{strings.tokenCheck.accepted}</Body>}
      {check !== null && check !== 'accepted' && <Problem>{strings.tokenCheck[check]}</Problem>}
      {transcription.token !== 'none' && <Button label={strings.linToRemove} onPress={remove} />}
    </>
  );
}

/** What Settings says about transcription with the token, and whether the user must act on it. */
function statusOf(transcription: TranscriptionState, strings: Strings['settings']): { text: string; problem: boolean } {
  if (transcription.quotaReached) return { text: strings.linToQuota, problem: true };
  switch (transcription.token) {
    case 'none':
      return { text: strings.linToNone, problem: false };
    case 'kept':
      return { text: strings.linToKept, problem: false };
    case 'refused':
      return { text: strings.linToRefused, problem: true };
  }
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
