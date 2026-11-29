package io.github.mmaudet.omilinto.calls

import android.content.Context
import android.telephony.TelephonyCallback
import android.telephony.TelephonyManager
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Whether a phone call goes on, from Android's call state, which the Phone permission (READ_PHONE_STATE) lets the app
 * read. The call state says nothing else of a call: neither its number nor its contact.
 */
class CallsModule : Module() {
  private var watching: Watching? = null

  override fun definition() = ModuleDefinition {
    Name("OmiLintoCalls")

    Events("onCallState")

    Function("watch") { watch() }

    Function("unwatch") { unwatch() }

    OnDestroy { unwatch() }
  }

  /**
   * Tells whether a call goes on at once, then at each change. Throws a SecurityException without the permission. The
   * phone's default TelephonyManager tells the calls of its default subscription: a call on another SIM goes unseen.
   */
  @Synchronized
  private fun watch() {
    if (watching != null) return
    val context = context()
    val telephony =
      context.getSystemService(TelephonyManager::class.java) ?: throw IllegalStateException("The phone has no telephony")
    val callback = CallStateCallback(inCallAfter(telephony.callStateForSubscription, false)) { inCall -> tell(inCall) }
    // The state now, before the callback tells a change from it.
    tell(callback.inCall)
    telephony.registerTelephonyCallback(context.mainExecutor, callback)
    watching = Watching(telephony, callback)
  }

  @Synchronized
  private fun unwatch() {
    val current = watching ?: return
    current.telephony.unregisterTelephonyCallback(current.callback)
    watching = null
  }

  private fun tell(inCall: Boolean) {
    sendEvent("onCallState", mapOf("inCall" to inCall, "at" to System.currentTimeMillis().toDouble()))
  }

  private fun context(): Context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
}

/** The call state the module watches, and the callback that tells its changes. */
private class Watching(val telephony: TelephonyManager, val callback: TelephonyCallback)
