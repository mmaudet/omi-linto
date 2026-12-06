import type { EnginePorts } from './engine';

/**
 * Follows what Android reports of the presence of the Device associated with the app: writes each change to the log,
 * those Android made while the app was not running first, then asks Android to go on reporting it.
 */
export async function followDevicePresence({
  devicePresence,
  logger,
}: Pick<EnginePorts, 'devicePresence' | 'logger'>): Promise<void> {
  devicePresence.onReport((report) => {
    logger.write({
      level: 'info',
      event: 'device.presence',
      details: { reportedAt: new Date(report.at).toISOString(), change: report.change },
    });
  });
  await devicePresence.observe();
}
