package io.github.mmaudet.omilinto.background

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder
import com.facebook.react.ReactApplication

/**
 * Keeps the app's process running while the app is closed and the screen is off, so that Capture goes on: a
 * foreground service of the connectedDevice type, with the persistent notification that shows the Capture state.
 * When Android ends the app's process, it starts the service again, and the service starts the app's JavaScript,
 * which starts the engine.
 */
class CaptureService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    // keepRunning starts the service with what its notification says. Android starts it again without an intent after
    // it ends the app's process: the notification then says what it said last. Started either way, the service must
    // run in the foreground: Android ends the app if it stops before.
    val content = if (intent != null) contentOf(intent) else lastContent(this)
    startForeground(
      AppNotifications.CAPTURE_ID,
      AppNotifications.capture(this, content),
      ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE,
    )
    running = true
    // After Android ended the app's process, React Native starts without a screen: the app's JavaScript starts the
    // engine as it loads, and the engine connects to the Device again.
    if (intent == null) (application as? ReactApplication)?.reactHost?.start()
    // Android starts the service again after it ends the app's process, unless the user force-stops the app.
    return START_STICKY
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

    /** The preferences file that keeps what the notification says, for the service's restart by Android. */
    private const val LAST_CONTENT = "captureNotification"

    @Volatile
    private var running = false

    /** Starts the service, or shows `content` in its notification if it runs already. */
    internal fun keepRunning(context: Context, content: Content) {
      keep(context, content)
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

    /** Keeps what the notification says, so that it says it again when Android starts the service again. */
    private fun keep(context: Context, content: Content) {
      context.getSharedPreferences(LAST_CONTENT, Context.MODE_PRIVATE).edit()
        .putString(CHANNEL_NAME, content.channelName)
        .putString(TITLE, content.title)
        .putString(TEXT, content.text)
        .putString(BUTTON, content.button)
        .apply()
    }

    private fun lastContent(context: Context): Content {
      val kept = context.getSharedPreferences(LAST_CONTENT, Context.MODE_PRIVATE)
      return Content(
        kept.getString(CHANNEL_NAME, null).orEmpty(),
        kept.getString(TITLE, null).orEmpty(),
        kept.getString(TEXT, null).orEmpty(),
        kept.getString(BUTTON, null).orEmpty(),
      )
    }
  }
}
