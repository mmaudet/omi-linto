import type { KeepAwake, Timers } from '@/engine';

/** How long each native timer of the keep-awake waits; it sets another while the engine still keeps the CPU awake. */
const RENEW_MS = 10_000;

/**
 * Keeps the CPU awake on Android through the app's native timers (modules/background), which keep the phone awake
 * while one is pending: one stays pending while the keep-awake is acquired. When the last acquisition is released, the
 * timer is left to fall due rather than cancelled, so that acquisitions which come and go with each of the Device's
 * notifications cost no call into the native module. The phone may then sleep up to RENEW_MS later, plus the 5 s that
 * the native timers keep it awake after their last.
 */
export function createTimerKeepAwake(timers: Timers): KeepAwake {
  let acquisitions = 0;
  let timerPending = false;

  function setTimer() {
    timerPending = true;
    timers.after(RENEW_MS, () => {
      timerPending = false;
      if (acquisitions > 0) setTimer();
    });
  }

  return {
    acquire() {
      acquisitions += 1;
      if (!timerPending) setTimer();
      let acquired = true;
      return () => {
        if (!acquired) return;
        acquired = false;
        acquisitions -= 1;
      };
    },
  };
}
