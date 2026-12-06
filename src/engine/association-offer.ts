import type { AssociationOutcome } from './device-association';
import type { EnginePorts } from './engine';
import { reasonOf } from './errors';
import { observeDevicePresence } from './presence-log';
import type { AssociationState, DeviceState } from './state';

type AssociationPorts = Pick<EnginePorts, 'deviceAssociation' | 'devicePresence' | 'logger'>;

/**
 * Android's association dialog looks for the Device this long, then gives up, as AOSP's main branch has it. Android
 * 16.0's looks for 3 minutes, then waits for the user to close it, which Android reports as a refusal.
 */
export const ASSOCIATION_SEARCH_MS = 20_000;

/**
 * Whether the user can have Android associate the paired Device with the app now: Android offers it, and the pairing's
 * connection is not under way, during which the phone could not let the Device go.
 */
export function canAssociate(state: DeviceState): boolean {
  return state.paired !== null && state.association === 'offered' && state.connection !== 'connecting';
}

/**
 * Where the association with the app of the paired Device with this id stands, as Android and the user decided. Not
 * offered when Android cannot tell: the app goes on without it.
 */
export async function associationOf(
  { deviceAssociation, logger }: AssociationPorts,
  id: string,
  declined: boolean,
): Promise<AssociationState> {
  try {
    if (!deviceAssociation.available()) return 'notOffered';
    if (await deviceAssociation.isAssociated(id)) return 'associated';
  } catch (error) {
    logger.write({ level: 'warn', event: 'device.associationReadFailed', details: { reason: reasonOf(error) } });
    return 'notOffered';
  }
  return declined ? 'declined' : 'offered';
}

/**
 * Shows Android's dialog to associate the Device with this id with the app, logs how it ended and, once the Device is
 * associated, has Android report its presence. Returns where the association stands then: offered still, unless the
 * user allowed it.
 */
export async function askAssociation(ports: AssociationPorts, id: string): Promise<'associated' | 'offered'> {
  let outcome: AssociationOutcome;
  try {
    outcome = await ports.deviceAssociation.associate(id);
  } catch (error) {
    ports.logger.write({ level: 'warn', event: 'device.associationFailed', details: { reason: reasonOf(error) } });
    return 'offered';
  }
  ports.logger.write({ level: 'info', event: 'device.association', details: { outcome } });
  if (outcome !== 'associated') return 'offered';
  await observeDevicePresence(ports);
  return 'associated';
}
