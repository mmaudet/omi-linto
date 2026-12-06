import { Linking } from 'react-native';

import {
  canFindDevice,
  type DeviceState,
  type EngineCommands,
  type LostAudio,
  type NotificationAccess,
  type RetrievalState,
} from '@/engine';
import { Body, Button, Card, Heading, Problem, Screen } from '@/ui/components';
import { useEngine, useEngineState } from '@/ui/engine';
import { PauseCard } from '@/ui/pause-card';
import { roundedLoss, useDateTimeFormatter, useStrings, type Strings } from '@/ui/strings';

type DeviceStrings = Strings['device'];

export default function DeviceScreen() {
  const device = useEngineState((state) => state.device);
  const retrieval = useEngineState((state) => state.retrieval);
  const lostAudio = useEngineState((state) => state.lostAudio);
  const notificationAccess = useEngineState((state) => state.notificationAccess);
  const { commands } = useEngine();
  const strings = useStrings().device;
  return (
    <Screen>
      <Content
        device={device}
        retrieval={retrieval}
        lostAudio={lostAudio}
        notificationAccess={notificationAccess}
        commands={commands}
        strings={strings}
      />
    </Screen>
  );
}

interface Props {
  readonly device: DeviceState;
  readonly commands: EngineCommands;
  readonly strings: DeviceStrings;
}

interface ContentProps extends Props {
  readonly retrieval: RetrievalState;
  readonly lostAudio: LostAudio | null;
  readonly notificationAccess: NotificationAccess;
}

function Content({ device, retrieval, lostAudio, notificationAccess, commands, strings }: ContentProps) {
  switch (device.bluetoothAccess) {
    case 'unknown':
      return <Body muted>{strings.checking}</Body>;
    case 'notGranted':
      return (
        <Card>
          <Heading>{strings.accessTitle}</Heading>
          <Body>{strings.accessExplanation}</Body>
          <Button label={strings.accessContinue} onPress={() => void commands.requestBluetoothAccess()} />
        </Card>
      );
    case 'blocked':
      return (
        <Card>
          <Heading>{strings.accessTitle}</Heading>
          <Body>{strings.accessBlocked}</Body>
          <Button label={strings.openSettings} onPress={() => void Linking.openSettings()} />
        </Card>
      );
    case 'granted':
      return (
        <>
          {device.paired && (
            <>
              <PairedDevice device={device} retrieval={retrieval} strings={strings} />
              <PauseCard deviceButton />
              {lostAudio && <LostAudioCard lostAudio={lostAudio} strings={strings} />}
              <NotificationAccessCard access={notificationAccess} commands={commands} strings={strings} />
              <AssociationCard device={device} commands={commands} strings={strings} />
            </>
          )}
          {device.bluetooth === 'off' && <Body>{strings.bluetoothOff}</Body>}
          {device.bluetooth === 'unsupported' && <Body>{strings.bluetoothUnsupported}</Body>}
          {device.problem && <Problem>{strings.problem[device.problem]}</Problem>}
          {canFindDevice(device) && <FindDevice device={device} commands={commands} strings={strings} />}
        </>
      );
  }
}

function PairedDevice({ device, retrieval, strings }: Omit<Props, 'commands'> & { retrieval: RetrievalState }) {
  return (
    <Card>
      <Heading>{device.paired?.name ?? strings.unnamed}</Heading>
      <Body announceChanges>{strings.connection[device.connection]}</Body>
      {device.connection === 'connected' && (
        <Body announceChanges>
          {device.batteryLevel === null ? strings.batteryUnknown : strings.battery(device.batteryLevel)}
        </Body>
      )}
      {retrieval && <RetrievalProgress retrieval={retrieval} strings={strings} />}
    </Card>
  );
}

/**
 * The Retrieval of the Device connected. The screen reader announces when the Device is not ready and what to do,
 * when the Retrieval starts and when it has caught up, but not each percentage, which changes too often to be spoken.
 */
function RetrievalProgress({
  retrieval,
  strings,
}: {
  retrieval: NonNullable<RetrievalState>;
  strings: DeviceStrings;
}) {
  switch (retrieval.status) {
    case 'notReady':
      return (
        <>
          <Body announceChanges>{strings.notReady}</Body>
          <Body announceChanges>{strings.notReadyHint}</Body>
        </>
      );
    case 'retrieving':
      return (
        <>
          <Body announceChanges>{strings.retrieving}</Body>
          <Body muted>{strings.retrieved(retrieval.percent)}</Body>
        </>
      );
    case 'caughtUp':
      return <Body announceChanges>{strings.caughtUp}</Body>;
  }
}

/** The last loss of audio the phone learnt of: how much the Device overwrote, unsent, because its storage was full. */
function LostAudioCard({ lostAudio, strings }: { lostAudio: LostAudio; strings: DeviceStrings }) {
  const formatDateTime = useDateTimeFormatter();
  const { duration } = useStrings();
  return (
    <Card>
      <Heading>{strings.lostAudio(duration.long(roundedLoss(lostAudio.durationMs)))}</Heading>
      <Body muted>{strings.lostAudioExplanation(formatDateTime(lostAudio.learntAt))}</Body>
    </Card>
  );
}

/** Asks for notifications once the user has a Device: the persistent notification shows whether it captures. */
function NotificationAccessCard({
  access,
  commands,
  strings,
}: Omit<Props, 'device'> & { access: NotificationAccess }) {
  if (access === 'unknown' || access === 'granted') return null;
  return (
    <Card>
      <Heading>{strings.notificationsTitle}</Heading>
      {access === 'blocked' ? (
        <>
          <Body>{strings.notificationsBlocked}</Body>
          <Button label={strings.openSettings} onPress={() => void Linking.openSettings()} />
        </>
      ) : (
        <>
          <Body>{strings.notificationsExplanation}</Body>
          <Button label={strings.accessContinue} onPress={() => void commands.requestNotificationAccess()} />
        </>
      )}
    </Card>
  );
}

/**
 * Offers to associate the paired Device with the app, so that Android starts the app again when the Device comes back
 * in range: until the user associates it or chooses Not now, from Android 16.
 */
function AssociationCard({ device, commands, strings }: Props) {
  if (device.association !== 'offered' && device.association !== 'associating') return null;
  const associating = device.association === 'associating';
  return (
    <Card>
      <Heading>{strings.associationTitle}</Heading>
      <Body>{strings.associationExplanation}</Body>
      <Button
        label={associating ? strings.associationSearching : strings.associationContinue}
        busy={associating}
        // During the pairing's connection, the app cannot let the Device go.
        disabled={associating || device.connection === 'connecting'}
        onPress={() => void commands.associateDevice()}
      />
      <Button
        label={strings.associationNotNow}
        disabled={associating}
        onPress={() => void commands.declineAssociation()}
      />
    </Card>
  );
}

function FindDevice({ device, commands, strings }: Props) {
  return (
    <>
      <Button
        label={device.scanning ? strings.searching : strings.find}
        busy={device.scanning}
        disabled={device.scanning}
        onPress={() => void commands.startScan()}
      />
      {device.nearby.length > 0 && <Heading>{strings.found}</Heading>}
      {device.nearby.map((nearby) => (
        <Card key={nearby.id}>
          <Body>{nearby.name ?? strings.unnamed}</Body>
          <Button
            label={strings.pair}
            accessibilityLabel={strings.pairLabel(nearby.name ?? strings.unnamed)}
            onPress={() => void commands.pair(nearby.id)}
          />
        </Card>
      ))}
    </>
  );
}
