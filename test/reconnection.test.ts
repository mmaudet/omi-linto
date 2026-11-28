import { describe, expect, it } from 'vitest';

import { createTestEngine, scanAndPair, settle } from './harness';

describe('Reconnection', () => {
  it('reconnects to the Device by itself when it comes back in range', async () => {
    const { engine, bluetooth } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    device.goOutOfRange();
    await settle();
    expect(engine.getState().device.connection).toBe('disconnected');

    device.comeBackInRange();
    await settle();

    expect(engine.getState().device).toMatchObject({ paired: { id: device.id }, connection: 'connected' });
  });

  it('does not scan while the Device is out of range', async () => {
    const { engine, bluetooth } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);

    device.goOutOfRange();
    await settle();

    expect(bluetooth.scanRunning).toBe(false);
  });

  it('reconnects to the Device by itself when the user turns Bluetooth back on', async () => {
    const { engine, bluetooth } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    bluetooth.turnOff();
    await settle();

    bluetooth.turnOn();
    await settle();

    expect(engine.getState().device).toMatchObject({ bluetooth: 'on', connection: 'connected' });
  });

  it('reconnects to the Device by itself when Bluetooth turns back on with the screen off', async () => {
    const { engine, bluetooth } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    bluetooth.screenOff();
    bluetooth.turnOff();
    await settle();

    bluetooth.turnOn();
    await settle();

    expect(engine.getState().device.connection).toBe('connected');
  });

  it('looks for the paired Device again when a search ends without finding it', async () => {
    const { engine, bluetooth, timers } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    device.switchOff();
    bluetooth.turnOff();
    await settle();
    bluetooth.turnOn();
    await settle();
    await engine.commands.startScan();
    await settle();
    timers.advance(30_000);
    await settle();

    device.switchOn();
    await settle();

    expect(engine.getState().device.connection).toBe('connected');
  });

  it('looks for the paired Device again when Bluetooth restarts while the app looks for it', async () => {
    const { engine, bluetooth } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    device.goOutOfRange();
    bluetooth.turnOff();
    await settle();
    bluetooth.turnOn();
    await settle();
    bluetooth.turnOff();
    await settle();
    bluetooth.turnOn();
    await settle();

    device.comeBackInRange();
    await settle();

    expect(engine.getState().device.connection).toBe('connected');
  });

  it('looks for the paired Device again a little later when the phone refuses to scan', async () => {
    const before = await createTestEngine();
    const device = before.bluetooth.addDevice();
    await scanAndPair(before.engine, device);
    before.bluetooth.failNextScan();
    const after = await before.restart();
    await settle();
    expect(after.engine.getState().device).toMatchObject({ connection: 'disconnected', problem: null });

    after.timers.advance(10_000);
    await settle();

    expect(after.engine.getState().device.connection).toBe('connected');
  });

  it('records in the log why the phone refused to look for the paired Device', async () => {
    const before = await createTestEngine();
    const device = before.bluetooth.addDevice();
    await scanAndPair(before.engine, device);
    before.bluetooth.failNextScan();

    const after = await before.restart();
    await settle();

    expect(after.logs.entries).toContainEqual({
      level: 'warn',
      event: 'device.lookoutFailed',
      details: { reason: 'Scan start failed' },
    });
  });

  it('remembers the paired Device when the app starts again, and connects to it without pairing', async () => {
    const before = await createTestEngine();
    const device = before.bluetooth.addDevice({ name: 'Omi' });
    await scanAndPair(before.engine, device);

    const after = await before.restart();
    await settle();

    expect(after.engine.getState().device).toMatchObject({
      paired: { id: device.id, name: 'Omi' },
      connection: 'connected',
    });
  });

  it('finds the paired Device again when the app starts after the phone restarted', async () => {
    const before = await createTestEngine();
    const device = before.bluetooth.addDevice();
    await scanAndPair(before.engine, device);
    // The phone's Bluetooth turns off with the phone, and on again before the user opens the app.
    before.bluetooth.turnOff();
    before.bluetooth.turnOn();

    const after = await before.restart();
    await settle();

    expect(after.engine.getState().device.connection).toBe('connected');
  });

  it('connects to the Device the user pairs even when the phone cannot remember it', async () => {
    const { engine, bluetooth, database } = await createTestEngine();
    const device = bluetooth.addDevice();
    // The database refuses to write, as on a phone whose storage is full.
    database.exec('PRAGMA query_only = ON');

    await scanAndPair(engine, device);

    expect(engine.getState().device.connection).toBe('connected');
  });

  it('connects to the remembered Device once the user allows Bluetooth again', async () => {
    const before = await createTestEngine();
    const device = before.bluetooth.addDevice();
    await scanAndPair(before.engine, device);
    // Android stops the app when the user takes one of its permissions back in the phone's settings.
    before.bluetooth.permission.revokeInSettings();
    const after = await before.restart();
    await settle();
    expect(after.engine.getState().device).toMatchObject({ bluetoothAccess: 'notGranted', connection: 'disconnected' });

    after.bluetooth.permission.allowInSettings();
    await after.engine.commands.checkBluetoothAccess();
    await settle();

    expect(after.engine.getState().device.connection).toBe('connected');
  });

  it('stops waiting for the paired Device once the user pairs another one', async () => {
    const { engine, bluetooth } = await createTestEngine();
    const first = bluetooth.addDevice();
    const second = bluetooth.addDevice();
    await scanAndPair(engine, first);
    first.goOutOfRange();
    await settle();

    await scanAndPair(engine, second);
    first.comeBackInRange();
    await settle();

    expect(engine.getState().device).toMatchObject({ paired: { id: second.id }, connection: 'connected' });
    // The phone did not connect to the first Device, which advertises for any phone.
    expect(first.advertisement()).not.toBeNull();
  });

  it('connects to the Device whose pairing failed once it can be reached', async () => {
    const { engine, bluetooth } = await createTestEngine();
    const device = bluetooth.addDevice();
    await engine.commands.startScan();
    await settle();
    device.switchOff();
    await engine.commands.pair(device.id);
    expect(engine.getState().device).toMatchObject({ connection: 'disconnected', problem: 'connectionFailed' });

    device.switchOn();
    await settle();

    expect(engine.getState().device).toMatchObject({ connection: 'connected', problem: null });
  });

  it('does not scan while it waits for the Device whose pairing failed', async () => {
    const { engine, bluetooth } = await createTestEngine();
    const device = bluetooth.addDevice();
    await engine.commands.startScan();
    await settle();
    device.switchOff();

    await engine.commands.pair(device.id);
    await settle();

    expect(bluetooth.scanRunning).toBe(false);
  });

  it('tries again a little later when the phone fails to connect to the Device that came back', async () => {
    const { engine, bluetooth, timers } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    device.goOutOfRange();
    await settle();
    device.failNextConnection();
    device.comeBackInRange();
    await settle();
    expect(engine.getState().device.connection).toBe('disconnected');

    timers.advance(10_000);
    await settle();

    expect(engine.getState().device.connection).toBe('connected');
  });

  it('does not try to connect while Bluetooth is off, as in airplane mode at night', async () => {
    const { engine, bluetooth, timers, logs } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);
    bluetooth.turnOff();
    await settle();
    const failures = () => logs.events().filter((event) => event === 'device.connectionFailed').length;
    const failuresWhenTurnedOff = failures();

    timers.advance(60_000);
    await settle();

    expect(failures()).toBe(failuresWhenTurnedOff);
  });
});
