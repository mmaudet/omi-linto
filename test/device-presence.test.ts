import { describe, expect, it } from 'vitest';

import { FakeAppExits } from './fakes/fake-app-exits';
import { FakeDeviceAssociation } from './fakes/fake-device-association';
import { fakeAddress } from './fakes/fake-device';
import { FakeDevicePresence } from './fakes/fake-device-presence';
import { createTestEngine, scanAndPair } from './harness';

/** Android found the Device nearby while the app's process was dead, as when the owner brings it back in range. */
const BACK_IN_RANGE = { at: Date.parse('2026-12-06T13:40:05.000Z'), change: 'appeared' } as const;

/** A Device that the owner associated with the app by hand, with adb. */
const ASSOCIATED_WITH_ADB = fakeAddress();

describe('Presence of the Device', () => {
  it('logs, as the app starts, each change of the Device’s presence that Android reported while the app was not running', async () => {
    const devicePresence = new FakeDevicePresence();
    devicePresence.report(BACK_IN_RANGE);

    const { logs } = await createTestEngine({ devicePresence });

    expect(logs.entries).toContainEqual({
      level: 'info',
      event: 'device.presence',
      details: { reportedAt: '2026-12-06T13:40:05.000Z', change: 'appeared' },
    });
  });

  it('logs why the app could not start Capture when Android reported the Device in range', async () => {
    const devicePresence = new FakeDevicePresence();
    devicePresence.report({ ...BACK_IN_RANGE, captureNotStarted: 'The Nearby devices permission is off' });

    const { logs } = await createTestEngine({ devicePresence });

    expect(logs.entries).toContainEqual({
      level: 'warn',
      event: 'device.presence',
      details: {
        reportedAt: '2026-12-06T13:40:05.000Z',
        change: 'appeared',
        captureNotStarted: 'The Nearby devices permission is off',
      },
    });
  });

  it('logs the changes Android reported while the app was not running after the exits, before the Device reconnects', async () => {
    const appExits = new FakeAppExits();
    const devicePresence = new FakeDevicePresence();
    const before = await createTestEngine({ appExits, devicePresence });
    await scanAndPair(before.engine, before.bluetooth.addDevice());
    // The user force-stops the app; Android records it, then reports the Device's connection closing, and the Device
    // coming back in range.
    devicePresence.appStopped();
    appExits.record({
      at: Date.parse('2026-12-06T13:39:30.000Z'),
      reason: 10,
      status: 0,
      importance: 125,
      pssKb: 0,
      rssKb: 0,
      description: null,
    });
    devicePresence.report({ at: Date.parse('2026-12-06T13:39:31.000Z'), change: 'disconnected' });
    devicePresence.report(BACK_IN_RANGE);

    const { logs, catchUp } = await before.restart();
    await catchUp();

    expect(logs.events().slice(0, 4)).toEqual(['app.exited', 'device.presence', 'device.presence', 'device.connected']);
  });

  it('logs each change of the Device’s presence that Android reports while the app runs', async () => {
    const devicePresence = new FakeDevicePresence();
    const { logs } = await createTestEngine({ devicePresence });

    devicePresence.report({ at: Date.parse('2026-12-06T13:52:40.000Z'), change: 'disappeared' });

    expect(logs.entries).toContainEqual({
      level: 'info',
      event: 'device.presence',
      details: { reportedAt: '2026-12-06T13:52:40.000Z', change: 'disappeared' },
    });
  });

  it('asks Android, as the app starts, to report the presence of the Device associated with the app', async () => {
    const deviceAssociation = new FakeDeviceAssociation();
    deviceAssociation.associateWithAdb(ASSOCIATED_WITH_ADB);
    const devicePresence = new FakeDevicePresence();

    await createTestEngine({ deviceAssociation, devicePresence });

    expect(devicePresence.observedDevices).toEqual([ASSOCIATED_WITH_ADB]);
  });

  it('starts all the same, and reconnects to the Device, when Android cannot report the Device’s presence', async () => {
    const devicePresence = new FakeDevicePresence();
    const before = await createTestEngine({ devicePresence });
    await scanAndPair(before.engine, before.bluetooth.addDevice());
    devicePresence.failNextObserve();

    const { engine, logs, catchUp } = await before.restart();
    await catchUp();

    expect(logs.entries).toContainEqual({
      level: 'warn',
      event: 'device.presenceFailed',
      details: { reason: 'The companion device service could not be reached' },
    });
    expect(engine.getState().device.connection).toBe('connected');
  });
});
