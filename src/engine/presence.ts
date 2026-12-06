import type { EnginePorts } from './engine';
import { reasonOf } from './errors';

type PresencePorts = Pick<EnginePorts, 'devicePresence' | 'logger'>;

/**
 * Follows what Android reports of the presence of the Device associated with the app: writes each change to the log,
 * those Android made while the app was not running first, with why the app could not start Capture for it, if so; then
 * asks Android to go on reporting it.
 */
export async function followDevicePresence(ports: PresencePorts): Promise<void> {
  ports.devicePresence.onReport(({ at, change, captureNotStarted }) => {
    const reportedAt = new Date(at).toISOString();
    ports.logger.write(
      captureNotStarted === undefined
        ? { level: 'info', event: 'device.presence', details: { reportedAt, change } }
        : { level: 'warn', event: 'device.presence', details: { reportedAt, change, captureNotStarted } },
    );
  });
  await observeDevicePresence(ports);
}

/** Asks Android to report the presence of the Devices associated with the app; Capture goes on without it. */
export async function observeDevicePresence({ devicePresence, logger }: PresencePorts): Promise<void> {
  await devicePresence.observe().catch((error: unknown) => {
    logger.write({ level: 'warn', event: 'device.presenceFailed', details: { reason: reasonOf(error) } });
  });
}
