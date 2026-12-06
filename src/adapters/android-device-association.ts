import type { DeviceAssociation } from '@/engine';

import { associateDevice, deviceAssociationAvailable, isDeviceAssociated } from '../../modules/background';

/** Android's association of the Device with the app, through the background module; the Device goes by its address. */
export const androidDeviceAssociation: DeviceAssociation = {
  available: deviceAssociationAvailable,
  isAssociated: isDeviceAssociated,
  associate: associateDevice,
};
