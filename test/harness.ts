import { createEngine, type Engine } from '../src/engine';
import { FakeBluetooth, type FakeAccess } from './fakes/fake-bluetooth';
import type { FakeDevice } from './fakes/fake-device';
import { ManualTimers } from './fakes/manual-timers';
import { MemoryLogger } from './fakes/memory-logger';

export interface TestEngineOptions {
  /** Where the app stands with the phone's Bluetooth permissions when it starts; granted by default. */
  readonly bluetoothAccess?: FakeAccess;
}

/**
 * Builds and starts a whole engine with test adapters, the way the app does with platform adapters.
 * Tests drive it through its commands and read its state; the fakes stand for the outside world.
 */
export async function createTestEngine(options: TestEngineOptions = {}) {
  const bluetooth = new FakeBluetooth({ access: options.bluetoothAccess ?? 'granted' });
  const timers = new ManualTimers();
  const logs = new MemoryLogger();
  const engine = createEngine({ deviceLink: bluetooth, timers, logger: logs });
  await engine.start();
  return { engine, bluetooth, timers, logs };
}

/** Lets every pending Bluetooth event and promise run. The fakes never use timers, so one macrotask turn is enough. */
export function settle(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/** What the user does on the Device screen: scan, then pair the Device found. */
export async function scanAndPair(engine: Engine, device: FakeDevice): Promise<void> {
  await engine.commands.startScan();
  await settle();
  await engine.commands.pair(device.id);
  await settle();
}
