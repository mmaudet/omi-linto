import type { Timers } from '@/engine';

import { cancelTimer, onTimer, scheduleTimer } from '../../modules/background';

/**
 * Timers on Android that run while the app is in the background with the screen off, through the app's background
 * module (modules/background): React Native pauses JavaScript timers in the background, which would hold back the
 * close of a Conversation until the user opens the app.
 */
export function createWakefulTimers(): Timers {
  const callbacks = new Map<number, () => void>();
  let nextId = 1;
  onTimer((id) => {
    const callback = callbacks.get(id);
    if (!callback) return;
    callbacks.delete(id);
    callback();
  });
  return {
    after(ms, callback) {
      const id = nextId++;
      callbacks.set(id, callback);
      scheduleTimer(id, ms);
      return () => {
        if (callbacks.delete(id)) cancelTimer(id);
      };
    },
  };
}
