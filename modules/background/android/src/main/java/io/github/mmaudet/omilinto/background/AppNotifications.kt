package io.github.mmaudet.omilinto.background

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon

/**
 * What a notification says, and the name of its channel, all in the user's language; and the label of the button to
 * Pause or resume, which only the persistent notification has.
 */
internal data class Content(val channelName: String, val title: String, val text: String, val button: String = "")

/** The app's notification channels, and the notifications it shows on them. */
internal object AppNotifications {
  /** The persistent notification of the foreground service, which shows the Capture state. */
  const val CAPTURE_ID = 1

  /** The latest notice about the Device; the next one replaces it. */
  const val NOTICE_ID = 2

  private const val CAPTURE_CHANNEL = "capture"
  private const val NOTICE_CHANNEL = "notices"

  fun capture(context: Context, content: Content): Notification {
    // Low importance: the notification stays in the shade, without a sound or a pop-up.
    createChannel(context, CAPTURE_CHANNEL, content.channelName, NotificationManager.IMPORTANCE_LOW)
    val builder = builder(context, CAPTURE_CHANNEL, content)
      .setOngoing(true)
      .setShowWhen(false)
      .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
    if (content.button.isNotEmpty()) builder.addAction(pauseButton(context, content.button))
    return builder.build()
  }

  fun notice(context: Context, content: Content): Notification {
    createChannel(context, NOTICE_CHANNEL, content.channelName, NotificationManager.IMPORTANCE_DEFAULT)
    return builder(context, NOTICE_CHANNEL, content).setAutoCancel(true).build()
  }

  fun manager(context: Context): NotificationManager = context.getSystemService(NotificationManager::class.java)

  private fun builder(context: Context, channel: String, content: Content): Notification.Builder =
    Notification.Builder(context, channel)
      .setSmallIcon(R.drawable.omilinto_capture)
      .setContentTitle(content.title)
      .setContentText(content.text)
      .setContentIntent(openApp(context))

  /** Creates the channel, or renames it after the phone's language changed; Android keeps the user's choices. */
  private fun createChannel(context: Context, id: String, name: String, importance: Int) {
    manager(context).createNotificationChannel(NotificationChannel(id, name, importance))
  }

  /** The button to Pause or resume: it tells the app's own receiver, and opens nothing. */
  private fun pauseButton(context: Context, label: String): Notification.Action {
    val intent = Intent(context, PauseButtonReceiver::class.java)
    val pressed = PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE)
    return Notification.Action.Builder(Icon.createWithResource(context, R.drawable.omilinto_capture), label, pressed)
      .build()
  }

  private fun openApp(context: Context): PendingIntent? {
    val intent = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
    return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE)
  }
}
