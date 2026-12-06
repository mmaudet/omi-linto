import { describe, expect, it } from 'vitest';

import { FakeAppExits } from './fakes/fake-app-exits';
import { createTestEngine, scanAndPair } from './harness';

/**
 * A kill like the owner's on the night of 5 to 6 December 2026, as Android recorded it: reason 2, which
 * ApplicationExitInfo names REASON_SIGNALED, signal 9 (SIGKILL), importance 125 (a foreground service).
 */
const NIGHT_KILL = {
  at: Date.parse('2026-12-05T22:06:11.000Z'),
  reason: 2,
  status: 9,
  importance: 125,
  pssKb: 151_000,
  rssKb: 194_000,
  description: null,
};

describe('Exits of the app', () => {
  it('logs, as the app starts, each exit Android recorded: its time, reason, status, importance, memory and description', async () => {
    const appExits = new FakeAppExits();
    appExits.record(NIGHT_KILL);

    const { logs } = await createTestEngine({ appExits });

    expect(logs.entries).toContainEqual({
      level: 'info',
      event: 'app.exited',
      details: {
        exitedAt: '2026-12-05T22:06:11.000Z',
        reason: 'SIGNALED',
        status: 9,
        importance: 125,
        pssKb: 151_000,
        rssKb: 194_000,
        description: null,
      },
    });
  });

  it('logs the exits since the last start in the order they happened', async () => {
    const appExits = new FakeAppExits();
    appExits.record(NIGHT_KILL);
    appExits.record({ ...NIGHT_KILL, at: Date.parse('2026-12-06T01:40:52.000Z') });

    const { logs } = await createTestEngine({ appExits });

    const logged = logs.entries.filter((entry) => entry.event === 'app.exited');
    expect(logged.map((entry) => entry.details?.exitedAt)).toEqual([
      '2026-12-05T22:06:11.000Z',
      '2026-12-06T01:40:52.000Z',
    ]);
  });

  it('opens the log of a start with the exits, before the Device reconnects', async () => {
    const appExits = new FakeAppExits();
    const before = await createTestEngine({ appExits });
    await scanAndPair(before.engine, before.bluetooth.addDevice());
    appExits.record(NIGHT_KILL);

    const { logs } = await before.restart();

    expect(logs.events()[0]).toBe('app.exited');
  });

  it('starts all the same when Android cannot tell the exits, and the log says so', async () => {
    const appExits = new FakeAppExits();
    appExits.failNextRead();

    const { engine, bluetooth, logs } = await createTestEngine({ appExits });
    await scanAndPair(engine, bluetooth.addDevice());

    expect(engine.getState().device.connection).toBe('connected');
    expect(logs.events()).toContain('app.exitsLogFailed');
  });

  it('leaves the exits to the next start when the phone’s storage is full, and logs each once', async () => {
    const appExits = new FakeAppExits();
    const before = await createTestEngine({ appExits });
    appExits.record(NIGHT_KILL);
    before.database.fillUp();

    const full = await before.restart();
    full.database.makeRoom();
    const after = await full.restart();

    expect(full.logs.events()).toContain('app.exitsLogFailed');
    const logged = [...full.logs.entries, ...after.logs.entries].filter((entry) => entry.event === 'app.exited');
    expect(logged).toHaveLength(1);
  });

  it('logs at the next start only the exits Android recorded since', async () => {
    const appExits = new FakeAppExits();
    appExits.record(NIGHT_KILL);
    const before = await createTestEngine({ appExits });
    // Reason 3, which ApplicationExitInfo names REASON_LOW_MEMORY.
    appExits.record({ ...NIGHT_KILL, at: Date.parse('2026-12-06T22:04:09.000Z'), reason: 3 });

    const { logs } = await before.restart();

    expect(logs.entries.filter((entry) => entry.event === 'app.exited')).toEqual([
      expect.objectContaining({
        details: expect.objectContaining({ exitedAt: '2026-12-06T22:04:09.000Z', reason: 'LOW_MEMORY' }),
      }),
    ]);
  });
});
