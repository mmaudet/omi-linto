import type { Clock } from '@/engine';

export const systemClock: Clock = {
  now: () => Date.now(),
};
