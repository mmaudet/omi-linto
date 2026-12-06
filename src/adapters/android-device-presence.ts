import type { DevicePresence } from '@/engine';

import { observeDevicePresence, onDevicePresence } from '../../modules/background';

/** Android's reports of the presence of the Device associated with the app, through the background module. */
export const androidDevicePresence: DevicePresence = { observe: observeDevicePresence, onReport: onDevicePresence };
