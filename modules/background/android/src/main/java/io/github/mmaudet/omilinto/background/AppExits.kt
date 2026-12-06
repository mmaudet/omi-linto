package io.github.mmaudet.omilinto.background

import android.app.ActivityManager
import android.content.Context

/** What Android recorded each time it ended the app's process. */
internal object AppExits {
  /**
   * The ends of the app's process that Android recorded, the most recent first, as JavaScript reads them. The longs
   * go as doubles, which hold them exactly.
   */
  fun recorded(context: Context): List<Map<String, Any?>> =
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
}
