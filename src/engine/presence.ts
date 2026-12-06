import type { EnginePorts } from './engine';
import { reasonOf } from './errors';

type PresencePorts = Pick<EnginePorts, 'devicePresence' | 'logger'>;

/**
 * Follows what Android reports of the presence of the Device associated with the app: writes each change to the log,
 * those Android made while the app was not running first, then asks Android to go on reporting it.
 */
export async function followDevicePresence(ports: PresencePorts): Promise<void> {
  ports.devicePresence.onReport((report) => {
    ports.logger.write({
      level: 'info',
      event: 'device.presence',
      details: { reportedAt: new Date(report.at).toISOString(), change: report.change },
    });
  });
  await observeDevicePresence(ports);
}

/** Asks Android to report the presence of the Devices associated with the app; Capture goes on without it. */
export async function observeDevicePresence({ devicePresence, logger }: PresencePorts): Promise<void> {
  await devicePresence.observe().catch((error: unknown) => {
    logger.write({ level: 'warn', event: 'device.presenceFailed', details: { reason: reasonOf(error) } });
  });
}
