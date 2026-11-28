import type { Advertisement, BluetoothStatus, DeviceLink, LinkConnection, Unsubscribe } from '../../src/engine';
import { FakeDevice, fakeAddress, type FakeDeviceOptions } from './fake-device';

interface Peripheral {
  advertisement(): Advertisement | null;
}

/**
 * Where the app stands with Android's Bluetooth permissions (BLUETOOTH_SCAN and BLUETOOTH_CONNECT, shown to the
 * user as "Nearby devices"). After two refusals Android stops asking and answers for the user.
 */
export type FakeAccess = 'granted' | 'notAsked' | 'denied' | 'blocked';

/**
 * The phone's Bluetooth as the engine sees it through the Device link port, with the peripherals around it.
 * Events are delivered asynchronously, as a real Bluetooth stack delivers them.
 */
export class FakeBluetooth implements DeviceLink {
  private readonly peripherals: Peripheral[] = [];
  private access: FakeAccess;
  private answer: 'allow' | 'deny' = 'allow';
  private status: 'on' | 'off' = 'on';
  private readonly statusWatchers = new Set<(status: BluetoothStatus) => void>();
  private scanWillFail = false;

  constructor(options: { access?: FakeAccess } = {}) {
    this.access = options.access ?? 'granted';
  }

  /** What the user will tap in the system's permission dialog. */
  userWillAnswer(answer: 'allow' | 'deny'): void {
    this.answer = answer;
  }

  /** The user allows Nearby devices for the app in the phone's settings, away from the app. */
  allowAccessInSettings(): void {
    this.access = 'granted';
  }

  /** The user turns Bluetooth off in the phone's quick settings, which drops every connection. */
  turnOff(): void {
    this.status = 'off';
    for (const device of this.devices()) device.linkLost();
    this.notifyStatus();
  }

  /** Android refuses the next scan, as it does when an app starts too many scans in a short time. */
  failNextScan(): void {
    this.scanWillFail = true;
  }

  addDevice(options?: FakeDeviceOptions): FakeDevice {
    const device = new FakeDevice(options);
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

  /** Android only tells whether the permissions are granted, not whether it would still ask the user. */
  async checkAccess(): Promise<'granted' | 'notGranted'> {
    await Promise.resolve();
    return this.access === 'granted' ? 'granted' : 'notGranted';
  }

  /** Shows the system's permission dialog, unless Android has stopped asking and answers alone. */
  async requestAccess(): Promise<'granted' | 'notGranted' | 'blocked'> {
    await Promise.resolve();
    if (this.access === 'granted' || this.access === 'blocked') return this.access;
    if (this.answer === 'allow') {
      this.access = 'granted';
      return 'granted';
    }
    this.access = this.access === 'denied' ? 'blocked' : 'denied';
    return this.access === 'blocked' ? 'blocked' : 'notGranted';
  }

  watchStatus(onChange: (status: BluetoothStatus) => void): Unsubscribe {
    this.statusWatchers.add(onChange);
    queueMicrotask(() => onChange(this.status));
    return () => {
      this.statusWatchers.delete(onChange);
    };
  }

  startScan(onAdvertisement: (advertisement: Advertisement) => void, onError: (error: Error) => void): Unsubscribe {
    let scanning = true;
    const failure = this.scanFailure();
    this.scanWillFail = false;
    queueMicrotask(() => {
      if (!scanning) return;
      if (failure) {
        onError(new Error(failure));
        return;
      }
      for (const peripheral of this.peripherals) {
        const advertisement = peripheral.advertisement();
        if (scanning && this.status === 'on' && advertisement) onAdvertisement(advertisement);
      }
    });
    return () => {
      scanning = false;
    };
  }

  async connect(id: string, onDisconnected: () => void): Promise<LinkConnection> {
    await Promise.resolve();
    const device = this.devices().find((candidate) => candidate.id === id);
    if (!device || this.status === 'off') throw new Error(`No peripheral ${id} in range`);
    device.acceptConnection(onDisconnected);
    return {
      read: async (service, characteristic) => {
        await Promise.resolve();
        return device.read(service, characteristic);
      },
      subscribe: (service, characteristic, onValue) => device.subscribe(service, characteristic, onValue),
    };
  }

  private scanFailure(): string | null {
    if (this.access !== 'granted') return 'The app is not allowed to scan';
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
