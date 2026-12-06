package io.github.mmaudet.omilinto.background

import android.Manifest
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost

/**
 * Keeps the app's process running while the app is closed and the screen is off, so that Capture goes on: a
 * foreground service of the connectedDevice type, with the persistent notification that shows the Capture state.
 * When Android ends the app's process, it starts the service again; when it reports the Device associated with the
 * app in range while the app does not run, the device presence service starts it. Started without the app's
 * JavaScript, the service starts it: the app's entry, index.ts, starts the engine as it loads.
 */
class CaptureService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val host = reactHost(this)
    // Without the app's JavaScript, Android started the service, again after it ended the app's process, or for the
    // Device in range: the engine, which starts it otherwise, has checked nothing.
    val withoutJavaScript = host.currentReactContext == null
    // Android also ends the app's process when the user takes back the Nearby devices permission, without which the
    // service may not run in the foreground: the service then waits for the engine to start it again.
    if (withoutJavaScript && !mayConnectToDevices(this)) {
      stopSelf()
      return START_NOT_STICKY
    }
    // Started either way, the service must run in the foreground: Android ends the app if it stops before. Its
    // notification says what keepRunning last asked, which Android has written to the disk once the service started.
    startForeground(
      AppNotifications.CAPTURE_ID,
      AppNotifications.capture(this, keptContent(this)),
      ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE,
    )
    running = true
    if (withoutJavaScript) startJavaScript(host)
    // Android starts the service again after it ends the app's process, unless the user force-stops the app.
    return START_STICKY
  }

  override fun onDestroy() {
    running = false
    handler.removeCallbacksAndMessages(null)
    super.onDestroy()
  }

  private val handler = Handler(Looper.getMainLooper())

  /**
   * Starts React Native without a screen: the engine starts as the JavaScript loads, connects to the Device again and
   * updates the notification. Should the JavaScript not run a while later, as with the development build, which loads
   * it from Metro, the service stops rather than show a Capture that does not run.
   */
  private fun startJavaScript(host: ReactHost) {
    host.start()
    handler.postDelayed({ if (host.currentReactContext == null) stopSelf() }, JAVASCRIPT_START_LIMIT_MS)
  }

  companion object {
    /** How long the JavaScript may take to start after Android starts the service again: a few seconds on a Pixel. */
    private const val JAVASCRIPT_START_LIMIT_MS = 30_000L

    /** The preferences file that keeps what the notification says, for the service's restart by Android. */
    private const val CONTENT_FILE = "captureNotification"
    private const val CHANNEL_NAME = "channelName"
    private const val TITLE = "title"
    private const val TEXT = "text"
    private const val BUTTON = "button"

    @Volatile
    private var running = false

    /** Starts the service, or shows `content` in its notification if it runs already. */
    internal fun keepRunning(context: Context, content: Content) {
      keepContent(context, content)
      if (running) {
        // Android starts a foreground service only while the user sees the app, but lets it update its notification.
        AppNotifications.manager(context)
          .notify(AppNotifications.CAPTURE_ID, AppNotifications.capture(context, content))
        return
      }
      context.startForegroundService(Intent(context, CaptureService::class.java))
    }

    /**
     * Starts the service for the Device associated with the app, which Android reports in range: unless it runs
     * already, or the app's JavaScript runs, and with it the engine, which decides whether Capture runs. Returns why it
     * could not start it, or null.
     */
    internal fun startForDevice(context: Context): String? {
      if (running || reactHost(context).currentReactContext != null) return null
      // Started this way, the service must run in the foreground, which it may not without the permission: Android
      // would end the app as the service stops.
      if (!mayConnectToDevices(context)) return "The Nearby devices permission is off"
      return try {
        context.startForegroundService(Intent(context, CaptureService::class.java))
        null
      } catch (refused: IllegalStateException) {
        // Android may refuse a foreground service started from the background: Capture then waits for the app to open.
        "Android did not let it start from the background: ${refused.message}"
      }
    }

    /** Whether the app may connect to Bluetooth devices, which Android asks of a foreground service of this type. */
    private fun mayConnectToDevices(context: Context) =
      context.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED

    private fun reactHost(context: Context): ReactHost =
      checkNotNull((context.applicationContext as ReactApplication).reactHost)

    /** Keeps what the notification says, for the service's start and for its restart by Android. */
    private fun keepContent(context: Context, content: Content) {
      context.getSharedPreferences(CONTENT_FILE, Context.MODE_PRIVATE).edit()
        .putString(CHANNEL_NAME, content.channelName)
        .putString(TITLE, content.title)
        .putString(TEXT, content.text)
        .putString(BUTTON, content.button)
        .apply()
    }

    private fun keptContent(context: Context): Content {
      val preferences = context.getSharedPreferences(CONTENT_FILE, Context.MODE_PRIVATE)
      return Content(
        preferences.getString(CHANNEL_NAME, null).orEmpty(),
        preferences.getString(TITLE, null).orEmpty(),
        preferences.getString(TEXT, null).orEmpty(),
        preferences.getString(BUTTON, null).orEmpty(),
      )
    }
  }
}
