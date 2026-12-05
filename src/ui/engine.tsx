import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';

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
 * without end.
 */
export function useEngineState<T>(select: (state: EngineState) => T): T {
  const engine = useEngine();
  return useSyncExternalStore(engine.subscribe, () => select(engine.getState()));
}
