import type { Advertisement, LinkConnection, PendingConnection, Unsubscribe } from './device-link';
import type { AssociationOutcome } from './device-association';
import type { EnginePorts } from './engine';
import { reasonOf } from './errors';
import { BATTERY_LEVEL, BATTERY_SERVICE, OMI_SERVICE, decodeBatteryLevel, isDevice } from './omi';
import { observeDevicePresence } from './presence';
import type { AssociationState, DeviceState, NearbyDevice, PairedDevice } from './state';
import type { Store } from './store';

export const initialDeviceState: DeviceState = {
  bluetoothAccess: 'unknown',
  bluetooth: 'unknown',
  scanning: false,
  nearby: [],
  paired: null,
  connection: 'disconnected',
  batteryLevel: null,
  problem: null,
  association: 'notOffered',
};

/** A scan stops by itself after this long, to spare the phone's battery. */
const SCAN_DURATION_MS = 30_000;

/** After the phone failed to look for the paired Device or to connect to it, the app tries again this much later. */
const RETRY_DELAY_MS = 10_000;

/**
 * Android's association dialog looks for the Device this long, then gives up, as AOSP's main branch has it. Android
 * 16.0's looks for 3 minutes, then waits for the user to close it, which Android reports as a refusal.
 */
const ASSOCIATION_SEARCH_MS = 20_000;

/** The paired Device is kept as JSON under this key of the settings table, so that the app finds it again. */
const PAIRED_DEVICE_KEY = 'pairedDevice';

/** The paired Device as the database keeps it, with whether the user declined its association with the app. */
interface KeptDevice {
  readonly paired: PairedDevice;
  readonly associationDeclined: boolean;
}

/** The paired Device as the database keeps it, or null if the value is not one. */
function keptDeviceFrom(json: string): KeptDevice | null {
  const value: unknown = JSON.parse(json);
  if (typeof value !== 'object' || value === null) return null;
  const { id, name, associationDeclined } = value as Record<string, unknown>;
  if (typeof id !== 'string' || (typeof name !== 'string' && name !== null)) return null;
  return { paired: { id, name }, associationDeclined: associationDeclined === true };
}

/** Whether the user can look for a Device now: Bluetooth is allowed and on, and no Device is connected. */
export function canFindDevice(state: DeviceState): boolean {
  return (
    state.bluetoothAccess === 'granted' &&
    state.bluetooth !== 'off' &&
    state.bluetooth !== 'unsupported' &&
    state.connection === 'disconnected'
  );
}

/**
 * Whether the user can have Android associate the paired Device with the app now: Android offers it, and the pairing's
 * connection is not under way, during which the phone could not let the Device go.
 */
export function canAssociate(state: DeviceState): boolean {
  return state.paired !== null && state.association === 'offered' && state.connection !== 'connecting';
}

/**
 * Finds the user's Device, connects to it again whenever it comes back, and keeps the Device state current.
 * `onConnected` runs each time the Device connects; the function it returns runs when the Device disconnects.
 */
