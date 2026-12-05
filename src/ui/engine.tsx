import { createContext, useCallback, useContext, useSyncExternalStore, type ReactNode } from 'react';
import { AppState } from 'react-native';

import type { Engine, EngineState } from '@/engine';

const EngineContext = createContext<Engine | null>(null);

export function EngineProvider({ engine, children }: { engine: Engine; children: ReactNode }) {
  return <EngineContext value={engine}>{children}</EngineContext>;
}

export function useEngine(): Engine {
  const engine = useContext(EngineContext);
  if (!engine) throw new Error('useEngine needs an EngineProvider above it');
  return engine;
}

/**
 * The part of the engine's state that `select` picks, re-rendering the screen only when that part changes: the engine
 * keeps as they were the parts it does not change. `select` returns a part as the state holds it, never a new object:
 * React compares what it returns with what it returned last, and a new object each time would render the screen again
 * without end. While the app is hidden, the screen does not render: it reads the state again when the app comes back.
 */
export function useEngineState<T>(select: (state: EngineState) => T): T {
  const engine = useEngine();
  const subscribe = useCallback((listener: () => void) => subscribeWhileShown(engine, listener), [engine]);
  return useSyncExternalStore(subscribe, () => select(engine.getState()));
}

/**
 * Tells `listener` of the engine's changes while the app is shown, and, once the app comes back, of those it missed:
 * while the app is hidden, nobody sees what React renders, yet rendering takes the JavaScript thread from the audio
 * (#49).
 */
function subscribeWhileShown(engine: Engine, listener: () => void): () => void {
  let missed = false;
  const stopEngine = engine.subscribe(() => {
    if (AppState.currentState === 'active') listener();
    else missed = true;
  });
  const subscription = AppState.addEventListener('change', (state) => {
    if (state !== 'active' || !missed) return;
    missed = false;
    listener();
  });
  return () => {
    stopEngine();
    subscription.remove();
  };
}
