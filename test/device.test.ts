import { describe, expect, it } from 'vitest';

import { createTestEngine, scanAndPair, settle } from './harness';

describe('Device', () => {
  it('lists a nearby Device while scanning', async () => {
    const { engine, bluetooth } = await createTestEngine();
    const device = bluetooth.addDevice({ name: 'Omi' });

    await engine.commands.startScan();
    await settle();

    expect(engine.getState().device).toMatchObject({
      scanning: true,
      nearby: [{ id: device.id, name: 'Omi' }],
    });
  });

  it('does not list Bluetooth peripherals that are not a Device', async () => {
    const { engine, bluetooth } = await createTestEngine();
    bluetooth.addOtherPeripheral({ name: 'Earbuds', serviceUuids: ['0000fe2c-0000-1000-8000-00805f9b34fb'] });
    bluetooth.addOtherPeripheral({ name: 'Omi', serviceUuids: [] });
    const device = bluetooth.addDevice();

    await engine.commands.startScan();
    await settle();

    expect(engine.getState().device.nearby.map((nearby) => nearby.id)).toEqual([device.id]);
  });

  it('lists the closest Device first', async () => {
    const { engine, bluetooth } = await createTestEngine();
    const far = bluetooth.addDevice({ rssi: -85 });
    const close = bluetooth.addDevice({ rssi: -45 });

    await engine.commands.startScan();
    await settle();

    expect(engine.getState().device.nearby.map((nearby) => nearby.id)).toEqual([close.id, far.id]);
  });

  it('connects the Device the user pairs, and stops scanning', async () => {
    const { engine, bluetooth } = await createTestEngine();
    const device = bluetooth.addDevice({ name: 'Omi' });
    await engine.commands.startScan();
    await settle();

    await engine.commands.pair(device.id);

    expect(engine.getState().device).toMatchObject({
      scanning: false,
      paired: { id: device.id, name: 'Omi' },
      connection: 'connected',
    });
  });

  it('shows the battery level of the connected Device', async () => {
    const { engine, bluetooth } = await createTestEngine();
    const device = bluetooth.addDevice({ batteryLevel: 76 });

    await scanAndPair(engine, device);

    expect(engine.getState().device.batteryLevel).toBe(76);
  });

  it('keeps the battery level current while the Device is connected', async () => {
    const { engine, bluetooth } = await createTestEngine();
    const device = bluetooth.addDevice({ batteryLevel: 76 });
    await scanAndPair(engine, device);

    device.setBatteryLevel(42);
    await settle();

    expect(engine.getState().device.batteryLevel).toBe(42);
  });

  it('stays connected when the battery level cannot be read', async () => {
    const { engine, bluetooth } = await createTestEngine();
    const device = bluetooth.addDevice({ batteryLevel: 76 });
    device.failNextBatteryRead();

    await scanAndPair(engine, device);

    expect(engine.getState().device).toMatchObject({ connection: 'connected', batteryLevel: null });
  });

  it('shows the Device disconnected once it is switched off', async () => {
    const { engine, bluetooth } = await createTestEngine();
    const device = bluetooth.addDevice({ name: 'Omi', batteryLevel: 76 });
    await scanAndPair(engine, device);

    device.switchOff();
    await settle();

    expect(engine.getState().device).toMatchObject({
      paired: { id: device.id, name: 'Omi' },
      connection: 'disconnected',
      batteryLevel: null,
    });
  });

  it('no longer offers the Devices found once the user pairs one', async () => {
    const { engine, bluetooth } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);

    device.switchOff();
    await settle();

    expect(engine.getState().device.nearby).toEqual([]);
  });

  it('reports a failed connection when the Device cannot be reached', async () => {
    const { engine, bluetooth } = await createTestEngine();
    const device = bluetooth.addDevice();
    await engine.commands.startScan();
    await settle();
    device.switchOff();

    await engine.commands.pair(device.id);

    expect(engine.getState().device).toMatchObject({ connection: 'disconnected', problem: 'connectionFailed' });
  });

  it('connects once when the user taps pair twice', async () => {
    const { engine, bluetooth } = await createTestEngine();
    const device = bluetooth.addDevice();
    await engine.commands.startScan();
    await settle();

    await Promise.all([engine.commands.pair(device.id), engine.commands.pair(device.id)]);
    await settle();

    expect(engine.getState().device).toMatchObject({ connection: 'connected', problem: null });
  });

  it('does not search for a Device while one is connected', async () => {
    const { engine, bluetooth } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);

    await engine.commands.startScan();
    await settle();

    expect(engine.getState().device.scanning).toBe(false);
  });

  it('stops scanning by itself after 30 seconds', async () => {
    const { engine, timers } = await createTestEngine();
    await engine.commands.startScan();

    timers.advance(29_999);
    expect(engine.getState().device.scanning).toBe(true);
    timers.advance(1);
    expect(engine.getState().device.scanning).toBe(false);
  });

  it('reports that no Device was found when a search ends empty', async () => {
    const { engine, timers } = await createTestEngine();
    await engine.commands.startScan();
    await settle();

    timers.advance(30_000);

    expect(engine.getState().device).toMatchObject({ scanning: false, problem: 'noDeviceFound' });
  });

  it('keeps the Devices found on offer when the search ends', async () => {
    const { engine, bluetooth, timers } = await createTestEngine();
    const device = bluetooth.addDevice();
    await engine.commands.startScan();
    await settle();

    timers.advance(30_000);

    expect(engine.getState().device).toMatchObject({ scanning: false, nearby: [{ id: device.id }], problem: null });
  });

  it('does not scan before the user allows Bluetooth access', async () => {
    const { engine, bluetooth } = await createTestEngine({ bluetoothAccess: 'notAsked' });
    bluetooth.addDevice();

    await engine.commands.startScan();
    await settle();

    expect(engine.getState().device).toMatchObject({ bluetoothAccess: 'notGranted', scanning: false, nearby: [] });
  });

  it('asks the user for Bluetooth access, then scans', async () => {
    const { engine, bluetooth } = await createTestEngine({ bluetoothAccess: 'notAsked' });
    const device = bluetooth.addDevice();
    bluetooth.permission.userWillAnswer('allow');

    await engine.commands.requestBluetoothAccess();
    await engine.commands.startScan();
    await settle();

    expect(engine.getState().device).toMatchObject({
      bluetoothAccess: 'granted',
      scanning: true,
      nearby: [{ id: device.id }],
    });
  });

  it('asks again after a first refusal, and is blocked after a second', async () => {
    const { engine, bluetooth } = await createTestEngine({ bluetoothAccess: 'notAsked' });
    bluetooth.permission.userWillAnswer('deny');

    await engine.commands.requestBluetoothAccess();
    expect(engine.getState().device.bluetoothAccess).toBe('notGranted');

    await engine.commands.requestBluetoothAccess();
    expect(engine.getState().device.bluetoothAccess).toBe('blocked');
  });

  it('notices Bluetooth access the user allows later in the phone settings', async () => {
    const { engine, bluetooth } = await createTestEngine({ bluetoothAccess: 'blocked' });
    bluetooth.permission.allowInSettings();

    await engine.commands.checkBluetoothAccess();

    expect(engine.getState().device.bluetoothAccess).toBe('granted');
  });

  it('does not scan while Bluetooth is off', async () => {
    const { engine, bluetooth } = await createTestEngine();
    bluetooth.addDevice();
    bluetooth.turnOff();
    await settle();

    await engine.commands.startScan();
    await settle();

    expect(engine.getState().device).toMatchObject({ bluetooth: 'off', scanning: false, nearby: [] });
  });

  it('stops scanning when the user turns Bluetooth off', async () => {
    const { engine, bluetooth } = await createTestEngine();
    await engine.commands.startScan();

    bluetooth.turnOff();
    await settle();

    expect(engine.getState().device.scanning).toBe(false);
  });

  it('reports a scan the phone could not start', async () => {
    const { engine, bluetooth } = await createTestEngine();
    bluetooth.addDevice();
    bluetooth.failNextScan();

    await engine.commands.startScan();
    await settle();

    expect(engine.getState().device).toMatchObject({ scanning: false, problem: 'scanFailed' });
  });

  it('records in the log the Device connecting and disconnecting', async () => {
    const { engine, bluetooth, logs } = await createTestEngine();
    const device = bluetooth.addDevice();
    await scanAndPair(engine, device);

    device.switchOff();
    await settle();

    expect(logs.events()).toEqual(expect.arrayContaining(['device.connected', 'device.disconnected']));
  });

  it('records in the log why the Device could not be reached', async () => {
    const { engine, bluetooth, logs } = await createTestEngine();
    const device = bluetooth.addDevice();
    await engine.commands.startScan();
    await settle();
    device.switchOff();

    await engine.commands.pair(device.id);

    expect(logs.entries).toContainEqual({
      level: 'warn',
      event: 'device.connectionFailed',
      details: { reason: 'The Device does not answer' },
    });
  });

  it('records in the log why a scan failed', async () => {
    const { engine, bluetooth, logs } = await createTestEngine();
    bluetooth.failNextScan();

    await engine.commands.startScan();
    await settle();

    expect(logs.entries).toContainEqual({
      level: 'warn',
      event: 'device.scanFailed',
      details: { reason: 'Scan start failed' },
    });
  });
});
