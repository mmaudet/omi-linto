import { describe, expect, it } from 'vitest';

import type { FakeDevice } from './fakes/fake-device';
import { createTestEngine, scanAndPair, settle } from './harness';

/** The Device reports these battery levels, one after the other. */
async function reportBatteryLevels(device: FakeDevice, ...levels: number[]): Promise<void> {
  for (const level of levels) {
    device.setBatteryLevel(level);
    await settle();
  }
}

describe('Notifications', () => {
  it('asks the user to allow notifications, and knows once they did', async () => {
    const { engine, notifications } = await createTestEngine({ notificationAccess: 'notAsked' });
    expect(engine.getState().notificationAccess).toBe('notGranted');
    notifications.permission.userWillAnswer('allow');

    await engine.commands.requestNotificationAccess();

    expect(engine.getState().notificationAccess).toBe('granted');
  });

  it('is blocked once the user refused notifications twice, until they allow them in the phone settings', async () => {
    const { engine, notifications } = await createTestEngine({ notificationAccess: 'notAsked' });
    notifications.permission.userWillAnswer('deny');
    await engine.commands.requestNotificationAccess();
    expect(engine.getState().notificationAccess).toBe('notGranted');
    await engine.commands.requestNotificationAccess();
    expect(engine.getState().notificationAccess).toBe('blocked');

    notifications.permission.allowInSettings();
    await engine.commands.checkNotificationAccess();

    expect(engine.getState().notificationAccess).toBe('granted');
  });

  it('keeps Capture running in the background once the user has a Device, and shows whether it is connected', async () => {
    const { engine, bluetooth, background } = await createTestEngine();
    const device = bluetooth.addDevice();
    expect(background.notification).toBeNull();

    await scanAndPair(engine, device);
    expect(background.notification).toBe('connected');

    device.goOutOfRange();
    await settle();
    expect(background.notification).toBe('disconnected');
  });

  it('shows the persistent notification once the user allows notifications, though Capture ran without them', async () => {
    const { engine, bluetooth, notifications, background } = await createTestEngine({ notificationAccess: 'notAsked' });
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    expect(background).toMatchObject({ running: true, notification: null });

    notifications.permission.userWillAnswer('allow');
    await engine.commands.requestNotificationAccess();
    await settle();

    expect(background.notification).toBe('connected');
  });

  it('keeps Capture running in the background again as soon as the app starts with its Device', async () => {
    const before = await createTestEngine();
    const device = before.bluetooth.addDevice();
    await scanAndPair(before.engine, device);

    const after = await before.restart();
    await settle();

    expect(after.background.notification).toBe('connected');
  });

  it('tells the user once when the Device battery drops below 20 %, and again only after it went back above', async () => {
    const { engine, bluetooth, notifications } = await createTestEngine();
    const device = bluetooth.addDevice({ batteryLevel: 50 });
    await scanAndPair(engine, device);

    await reportBatteryLevels(device, 19, 20, 15);
    expect(notifications.shown).toEqual([{ kind: 'batteryLow', level: 19 }]);

    await reportBatteryLevels(device, 21, 18);
    expect(notifications.shown).toEqual([
      { kind: 'batteryLow', level: 19 },
      { kind: 'batteryLow', level: 18 },
    ]);
  });

  it('tells the user nothing when the Device disconnects, nor when it comes back with its battery still low', async () => {
    const { engine, bluetooth, notifications } = await createTestEngine();
    const device = bluetooth.addDevice({ batteryLevel: 15 });
    await scanAndPair(engine, device);
    expect(notifications.shown).toEqual([{ kind: 'batteryLow', level: 15 }]);

    device.goOutOfRange();
    await settle();
    device.comeBackInRange();
    await settle();

    expect(engine.getState().device).toMatchObject({ connection: 'connected', batteryLevel: 15 });
    expect(notifications.shown).toEqual([{ kind: 'batteryLow', level: 15 }]);
  });
});
