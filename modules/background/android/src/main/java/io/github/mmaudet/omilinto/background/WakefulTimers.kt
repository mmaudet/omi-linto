package io.github.mmaudet.omilinto.background

import android.content.Context
import android.os.Handler
import android.os.HandlerThread
import android.os.PowerManager

/**
 * Timers that run while the app is in the background and the screen is off. React Native pauses JavaScript timers
 * in the background, and an asleep CPU holds back every timer; so the CPU stays awake while one of these is pending,
 * as it is all through a Conversation in progress, which counts its duration every second.
 */
internal class WakefulTimers(context: Context, private val onTimer: (id: Int) -> Unit) {
  private val thread = HandlerThread("OmiLintoTimers").apply { start() }
  private val handler = Handler(thread.looper)
  private val pending = mutableMapOf<Int, Runnable>()
  private val wakeLock = context.getSystemService(PowerManager::class.java)
    .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "OmiLinto:timers")
    .apply { setReferenceCounted(false) }

  @Synchronized
  fun schedule(id: Int, delayMs: Long) {
    val timer = Runnable { if (fire(id)) onTimer(id) }
    pending[id] = timer
    // Each new timer pushes the time limit back; it only matters if the engine stopped making timers.
    wakeLock.acquire(WAKE_LOCK_TIMEOUT_MS)
    handler.postDelayed(timer, delayMs)
  }

  @Synchronized
  fun cancel(id: Int) {
    pending.remove(id)?.let(handler::removeCallbacks)
    if (pending.isEmpty() && wakeLock.isHeld) wakeLock.release()
  }

  @Synchronized
  fun close() {
    pending.clear()
    handler.removeCallbacksAndMessages(null)
    if (wakeLock.isHeld) wakeLock.release()
    thread.quitSafely()
  }

  /** Whether the timer was still pending. The CPU stays awake a little longer, for JavaScript to handle it. */
  @Synchronized
  private fun fire(id: Int): Boolean {
    val fired = pending.remove(id) != null
    if (pending.isEmpty() && wakeLock.isHeld) wakeLock.acquire(AFTER_LAST_TIMER_MS)
    return fired
  }

  private companion object {
    const val WAKE_LOCK_TIMEOUT_MS = 15 * 60 * 1000L
    const val AFTER_LAST_TIMER_MS = 5_000L
  }
}
