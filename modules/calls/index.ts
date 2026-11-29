import { NativeModule, requireNativeModule } from 'expo';

/** Whether a phone call goes on, from `at`, in milliseconds since the Unix epoch. */
export interface CallState {
  readonly inCall: boolean;
  readonly at: number;
}

// A type rather than an interface, so that it fits the index signature of the native module's events map.
type CallsEvents = {
  onCallState(event: CallState): void;
};

declare class OmiLintoCalls extends NativeModule<CallsEvents> {
  watch(): void;
  unwatch(): void;
}

const native = requireNativeModule<OmiLintoCalls>('OmiLintoCalls');

/**
 * Calls `listener` with whether a phone call goes on, at once, then at each change; the returned function stops
 * watching. Throws without the Phone permission.
 */
export function watchCalls(listener: (state: CallState) => void): () => void {
  // Listening first, so as not to miss the state that watching tells at once.
  const subscription = native.addListener('onCallState', listener);
  try {
    native.watch();
  } catch (error) {
    subscription.remove();
    throw error;
  }
  return () => {
    subscription.remove();
    native.unwatch();
  };
}
