import type { BackgroundRuntime, CaptureState } from '@/engine';
import { currentStrings } from '@/ui/strings';

import { keepRunning, onPauseButton } from '../../modules/background';

/** What the persistent notification says for `capture`: during a Pause, what the Pause card says. */
function contentOf(capture: CaptureState): { title: string; text: string } {
  const strings = currentStrings();
  switch (capture) {
    case 'connected':
    case 'disconnected':
      return strings.capture[capture];
    case 'paused':
      return { title: strings.pause.paused, text: strings.pause.explanation };
    case 'pausedMicNotTurnedDown':
      return { title: strings.pause.paused, text: strings.pause.micNotTurnedDown };
  }
}

/**
 * The background runtime on Android: a foreground service of the connectedDevice type keeps the app's process
 * running, with its notification and its button to Pause or resume, through the app's background module
 * (modules/background).
 */
export const captureService: BackgroundRuntime = {
  async keepRunning(capture) {
    const strings = currentStrings();
    const paused = capture === 'paused' || capture === 'pausedMicNotTurnedDown';
    keepRunning({
      channelName: strings.capture.channel,
      ...contentOf(capture),
      button: paused ? strings.pause.resume : strings.pause.pause,
    });
  },
  onPauseButton,
};