export function createDeviceController(
  { deviceLink: link, deviceAssociation: association, devicePresence, timers, logger, database }: EnginePorts,
  store: Store<DeviceState>,
  onConnected: (connection: LinkConnection) => Unsubscribe,
) {
  let scan: { stop: Unsubscribe; cancelTimeout: () => void } | null = null;
  /** The app's own scan for the paired Device, before the phone's Bluetooth waits for it; null while it does not run. */
  let lookout: Unsubscribe | null = null;
  /**
   * The Devices the phone's Bluetooth has heard since it last turned on, by the user's search or by the lookout: it
   * waits only for those (see `DeviceLink.connectWhenInRange`). At start, Bluetooth may have restarted since the app
   * last ran.
   */
  const heardDevices = new Set<string>();
  /** The connection to the paired Device that the phone's Bluetooth waits to make; null while it does not wait. */
  let waiting: PendingConnection | null = null;
  /** The connection to the paired Device; null while it is not connected. */
  let connected: LinkConnection | null = null;
  /** Stops what `onConnected` started; null while the Device is not connected. */
  let disconnected: Unsubscribe | null = null;
  /**
   * Whether the phone holds off connecting to the paired Device while Android's association dialog looks for it: the
   * dialog finds the Device only while the Device advertises, which it stops doing while connected.
   */
  let heldForDialog = false;

  function set(change: Partial<DeviceState>) {
    store.update((state) => ({ ...state, ...change }));
  }

  /** Follows the Device just connected: its audio goes to `onConnected`, its battery level to the state. */
  async function onLinkMade(connection: LinkConnection) {
    connected = connection;
    logger.write({ level: 'info', event: 'device.connected' });
    set({ connection: 'connected', problem: null });
    disconnected = onConnected(connection);
    const showBatteryLevel = (value: Uint8Array) => set({ batteryLevel: decodeBatteryLevel(value) });
    connection.subscribe(BATTERY_SERVICE, BATTERY_LEVEL, showBatteryLevel);
    try {
      showBatteryLevel(await connection.read(BATTERY_SERVICE, BATTERY_LEVEL));
    } catch (error) {
      logger.write({ level: 'warn', event: 'device.batteryReadFailed', details: { reason: reasonOf(error) } });
    }
  }

  function onLinkLost() {
    linkEnded();
    reconnect();
  }

  /** Stops following the Device, which is no longer connected. */
  function linkEnded() {
    connected = null;
    logger.write({ level: 'info', event: 'device.disconnected' });
    set({ connection: 'disconnected', batteryLevel: null });
    disconnected?.();
    disconnected = null;
  }

  /** Ends the connection to the paired Device, or the wait for it, so that the Device advertises again. */
  function letDeviceGo() {
    stopLookout();
    waiting?.cancel();
    waiting = null;
    if (!connected) return;
    connected.close();
    linkEnded();
  }

  /**
   * Has the phone's Bluetooth wait for the paired Device and connect to it, once the user allows Bluetooth and
   * Bluetooth is on, unless the Device is connected or connecting. Until the phone has heard the Device since
   * Bluetooth last turned on, the app first looks out for it.
   */
  function reconnect() {
    const { paired, connection, bluetoothAccess, bluetooth } = store.get();
    if (!paired || connection !== 'disconnected' || waiting || lookout || heldForDialog) return;
    if (bluetoothAccess !== 'granted' || bluetooth !== 'on') return;
    if (heardDevices.has(paired.id)) waitForDevice(paired.id);
    // The app runs one scan at a time: the lookout waits for the end of the user's search.
    else if (!scan) startLookout();
  }

  /** Scans for the paired Device until it advertises, so that the phone knows its address and can wait for it. */
  function startLookout() {
    lookout = link.scanForService(
      OMI_SERVICE,
      (advertisement) => {
        if (advertisement.id !== store.get().paired?.id) return;
        heardDevices.add(advertisement.id);
        stopLookout();
        reconnect();
      },
      (error) => {
        lookout = null;
        retryLater('device.lookoutFailed', error);
      },
    );
  }

  function stopLookout() {
    lookout?.();
    lookout = null;
  }

  /** Has the phone's Bluetooth wait for the Device, and tries again a little later if the connection fails. */
  function waitForDevice(id: string) {
    const pending = link.connectWhenInRange(id, onLinkLost);
    waiting = pending;
    void pending.connection.then(
      async (made) => {
        if (waiting !== pending) return;
        waiting = null;
        await onLinkMade(made);
      },
      (error: unknown) => {
        if (waiting !== pending) return;
        waiting = null;
        retryLater('device.connectionFailed', error);
      },
    );
  }

  /** Records why the app could not get the paired Device back, and tries again a little later. */
  function retryLater(event: string, error: unknown) {
    logger.write({ level: 'warn', event, details: { reason: reasonOf(error) } });
    timers.after(RETRY_DELAY_MS, reconnect);
  }

  function onAdvertisement(advertisement: Advertisement) {
    if (!isDevice(advertisement)) return;
    heardDevices.add(advertisement.id);
    const found: NearbyDevice = {
      id: advertisement.id,
      name: advertisement.name,
      rssi: advertisement.rssi,
    };
    store.update((state) => ({
      ...state,
      nearby: [...state.nearby.filter((device) => device.id !== found.id), found].sort(
        (a, b) => b.rssi - a.rssi,
      ),
    }));
  }

  function stopScan() {
    if (!scan) return;
    scan.stop();
    scan.cancelTimeout();
    scan = null;
    set({ scanning: false });
  }

  function onSearchTimedOut() {
    stopScan();
    if (store.get().nearby.length === 0) set({ problem: 'noDeviceFound' });
    reconnect();
  }

  function onScanFailed(error: Error) {
    if (!scan) return;
    logger.write({ level: 'warn', event: 'device.scanFailed', details: { reason: reasonOf(error) } });
    stopScan();
    set({ problem: 'scanFailed' });
    reconnect();
  }

  async function checkBluetoothAccess() {
    set({ bluetoothAccess: await link.checkAccess() });
    reconnect();
  }

  /**
   * Where the association with the app of the paired Device with this id stands, as Android and the user decided. Not
   * offered when Android cannot tell: the app goes on without it.
   */
  async function associationOf(id: string, declined: boolean): Promise<AssociationState> {
    try {
      if (!association.available()) return 'notOffered';
      if (await association.isAssociated(id)) return 'associated';
    } catch (error) {
      logger.write({ level: 'warn', event: 'device.associationReadFailed', details: { reason: reasonOf(error) } });
      return 'notOffered';
    }
    return declined ? 'declined' : 'offered';
  }

  /** Shows where the association of the kept Device stands once Android tells, unless the user paired a Device since. */
  async function showAssociationOf({ paired, associationDeclined }: KeptDevice) {
    const state = await associationOf(paired.id, associationDeclined);
    const now = store.get();
    if (now.paired?.id === paired.id && now.association === 'notOffered') set({ association: state });
  }

  /** Shows Android's dialog to associate the Device with this id with the app, and logs how it ended. */
  async function askAssociation(id: string) {
    set({ association: 'associating' });
    let outcome: AssociationOutcome;
    try {
      outcome = await association.associate(id);
    } catch (error) {
      logger.write({ level: 'warn', event: 'device.associationFailed', details: { reason: reasonOf(error) } });
      set({ association: 'offered' });
      return;
    }
    logger.write({ level: 'info', event: 'device.association', details: { outcome } });
    if (outcome !== 'associated') {
      set({ association: 'offered' });
      return;
    }
    set({ association: 'associated' });
    await observeDevicePresence({ devicePresence, logger });
  }

  /**
   * Keeps the paired Device for the next start, with whether the user declined its association; if the database fails,
   * they last until the app stops.
   */
  async function remember(paired: PairedDevice, associationDeclined = false) {
    try {
      await database.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [
        PAIRED_DEVICE_KEY,
        JSON.stringify({ ...paired, associationDeclined }),
      ]);
    } catch (error) {
      logger.write({ level: 'error', event: 'device.rememberFailed', details: { reason: reasonOf(error) } });
    }
  }

  return {
    /** Finds the paired Device again, and connects to it once the phone allows. */
    async start() {
      const [saved] = await database.all<{ value: string }>('SELECT value FROM settings WHERE key = ?', [
        PAIRED_DEVICE_KEY,
      ]);
      const kept = saved ? keptDeviceFrom(saved.value) : null;
      if (kept) {
        set({ paired: kept.paired });
        // The phone connects to the Device without waiting for Android to tell whether it is associated.
        void showAssociationOf(kept);
      }
      link.watchStatus((bluetooth) => {
        set({ bluetooth });
        if (bluetooth !== 'on') {
          heardDevices.clear();
          stopLookout();
        }
        if (!canFindDevice(store.get())) stopScan();
        reconnect();
      });
      await checkBluetoothAccess();
    },

    checkBluetoothAccess,

    async requestBluetoothAccess() {
      set({ bluetoothAccess: await link.requestAccess() });
      reconnect();
    },

    async startScan() {
      if (scan || !canFindDevice(store.get())) return;
      // The app runs one scan at a time: the lookout stops for the user's search, and starts again after it.
      stopLookout();
      set({ scanning: true, nearby: [], problem: null });
      scan = {
        stop: link.startScan(onAdvertisement, onScanFailed),
        cancelTimeout: timers.after(SCAN_DURATION_MS, onSearchTimedOut),
      };
    },

    async pair(id: string) {
      if (store.get().connection !== 'disconnected') return;
      stopScan();
      // The user's choice replaces the Device the phone waited for, even when it is the same one.
      letDeviceGo();
      const name = store.get().nearby.find((device) => device.id === id)?.name ?? null;
      // The Devices found are no longer an offer: the user has chosen, and the chosen one stops advertising.
      set({ paired: { id, name }, nearby: [], connection: 'connecting', problem: null, association: 'notOffered' });
      await remember({ id, name });
      // Before connecting, while the Device advertises: Android's dialog looks for it among the Devices that do. The
      // pairing goes on whatever the user answers.
      const state = await associationOf(id, false);
      if (state === 'offered') await askAssociation(id);
      else set({ association: state });
      let connection: LinkConnection;
      try {
        connection = await link.connect(id, onLinkLost);
      } catch (error) {
        logger.write({ level: 'warn', event: 'device.connectionFailed', details: { reason: reasonOf(error) } });
        set({ connection: 'disconnected', problem: 'connectionFailed' });
        // The Device may be off or out of range for now: the phone connects to it once it can.
        reconnect();
        return;
      }
      await onLinkMade(connection);
    },

    /** Asks Android to associate the paired Device with the app; the Device disconnects while Android looks for it. */
    async associate() {
      const { paired } = store.get();
      if (!paired || !canAssociate(store.get())) return;
      heldForDialog = true;
      letDeviceGo();
      // Past its search, the dialog has found the Device, or will not once the phone connects to it: the user may take
      // their time to answer.
      const endHold = () => {
        if (!heldForDialog) return;
        heldForDialog = false;
        reconnect();
      };
      const cancelHoldTimeout = timers.after(ASSOCIATION_SEARCH_MS, endHold);
      await askAssociation(paired.id);
      cancelHoldTimeout();
      endHold();
    },

    /** The user chose « Not now »: the app no longer offers to associate the paired Device, after a restart too. */
    async declineAssociation() {
      const { paired, association: state } = store.get();
      if (!paired || state !== 'offered') return;
      set({ association: 'declined' });
      await remember(paired, true);
    },
  };
}
