import { describe, expect, it } from 'vitest';

import { FakeDeviceAssociation } from './fakes/fake-device-association';
import { FakeDevicePresence } from './fakes/fake-device-presence';
import { createTestEngine, scanAndPair, settle, type TestEngineOptions } from './harness';

/**
 * A Device paired while the app could not ask Android to associate it, as before Android 16 or with an earlier version
 * of the app, then the app started again on Android 16, connected to it.
 */
async function pairedBefore(options: TestEngineOptions = {}) {
  const deviceAssociation = new FakeDeviceAssociation({ supported: false });
  const before = await createTestEngine({ ...options, deviceAssociation });
  const device = before.bluetooth.addDevice();
  await scanAndPair(before.engine, device);
  deviceAssociation.supported = true;
  const test = await before.restart();
  await settle();
  return { ...test, device, deviceAssociation };
}

describe('Association of the Device with the app', () => {
  it('is asked of Android at pairing, before the phone connects to the Device', async () => {
    const deviceAssociation = new FakeDeviceAssociation();
    const devicePresence = new FakeDevicePresence();
    const { engine, bluetooth } = await createTestEngine({ deviceAssociation, devicePresence });
    const device = bluetooth.addDevice();

    await scanAndPair(engine, device);

    expect(deviceAssociation.associatedIds).toEqual([device.id]);
    expect(devicePresence.observedDevices).toEqual([device.id]);
    expect(engine.getState().device).toMatchObject({
      paired: { id: device.id },
      association: 'associated',
      connection: 'connected',
    });
  });

  it('does not stop the pairing when the user refuses it, and is offered from then on', async () => {
    const deviceAssociation = new FakeDeviceAssociation();
    const { engine, bluetooth, restart } = await createTestEngine({ deviceAssociation });
    const device = bluetooth.addDevice();
    deviceAssociation.userWill('refuse');

    await scanAndPair(engine, device);
    const restarted = await restart();

    expect(engine.getState().device).toMatchObject({
      paired: { id: device.id },
      association: 'offered',
      connection: 'connected',
    });
    expect(restarted.engine.getState().device.association).toBe('offered');
  });

  it('is neither asked at pairing nor offered before Android 16', async () => {
    const deviceAssociation = new FakeDeviceAssociation({ supported: false });
    const { engine, bluetooth, restart } = await createTestEngine({ deviceAssociation });
    const device = bluetooth.addDevice();

    await scanAndPair(engine, device);
    const restarted = await restart();

    expect(deviceAssociation.associatedIds).toEqual([]);
    expect(engine.getState().device).toMatchObject({ association: 'notOffered', connection: 'connected' });
    expect(restarted.engine.getState().device.association).toBe('notOffered');
  });

  it('offers to associate a Device paired before the app could ask, from Android 16', async () => {
    const { engine } = await pairedBefore();

    expect(engine.getState().device).toMatchObject({ connection: 'connected', association: 'offered' });
  });

  it('associates the Device from the card: the phone lets the Device go while Android looks for it, then connects again', async () => {
    const { engine, device, deviceAssociation, logs } = await pairedBefore();

    await engine.commands.associateDevice();
    await settle();

    expect(deviceAssociation.associatedIds).toEqual([device.id]);
    expect(engine.getState().device).toMatchObject({ association: 'associated', connection: 'connected' });
    expect(logs.entries).toContainEqual({ level: 'info', event: 'device.association', details: { outcome: 'associated' } });
  });

  it('does not connect to the Device while Android’s dialog looks for it, even when a retry falls then', async () => {
    const { engine, device, deviceAssociation, timers } = await pairedBefore();
    // The Device drops out of range for a moment, and the phone's next connection fails: it tries again 10 s later.
    device.failNextConnection();
    device.goOutOfRange();
    device.comeBackInRange();
    await settle();
    timers.advance(9_000);

    const associating = engine.commands.associateDevice();
    timers.advance(1_000);
    await associating;
    await settle();

    expect(deviceAssociation.associatedIds).toEqual([device.id]);
    expect(engine.getState().device).toMatchObject({ association: 'associated', connection: 'connected' });
  });

  it('connects to the Device again 20 s after Android’s dialog opened, while the user has not answered yet', async () => {
    const { engine, device, deviceAssociation, timers } = await pairedBefore();
    deviceAssociation.keepNextDialogOpen();

    const associating = engine.commands.associateDevice();
    await settle();
    timers.advance(20_000);
    await settle();
    const connectionWhileOpen = engine.getState().device.connection;
    deviceAssociation.answer('allow');
    await associating;
    await settle();

    expect(connectionWhileOpen).toBe('connected');
    expect(deviceAssociation.associatedIds).toEqual([device.id]);
    expect(engine.getState().device).toMatchObject({ association: 'associated', connection: 'connected' });
  });

  it.each([
    ['refuse', 'refused'],
    ['close', 'cancelled'],
  ] as const)(
    'offers it again when the user chooses to %s in Android’s dialog, logs it, and connects again',
    async (choice, outcome) => {
      const { engine, deviceAssociation, logs } = await pairedBefore();
      deviceAssociation.userWill(choice);

      await engine.commands.associateDevice();
      await settle();

      expect(deviceAssociation.associatedIds).toEqual([]);
      expect(engine.getState().device).toMatchObject({ association: 'offered', connection: 'connected' });
      expect(logs.entries).toContainEqual({ level: 'info', event: 'device.association', details: { outcome } });
    },
  );

  it('offers it again when Android’s dialog does not find the Device, and connects once the Device is back', async () => {
    const { engine, device, logs } = await pairedBefore();
    device.goOutOfRange();
    await settle();

    await engine.commands.associateDevice();
    await settle();
    device.comeBackInRange();
    await settle();

    expect(engine.getState().device).toMatchObject({ association: 'offered', connection: 'connected' });
    expect(logs.entries).toContainEqual({
      level: 'info',
      event: 'device.association',
      details: { outcome: 'notFound' },
    });
  });

  it('has Android report the presence of the Device once associated', async () => {
    const devicePresence = new FakeDevicePresence();
    const { engine, device } = await pairedBefore({ devicePresence });

    await engine.commands.associateDevice();
    await settle();

    expect(devicePresence.observedDevices).toEqual([device.id]);
  });

  it('stops offering it once the user chooses Not now, after a restart too', async () => {
    const { engine, restart } = await pairedBefore();

    await engine.commands.declineAssociation();
    const restarted = await restart();

    expect(engine.getState().device.association).toBe('declined');
    expect(restarted.engine.getState().device.association).toBe('declined');
  });

  it('logs that the user chose Not now', async () => {
    const { engine, logs } = await pairedBefore();

    await engine.commands.declineAssociation();

    expect(logs.entries).toContainEqual({ level: 'info', event: 'device.associationDeclined' });
  });

  it('is not offered, and the app connects all the same, when Android cannot tell whether the Device is associated', async () => {
    const deviceAssociation = new FakeDeviceAssociation();
    const before = await createTestEngine({ deviceAssociation });
    await scanAndPair(before.engine, before.bluetooth.addDevice());
    deviceAssociation.failNextRead();

    const { engine, logs } = await before.restart();
    await settle();

    expect(engine.getState().device).toMatchObject({ association: 'notOffered', connection: 'connected' });
    expect(logs.entries).toContainEqual({
      level: 'warn',
      event: 'device.associationReadFailed',
      details: { reason: 'The companion device service could not be reached' },
    });
  });

  it('does not keep the app from connecting to the Device while Android takes its time to tell whether it is associated', async () => {
    const deviceAssociation = new FakeDeviceAssociation();
    const before = await createTestEngine({ deviceAssociation });
    await scanAndPair(before.engine, before.bluetooth.addDevice());
    deviceAssociation.holdNextRead();

    const { engine } = await before.restart();
    await settle();
    const whileAndroidTakesItsTime = engine.getState().device;
    deviceAssociation.answerHeldRead();
    await settle();

    expect(whileAndroidTakesItsTime).toMatchObject({ connection: 'connected', association: 'notOffered' });
    expect(engine.getState().device).toMatchObject({ connection: 'connected', association: 'associated' });
  });

  it('offers it again when Android cannot show its dialog, logs why, and connects again', async () => {
    const { engine, deviceAssociation, logs } = await pairedBefore();
    deviceAssociation.failNextDialog();

    await engine.commands.associateDevice();
    await settle();

    expect(engine.getState().device).toMatchObject({ association: 'offered', connection: 'connected' });
    expect(logs.entries).toContainEqual({
      level: 'warn',
      event: 'device.associationFailed',
      details: { reason: 'The app has no screen to show the dialog over' },
    });
  });
});
