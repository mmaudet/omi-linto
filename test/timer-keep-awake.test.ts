import { describe, expect, it } from 'vitest';

import { createTimerKeepAwake } from '../src/adapters/timer-keep-awake';
import { ManualTimers } from './fakes/manual-timers';
import { NativeTimers } from './fakes/native-timers';

/** How long each of the keep-awake's native timers waits before the keep-awake sets another, if still acquired. */
const RENEW_MS = 10_000;

/** The keep-awake as the app builds it on Android, over native timers that the test's clock drives. */
function keepAwakeOnAndroid() {
  const timers = new ManualTimers();
  const native = new NativeTimers(timers);
  return { timers, native, keepAwake: createTimerKeepAwake(native) };
}

describe('Keeping the phone awake on Android', () => {
  it('keeps a native timer pending for as long as the engine keeps the CPU awake', () => {
    const { timers, native, keepAwake } = keepAwakeOnAndroid();

    keepAwake.acquire();
    timers.advance(10 * 60_000);

    expect(native.cpuAwake).toBe(true);
  });

  it('lets the CPU sleep once the last acquisition is released and its timer has fallen due', () => {
    const { timers, native, keepAwake } = keepAwakeOnAndroid();
    const releaseFirst = keepAwake.acquire();
    const releaseSecond = keepAwake.acquire();
    timers.advance(30_000);

    releaseFirst();
    timers.advance(RENEW_MS);
    const awakeWithOneAcquisition = native.cpuAwake;
    releaseSecond();
    timers.advance(RENEW_MS);

    expect(awakeWithOneAcquisition).toBe(true);
    expect(native.cpuAwake).toBe(false);
  });

  it("sets one native timer for acquisitions that come and go with each of the Device's notifications", () => {
    const { timers, native, keepAwake } = keepAwakeOnAndroid();

    // A notification every 40 ms for 5 s, which Capture takes in 20 ms.
    for (let notification = 0; notification < 125; notification++) {
      const release = keepAwake.acquire();
      timers.advance(20);
      release();
      timers.advance(20);
    }

    expect(native.timersSet).toBe(1);
  });

  it('ignores a release called twice', () => {
    const { timers, native, keepAwake } = keepAwakeOnAndroid();
    const releaseFirst = keepAwake.acquire();
    keepAwake.acquire();

    releaseFirst();
    releaseFirst();
    timers.advance(RENEW_MS);

    expect(native.cpuAwake).toBe(true);
  });
});
