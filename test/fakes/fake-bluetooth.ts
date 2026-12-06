import type {
  Advertisement,
  BluetoothStatus,
  DeviceLink,
  LinkConnection,
  PendingConnection,
  Unsubscribe,
} from '../../src/engine';
import { FakeDevice, fakeAddress, type FakeDeviceOptions } from './fake-device';
import { FakePermission, type FakeAccess } from './fake-permission';

interface Peripheral {
  advertisement(): Advertisement | null;
}

/** A connection to a Device; `close` ends it from the phone's side, as the app asked, so the app is not told. */
interface Link {
  readonly connection: LinkConnection;
  close(): void;
}

/** A connection that the phone's Bluetooth waits to make, until its Device advertises. */
interface Wait {
  readonly id: string;
  /** Whether the phone knew the Device's address when the app asked (see `knownAddresses`). */
  readonly addressKnown: boolean;
  connect(device: FakeDevice): void;
  fail(error: Error): void;
}

/** A scan the app runs: it hears the peripherals that advertise when it starts, then each one that starts later. */
interface Scan {
  /** The service whose peripherals it hears; null when it hears them all. */
  readonly service: string | null;
  readonly onAdvertisement: (advertisement: Advertisement) => void;
}

/**
 * The phone's Bluetooth as the engine sees it through the Device link port, with the peripherals around it.
 * Events are delivered asynchronously, as a real Bluetooth stack delivers them.
 */
export class FakeBluetooth implements DeviceLink {
  /** Android's Bluetooth permissions (BLUETOOTH_SCAN and BLUETOOTH_CONNECT, shown to the user as "Nearby devices"). */
  readonly permission: FakePermission;
  private readonly peripherals: Peripheral[] = [];
  private status: 'on' | 'off' = 'on';
  private screen: 'on' | 'off' = 'on';
  private readonly statusWatchers = new Set<(status: BluetoothStatus) => void>();
  private scanWillFail = false;
  /** The app's scan; the app runs one at a time, as react-native-ble-plx allows. */
  private scan: Scan | null = null;
  private waits: Wait[] = [];
  /** The app's connections, which end with its process. */
  private readonly links = new Set<Link>();
  /**
   * The peripherals whose address the phone's Bluetooth knows. The Device has a random static address: the phone
   * learns its type when a scan hears the Device, and forgets it when Bluetooth turns off. It then looks for the
   * address as a public one, so a connection that it waits to make to the Device never happens.
   */
  private readonly knownAddresses = new Set<string>();
  /** The time of the world, which the Devices' clocks keep. */
  private clock: { now(): number } = { now: Date.now };

  constructor(options: { access?: FakeAccess } = {}) {
    this.permission = new FakePermission(options.access ?? 'granted');
  }

  /** The Devices keep the time of this clock: the one the test moves on. */
  useClock(clock: { now(): number }): void {
    this.clock = clock;
  }

  /** The user turns Bluetooth off in the quick settings: it drops every connection and ends the app's scan. */
  turnOff(): void {
    this.status = 'off';
    this.scan = null;
    this.knownAddresses.clear();
    for (const device of this.devices()) device.linkLost();
    this.notifyStatus();
    queueMicrotask(() => this.makeWaitedConnections());
  }

  turnOn(): void {
    this.status = 'on';
    this.notifyStatus();
  }

  /** The phone's screen turns off: Android pauses the scans that hear every peripheral, not those for a service. */
  screenOff(): void {
    this.screen = 'off';
  }

  /**
   * The app's process ends, as when the user force-stops it: Android ends its connections and its waits, and
   * forgets its status watchers, without telling it anything. The Devices it was connected to advertise again.
   */
  appStopped(): void {
    this.statusWatchers.clear();
    this.scan = null;
    this.waits = [];
    for (const link of [...this.links]) link.close();
  }

  /** Whether the app has the phone scan, which costs battery. */
  get scanRunning(): boolean {
    return this.scan !== null;
  }

  /** Whether a scan would hear the Device with this id now, as Android's association dialog looks for it. */
  hears(id: string): boolean {
    return this.status === 'on' && this.devices().some((device) => device.id === id && device.advertisement());
  }

  /** Android refuses the next scan, as it does when an app starts too many scans in a short time. */
  failNextScan(): void {
    this.scanWillFail = true;
  }

  addDevice(options?: FakeDeviceOptions): FakeDevice {
    const device = new FakeDevice(
      options,
      () => this.onAdvertising(),
      () => this.clock.now(),
    );
    this.peripherals.push(device);
    return device;
  }

  /** Another Bluetooth peripheral nearby, such as earbuds or a watch. */
  addOtherPeripheral(options: { name: string; serviceUuids: string[] }): void {
    const advertisement: Advertisement = {
      id: fakeAddress(),
      name: options.name,
      rssi: -50,
      serviceUuids: options.serviceUuids,
    };
    this.peripherals.push({ advertisement: () => advertisement });
  }

  checkAccess(): Promise<'granted' | 'notGranted'> {
    return this.permission.check();
  }

  requestAccess(): Promise<'granted' | 'notGranted' | 'blocked'> {
    return this.permission.request();
  }

  watchStatus(onChange: (status: BluetoothStatus) => void): Unsubscribe {
    this.statusWatchers.add(onChange);
    queueMicrotask(() => onChange(this.status));
    return () => {
      this.statusWatchers.delete(onChange);
    };
  }

