import type { BackgroundRuntime } from '@/engine';
import { currentStrings } from '@/ui/strings';

import { keepRunning, onPauseButton } from '../../modules/background';

/**
 * The background runtime on Android: a foreground service of the connectedDevice type keeps the app's process
 * running, with its notification and its button to Pause or resume, through the app's background module
 * (modules/background).
 */
export const captureService: BackgroundRuntime = {
  async keepRunning(capture) {
    const strings = currentStrings().capture;
    keepRunning({
      channelName: strings.channel,
      ...strings[capture],
      button: capture === 'connected' || capture === 'disconnected' ? strings.pause : strings.resume,
    });
  },
  onPauseButton,
};
