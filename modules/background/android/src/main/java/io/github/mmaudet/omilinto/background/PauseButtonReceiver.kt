package io.github.mmaudet.omilinto.background

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Receives the presses of the persistent notification's button to Pause or resume, which only the app can send: the
 * receiver is not exported. The engine decides which, in JavaScript.
 */
class PauseButtonReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    listener?.invoke()
  }

  companion object {
    /** What the module does with a press; null while none listens, as when the app's JavaScript does not run. */
    @Volatile
    internal var listener: (() -> Unit)? = null
  }
}
