import type { EnginePorts } from './engine';
import { reasonOf } from './errors';
import type { DeviceState } from './state';
import type { Store } from './store';

/** Below this level, in percent, the Device battery is low. */
const LOW_BATTERY_LEVEL = 20;

/**
 * Tells the user when the Device battery drops below 20 %. Once told, the user is told again only after the level
 * went back above 20 %, however often the Device disconnects and connects meanwhile.
 */
export function watchBatteryLevel({ notifications, logger }: EnginePorts, store: Store<DeviceState>): void {
  let armed = true;
  store.subscribe(() => {
    const level = store.get().batteryLevel;
    if (level === null) return;
    if (level > LOW_BATTERY_LEVEL) armed = true;
    if (level >= LOW_BATTERY_LEVEL || !armed) return;
    armed = false;
    notifications.show({ kind: 'batteryLow', level }).catch((error: unknown) => {
      logger.write({ level: 'warn', event: 'notifications.showFailed', details: { reason: reasonOf(error) } });
    });
  });
}
