import type { LinkConnection, Unsubscribe } from './device-link';
import type { EnginePorts } from './engine';
import { reasonOf } from './errors';
import {
  BUTTON_SERVICE,
  BUTTON_STATE,
  HAPTIC,
  HAPTIC_SERVICE,
  VIBRATION_100_MS,
  VIBRATION_300_MS,
  decodeButtonTap,
} from './omi';
import type { Pause } from './pause';
import { createQueue } from './queue';

/**
 * Follows the button of the Device connected over `connection`: a single tap closes the Conversation in progress, and
 * a double tap Pauses or resumes, which the Device confirms by vibrating, 300 ms on Pause and 100 ms on resume. It
 * does not confirm a Pause for which the phone could not turn its microphone down. Taps are handled in turn. The
 * returned function stops.
 */
export function followDeviceButton(
  { logger }: EnginePorts,
  connection: LinkConnection,
  pause: Pick<Pause, 'paused' | 'micNotTurnedDown' | 'pause' | 'resume'>,
  closeConversation: () => Promise<void>,
): Unsubscribe {
  const enqueue = createQueue();

  async function vibrate(vibration: number) {
    try {
      await connection.write(HAPTIC_SERVICE, HAPTIC, Uint8Array.of(vibration));
    } catch (error) {
      logger.write({ level: 'warn', event: 'button.vibrationFailed', details: { reason: reasonOf(error) } });
    }
  }

  async function doubleTap() {
    if (pause.paused) {
      await pause.resume();
      await vibrate(VIBRATION_100_MS);
    } else {
      await pause.pause();
      if (!pause.micNotTurnedDown) await vibrate(VIBRATION_300_MS);
    }
  }

  return connection.subscribe(BUTTON_SERVICE, BUTTON_STATE, (value) => {
    const tap = decodeButtonTap(value);
    if (!tap) return;
    enqueue(tap === 'single' ? closeConversation : doubleTap).catch((error: unknown) => {
      logger.write({ level: 'error', event: 'button.failed', details: { reason: reasonOf(error) } });
    });
  });
}
