package io.github.mmaudet.omilinto.background

import android.content.Context
import expo.modules.kotlin.Promise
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
 * Capture state, with its button to Pause or resume, notifications, timers that run with the screen off, what
 * Android recorded each time it ended the app's process, the Device's association with the app, and what Android
 * reports of the Device's presence.
 */
class BackgroundModule : Module() {
  private var timers: WakefulTimers? = null
  private val pauseButtonPressed: () -> Unit = { sendEvent("onPauseButton") }
  private val devicePresenceReported: () -> Unit = { sendEvent("onDevicePresence") }

  override fun definition() = ModuleDefinition {
    Name("OmiLintoBackground")

    Events("onTimer", "onPauseButton", "onDevicePresence")

    OnCreate {
      PauseButtonReceiver.listener = pauseButtonPressed
      DevicePresence.listener = devicePresenceReported
    }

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

    AsyncFunction("recordedExits") { AppExits.recorded(context()) }

    AsyncFunction("observeDevicePresence") { DevicePresence.observe(context()) }

    // On the JavaScript thread, so that JavaScript gets the reports in the order Android made them.
    Function("takeDevicePresence") { DevicePresence.take(context()) }

    Function("deviceAssociationAvailable") { DeviceAssociation.available(context()) }

    AsyncFunction("isDeviceAssociated") { address: String -> DeviceAssociation.isAssociated(context(), address) }

    AsyncFunction("associateDevice") { address: String, promise: Promise ->
      val activity = appContext.currentActivity ?: throw Exceptions.MissingActivity()
      if (!DeviceAssociation.available(activity)) {
        throw UnsupportedOperationException("This phone cannot associate a Device with the app")
      }
      DeviceAssociation.associate(
        activity,
        address,
        onEnded = { outcome -> promise.resolve(outcome) },
        onError = { message -> promise.reject("ERR_DEVICE_ASSOCIATION", message, null) },
      )
    }

    OnDestroy {
      timers?.close()
      timers = null
      // A module that JavaScript created again since listens in its place.
      if (PauseButtonReceiver.listener === pauseButtonPressed) PauseButtonReceiver.listener = null
      if (DevicePresence.listener === devicePresenceReported) DevicePresence.listener = null
    }
  }

  private fun context(): Context = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  @Synchronized
  private fun timers(): WakefulTimers =
    timers ?: WakefulTimers(context()) { id -> sendEvent("onTimer", mapOf("id" to id)) }.also { timers = it }
}
