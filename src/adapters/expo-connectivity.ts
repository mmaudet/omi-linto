import { addNetworkStateListener, getNetworkStateAsync, type NetworkState } from 'expo-network';

import type { Connectivity } from '@/engine';

/** Whether the phone reaches the internet, as Android says: a network that Android has not validated does not. */
function reachable(state: NetworkState): boolean {
  return state.isConnected === true && state.isInternetReachable !== false;
}

/** The phone's connectivity, through expo-network. */
export const expoConnectivity: Connectivity = {
  async online() {
    return reachable(await getNetworkStateAsync());
  },
  subscribe(listener) {
    const subscription = addNetworkStateListener((state) => listener(reachable(state)));
    return () => subscription.remove();
  },
};
