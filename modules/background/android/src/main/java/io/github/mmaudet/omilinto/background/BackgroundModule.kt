package io.github.mmaudet.omilinto.background

import android.app.ActivityManager
import android.content.Context
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

/** A notification's content as JavaScript sends it. */
class NotificationContentRecord : Record {
  @Field
  val channelName: String = ""

  @Field
  val title: String = ""

  @Field
  val text: String = ""

  /** The label of the persistent notification's button to Pause or resume; empty for the notices, which have none. */
  @Field
  val button: String = ""

  internal fun toContent() = Content(channelName, title, text, button)
}

/**
 * What the engine needs from Android to go on while the app is closed: the foreground service that shows the
 * Capture state, with its button to Pause or resume, notifications, timers that run with the screen off, and what
 * Android recorded each time it ended the app's process.
 */
class BackgroundModule : Module() {
  private var timers: WakefulTimers? = null
  private val pauseButtonPressed: () -> Unit = { sendEvent("onPauseButton") }

  override fun definition() = ModuleDefinition {
    Name("OmiLintoBackground")

    Events("onTimer", "onPauseButton")

    OnCreate { PauseButtonReceiver.listener = pauseButtonPressed }

    Function("keepRunning") { content: NotificationContentRecord ->
      CaptureService.keepRunning(context(), content.toContent())
    }

    Function("showNotice") { content: NotificationContentRecord ->
      val context = context()
      AppNotifications.manager(context)
        .notify(AppNotifications.NOTICE_ID, AppNotifications.notice(context, content.toContent()))
    }

    Function("notificationsEnabled") { AppNotifications.manager(context()).areNotificationsEnabled() }

    Function("schedule") { id: Int, delayMs: Double -> timers().schedule(id, delayMs.toLong().coerceAtLeast(0)) }

    Function("cancel") { id: Int -> timers?.cancel(id) }

    AsyncFunction("recordedExits") { recordedExits(context()) }

    OnDestroy {
      timers?.close()
      timers = null
      // A module that JavaScript created again since listens in its place.
      if (PauseButtonReceiver.listener === pauseButtonPressed) PauseButtonReceiver.listener = null
    }
  }

  private fun context(): Context = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  /**
   * The ends of the app's process that Android recorded, the most recent first, as JavaScript reads them. The
   * longs go as doubles, which hold them exactly.
   */
  private fun recordedExits(context: Context) =
    context.getSystemService(ActivityManager::class.java)
      .getHistoricalProcessExitReasons(context.packageName, 0, 0)
      .map { exit ->
        mapOf(
          "at" to exit.timestamp.toDouble(),
          "reason" to exit.reason,
          "status" to exit.status,
          "importance" to exit.importance,
          "pssKb" to exit.pss.toDouble(),
          "rssKb" to exit.rss.toDouble(),
          "description" to exit.description,
        )
      }

  @Synchronized
  private fun timers(): WakefulTimers =
    timers ?: WakefulTimers(context()) { id -> sendEvent("onTimer", mapOf("id" to id)) }.also { timers = it }
}
