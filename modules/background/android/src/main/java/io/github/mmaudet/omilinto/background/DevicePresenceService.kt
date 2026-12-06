package io.github.mmaudet.omilinto.background

import android.companion.CompanionDeviceService
import android.companion.DevicePresenceEvent
import android.os.Build
import androidx.annotation.RequiresApi

/**
 * The service Android binds when a Device associated with the app comes in range or connects, once the app has asked
 * it to report the Device's presence: Android starts the app's process for it if it is not running. It keeps each
 * change of the Device's presence that Android reports, for the engine to write to the log, and starts Capture when
 * the Device comes in range while the app does not run.
 */
class DevicePresenceService : CompanionDeviceService() {
  @RequiresApi(Build.VERSION_CODES.BAKLAVA)
  override fun onDevicePresenceEvent(event: DevicePresenceEvent) {
    val at = System.currentTimeMillis()
    val change =
      when (event.event) {
        DevicePresenceEvent.EVENT_BLE_APPEARED -> "appeared"
        DevicePresenceEvent.EVENT_BLE_DISAPPEARED -> "disappeared"
        DevicePresenceEvent.EVENT_BT_CONNECTED -> "connected"
        DevicePresenceEvent.EVENT_BT_DISCONNECTED -> "disconnected"
        // The app has no self-managed association, and the removal of an association is not a change of presence.
        else -> return
      }
    // Kept once Capture tried to start, to say why it could not: the service, and the engine it starts, which logs the
    // report, run only after this method returns, on the same main thread.
    val captureNotStarted = if (change == "appeared") CaptureService.startForDevice(this) else null
    DevicePresence.keep(this, at, change, captureNotStarted)
  }
}
