package io.github.mmaudet.omilinto.background

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder

/**
 * Keeps the app's process running while the app is closed and the screen is off, so that Capture goes on: a
 * foreground service of the connectedDevice type, with the persistent notification that shows the Capture state.
 */
class CaptureService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    // Only keepRunning starts the service, with what its notification says. Once started that way, the service must
    // run in the foreground: Android ends the app if it stops before.
    val content = contentOf(checkNotNull(intent))
    startForeground(
      AppNotifications.CAPTURE_ID,
      AppNotifications.capture(this, content),
      ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE,
    )
    running = true
    // The service belongs to the app's process: when Android ends it, Capture waits for the user to open the app.
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    running = false
    super.onDestroy()
  }

  companion object {
    private const val CHANNEL_NAME = "channelName"
    private const val TITLE = "title"
    private const val TEXT = "text"
    private const val BUTTON = "button"

    @Volatile
    private var running = false

    /** Starts the service, or shows `content` in its notification if it runs already. */
    internal fun keepRunning(context: Context, content: Content) {
      if (running) {
        // Android starts a foreground service only while the user sees the app, but lets it update its notification.
        AppNotifications.manager(context)
          .notify(AppNotifications.CAPTURE_ID, AppNotifications.capture(context, content))
        return
      }
      val intent = Intent(context, CaptureService::class.java)
        .putExtra(CHANNEL_NAME, content.channelName)
        .putExtra(TITLE, content.title)
        .putExtra(TEXT, content.text)
        .putExtra(BUTTON, content.button)
      context.startForegroundService(intent)
    }

    private fun contentOf(intent: Intent) = Content(
      intent.getStringExtra(CHANNEL_NAME).orEmpty(),
      intent.getStringExtra(TITLE).orEmpty(),
      intent.getStringExtra(TEXT).orEmpty(),
      intent.getStringExtra(BUTTON).orEmpty(),
    )
  }
}