  startScan(onAdvertisement: (advertisement: Advertisement) => void, onError: (error: Error) => void): Unsubscribe {
    return this.runScan({ service: null, onAdvertisement }, onError);
  }

  scanForService(
    service: string,
    onAdvertisement: (advertisement: Advertisement) => void,
    onError: (error: Error) => void,
  ): Unsubscribe {
    return this.runScan({ service, onAdvertisement }, onError);
  }

  async connect(id: string, onDisconnected: () => void): Promise<LinkConnection> {
    await Promise.resolve();
    if (!this.permission.granted) throw new Error('The app is not allowed to connect');
    const device = this.devices().find((candidate) => candidate.id === id);
    if (!device || this.status === 'off') throw new Error(`No peripheral ${id} in range`);
    if (!this.knownAddresses.has(id)) throw new Error(`Connection to ${id} timed out`);
    return this.open(device, onDisconnected).connection;
  }

  connectWhenInRange(id: string, onDisconnected: () => void): PendingConnection {
    let made: Link | null = null;
    let settle: { resolve: (connection: LinkConnection) => void; reject: (error: Error) => void } | null = null;
    const connection = new Promise<LinkConnection>((resolve, reject) => {
      settle = { resolve, reject };
    });
    const wait: Wait = {
      id,
      addressKnown: this.knownAddresses.has(id),
      connect: (device) => {
        try {
          made = this.open(device, onDisconnected);
        } catch (error) {
          settle?.reject(error instanceof Error ? error : new Error(String(error)));
          return;
        }
        settle?.resolve(made.connection);
      },
      fail: (error) => settle?.reject(error),
    };
    this.waits.push(wait);
    queueMicrotask(() => this.makeWaitedConnections());
    return {
      connection,
      cancel: () => {
        if (made) {
          made.close();
          return;
        }
        if (!this.waits.includes(wait)) return;
        this.stopWaiting(wait);
        wait.fail(new Error('Connection cancelled'));
      },
    };
  }

  private open(device: FakeDevice, onDisconnected: () => void): Link {
    let closed = false;
    const release = device.acceptConnection(() => {
      this.links.delete(link);
      if (!closed) onDisconnected();
    });
    const link: Link = {
      connection: {
        read: async (service, characteristic) => {
          await Promise.resolve();
          return device.read(service, characteristic);
        },
        subscribe: (service, characteristic, onValue) => device.subscribe(service, characteristic, onValue),
        write: async (service, characteristic, value) => {
          await Promise.resolve();
          device.write(service, characteristic, value);
        },
        close: () => link.close(),
      },
      close: () => {
        closed = true;
        this.links.delete(link);
        release();
      },
    };
    this.links.add(link);
    return link;
  }

  private runScan(scan: Scan, onError: (error: Error) => void): Unsubscribe {
    if (this.scan) throw new Error('The app already runs a scan');
    this.scan = scan;
    const failure = this.scanFailure();
    this.scanWillFail = false;
    queueMicrotask(() => {
      if (this.scan !== scan) return;
      if (failure) {
        this.scan = null;
        onError(new Error(failure));
        return;
      }
      this.hear(scan);
    });
    return () => {
      if (this.scan === scan) this.scan = null;
    };
  }

  /** A Device advertises again: the app's scan hears it, and the phone makes the connections it waits to make. */
  private onAdvertising(): void {
    if (this.scan) this.hear(this.scan);
    this.makeWaitedConnections();
  }

  /** The scan hears the peripherals that advertise now, and the phone learns their address. */
  private hear(scan: Scan): void {
    if (this.status === 'off' || (this.screen === 'off' && scan.service === null)) return;
    for (const peripheral of this.peripherals) {
      const advertisement = peripheral.advertisement();
      if (this.scan !== scan || !advertisement) continue;
      if (scan.service !== null && !advertisement.serviceUuids.includes(scan.service)) continue;
      this.knownAddresses.add(advertisement.id);
      scan.onAdvertisement(advertisement);
    }
  }

  /**
   * Makes each connection waited for whose Device advertises. Gives them all up while Bluetooth is off, or when the
   * app is not allowed to connect.
   */
  private makeWaitedConnections(): void {
    const failure = this.waitFailure();
    for (const wait of [...this.waits]) {
      if (failure) {
        this.stopWaiting(wait);
        wait.fail(new Error(failure));
        continue;
      }
      if (!wait.addressKnown) continue;
      const device = this.devices().find((candidate) => candidate.id === wait.id);
      if (!device?.advertisement()) continue;
      this.stopWaiting(wait);
      wait.connect(device);
    }
  }

  private waitFailure(): string | null {
    if (!this.permission.granted) return 'The app is not allowed to connect';
    if (this.status === 'off') return 'Bluetooth is off';
    return null;
  }

  private stopWaiting(wait: Wait): void {
    this.waits = this.waits.filter((other) => other !== wait);
  }

  private scanFailure(): string | null {
    if (!this.permission.granted) return 'The app is not allowed to scan';
    if (this.status === 'off') return 'Bluetooth is off';
    if (this.scanWillFail) return 'Scan start failed';
    return null;
  }

  private devices(): FakeDevice[] {
    return this.peripherals.filter((peripheral): peripheral is FakeDevice => peripheral instanceof FakeDevice);
  }

  private notifyStatus(): void {
    const status = this.status;
    for (const watcher of this.statusWatchers) queueMicrotask(() => watcher(status));
  }
}
