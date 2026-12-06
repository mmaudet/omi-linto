import { useEffect, useRef } from 'react';
import { AccessibilityInfo } from 'react-native';

import { useEngineState } from '@/ui/engine';
import { useStrings } from '@/ui/strings';

/**
 * Has the screen reader announce each time the user Pauses or resumes, whether from the app, the notification or the
 * Device's button, and whatever screen is open; and when the phone could not turn the Device's microphone down for the
 * Pause. Shows nothing.
 */
export function PauseAnnouncer() {
  const paused = useEngineState((state) => state.paused);
  const micNotTurnedDown = useEngineState((state) => state.micNotTurnedDown);
  const strings = useStrings().pause;
  const pausedAnnounced = useRef(paused);
  const micAnnounced = useRef(micNotTurnedDown);

  useEffect(() => {
    if (pausedAnnounced.current === paused) return;
    pausedAnnounced.current = paused;
    AccessibilityInfo.announceForAccessibility(paused ? strings.pausedAnnouncement : strings.resumedAnnouncement);
  }, [paused, strings]);

  useEffect(() => {
    if (micAnnounced.current === micNotTurnedDown) return;
    micAnnounced.current = micNotTurnedDown;
    if (micNotTurnedDown) AccessibilityInfo.announceForAccessibility(strings.micNotTurnedDown);
  }, [micNotTurnedDown, strings]);

  return null;
}
