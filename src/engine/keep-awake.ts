/**
 * The keep-awake port: keeps the phone's CPU awake while the engine has audio to process. On battery with the screen
 * off, the phone otherwise sleeps between the Device's notifications, which wake it only for a moment each, and the
 * engine falls further behind the audio the longer the Device sends it.
 */
export interface KeepAwake {
  /**
   * Keeps the CPU awake until the returned function is called. Acquisitions may overlap: the CPU may sleep once all
   * are released.
   */
  acquire(): () => void;
}
