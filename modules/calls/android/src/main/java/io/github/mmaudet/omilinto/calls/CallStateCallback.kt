package io.github.mmaudet.omilinto.calls

import android.telephony.TelephonyCallback
import android.telephony.TelephonyManager

/** Tells each change of whether a call goes on. Android calls it on the main thread. */
internal class CallStateCallback(initial: Boolean, private val tell: (Boolean) -> Unit) :
  TelephonyCallback(), TelephonyCallback.CallStateListener {
  @Volatile
  var inCall = initial
    private set

  override fun onCallStateChanged(state: Int) {
    val now = inCallAfter(state, inCall)
    if (now == inCall) return
    inCall = now
    tell(now)
  }
}

/**
 * Whether a call goes on once the call state is `state`: from when the user dials or answers it until the last call
 * ends. A call that rings is not taken yet, or waits while another goes on: whether a call goes on stays as it was,
 * `before`.
 */
internal fun inCallAfter(state: Int, before: Boolean): Boolean =
  when (state) {
    TelephonyManager.CALL_STATE_OFFHOOK -> true
    TelephonyManager.CALL_STATE_IDLE -> false
    else -> before
  }
