import type { AssociationOutcome, DeviceAssociation } from '../../src/engine';
import type { FakeBluetooth } from './fake-bluetooth';

/** What the user does in Android's association dialog once it has found the Device. */
export type DialogChoice = 'allow' | 'refuse' | 'close';

/**
 * Android's association of Devices with the app, which outlives the app's process. Its dialog finds the Device only
 * if the phone's Bluetooth hears it advertise as the dialog opens, then does what the user chooses, allowing it by
 * default. The user answers at once, unless a test keeps the dialog open.
 */
export class FakeDeviceAssociation implements DeviceAssociation {
  private readonly associated = new Set<string>();
  private choice: DialogChoice = 'allow';
  private bluetooth: FakeBluetooth | null = null;
  private keepsNextDialogOpen = false;
  private dialogWillFail = false;
  private readWillFail = false;
  private holdsNextRead = false;
  /** Lets the read held answer; null while none is. */
  private releaseRead: (() => void) | null = null;
  /** Ends the dialog kept open with the user's answer; null while none is. */
  private answerDialog: ((choice: DialogChoice) => void) | null = null;
  /** Whether the phone runs Android 16 or later; the earlier versions of the app could not associate a Device either. */
  supported: boolean;

  constructor(options: { supported?: boolean } = {}) {
    this.supported = options.supported ?? true;
  }

  /** The dialog looks for the Device with the phone's Bluetooth. */
  useBluetooth(bluetooth: FakeBluetooth): void {
    this.bluetooth = bluetooth;
  }

  available(): boolean {
    return this.supported;
  }

  async isAssociated(deviceId: string): Promise<boolean> {
    await Promise.resolve();
    if (this.holdsNextRead) {
      this.holdsNextRead = false;
      await new Promise<void>((resolve) => {
        this.releaseRead = resolve;
      });
    }
    if (this.readWillFail) {
      this.readWillFail = false;
      throw new Error('The companion device service could not be reached');
    }
    return this.associated.has(deviceId);
  }

  async associate(deviceId: string): Promise<AssociationOutcome> {
    if (this.dialogWillFail) {
      this.dialogWillFail = false;
      throw new Error('The app has no screen to show the dialog over');
    }
    const keptOpen = this.keepsNextDialogOpen;
    this.keepsNextDialogOpen = false;
    // The dialog opens over the app, then looks for the Device among those that advertise.
    await new Promise((resolve) => setImmediate(resolve));
    const found = this.bluetooth?.hears(deviceId) ?? false;
    const choice = keptOpen
      ? await new Promise<DialogChoice>((resolve) => {
          this.answerDialog = resolve;
        })
      : this.choice;
    if (!found) return 'notFound';
    switch (choice) {
      case 'allow':
        this.associated.add(deviceId);
        return 'associated';
      case 'refuse':
        return 'refused';
      case 'close':
        return 'cancelled';
    }
  }

  /** What the user does in the dialogs from now on. */
  userWill(choice: DialogChoice): void {
    this.choice = choice;
  }

  /** Android cannot tell, the next time the app asks, whether a Device is associated. */
  failNextRead(): void {
    this.readWillFail = true;
  }

  /** Android takes its time to tell, the next time the app asks, whether a Device is associated: until `answerHeldRead`. */
  holdNextRead(): void {
    this.holdsNextRead = true;
  }

  /** Android tells, at last, whether the Device is associated. */
  answerHeldRead(): void {
    if (!this.releaseRead) throw new Error('No read is held');
    this.releaseRead();
    this.releaseRead = null;
  }

  /** Android cannot show the next dialog. */
  failNextDialog(): void {
    this.dialogWillFail = true;
  }

  /** The next dialog stays open until the user answers it with `answer`. */
  keepNextDialogOpen(): void {
    this.keepsNextDialogOpen = true;
  }

  /** The user answers the dialog kept open. */
  answer(choice: DialogChoice): void {
    if (!this.answerDialog) throw new Error('No dialog is open');
    this.answerDialog(choice);
    this.answerDialog = null;
  }

  /** The owner associates the Device with this id with the app from a computer, with adb, without the app's dialog. */
  associateWithAdb(deviceId: string): void {
    this.associated.add(deviceId);
  }

  /** The ids of the Devices associated with the app. */
  get associatedIds(): readonly string[] {
    return [...this.associated];
  }
}
