package io.github.mmaudet.omilinto.background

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

  internal fun toContent() = Content(channelName, title, text)
}

/**
 * What the engine needs from Android to go on while the app is closed: the foreground service that shows the
 * Capture state, notifications, and timers that run with the screen off.
 */
class BackgroundModule : Module() {
  private var timers: WakefulTimers? = null

  override fun definition() = ModuleDefinition {
    Name("OmiLintoBackground")

    Events("onTimer")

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

    OnDestroy {
      timers?.close()
      timers = null
    }
  }

  private fun context(): Context = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  @Synchronized
  private fun timers(): WakefulTimers =
    timers ?: WakefulTimers(context()) { id -> sendEvent("onTimer", mapOf("id" to id)) }.also { timers = it }
}
