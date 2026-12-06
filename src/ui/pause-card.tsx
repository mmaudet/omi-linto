import { Body, Button, Card, Heading } from '@/ui/components';
import { useEngine, useEngineState } from '@/ui/engine';
import { useStrings } from '@/ui/strings';

/**
 * The Pause: whether the user has Paused, which the screen reader announces, and the button to Pause or resume.
 * `deviceButton` also says what the Device's button does.
 */
export function PauseCard({ deviceButton = false }: { deviceButton?: boolean }) {
  const paused = useEngineState((state) => state.paused);
  const { commands } = useEngine();
  const strings = useStrings().pause;
  return (
    <Card>
      {paused && <Heading>{strings.paused}</Heading>}
      {paused && <Body announceChanges>{strings.explanation}</Body>}
      <Button
        label={paused ? strings.resume : strings.pause}
        onPress={() => void (paused ? commands.resume() : commands.pause())}
      />
      {deviceButton && <Body muted>{strings.deviceButton}</Body>}
    </Card>
  );
}
