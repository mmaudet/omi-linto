/**
 * How Android's association dialog ended: the user allowed it, the user refused it, the dialog did not find the
 * Device in time, which happens while the Device is connected, since it then stops advertising, or the user closed
 * it.
 */
export type AssociationOutcome = 'associated' | 'refused' | 'notFound' | 'cancelled';

/**
 * The device association port: Android's association of the user's Device with the app, which lets Android report the
 * Device's presence to the app and start it again when the Device comes back in range.
 */
export interface DeviceAssociation {
  /** Whether Android can associate a Device with the app and report its presence to it: from Android 16. */
  available(): boolean;
  /** Whether the Device with this id is associated with the app. */
  isAssociated(deviceId: string): Promise<boolean>;
  /**
   * Shows Android's dialog, which looks for the Device with this id among those that advertise and asks the user to
   * associate it with the app; resolves once the dialog has ended.
   */
  associate(deviceId: string): Promise<AssociationOutcome>;
}
