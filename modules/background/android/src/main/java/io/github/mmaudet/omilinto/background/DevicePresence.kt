package io.github.mmaudet.omilinto.background

import android.companion.CompanionDeviceManager
import android.companion.ObservingDevicePresenceRequest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject

/**
 * What Android reports of the presence of the Devices associated with the app. Android reports it while the app's
 * JavaScript does not run too, so each report is kept, across the app's restarts, until JavaScript takes it.
 */
internal object DevicePresence {
  private const val FILE = "devicePresence"
  private const val REPORTS = "reports"
  private const val CAPTURE_NOT_STARTED = "captureNotStarted"

  /** Told of each report once it is kept; null while none listens, as when the app's JavaScript does not run. */
  @Volatile
  internal var listener: (() -> Unit)? = null

  /**
   * Asks Android to report the presence of each Device associated with the app, from Android 16; Android goes on
   * reporting it after the app's process ends.
   */
  fun observe(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.BAKLAVA) return
    if (!context.packageManager.hasSystemFeature(PackageManager.FEATURE_COMPANION_DEVICE_SETUP)) return
    val manager = context.getSystemService(CompanionDeviceManager::class.java)
    for (association in manager.myAssociations) {
      manager.startObservingDevicePresence(
        ObservingDevicePresenceRequest.Builder().setAssociationId(association.id).build(),
      )
    }
  }

  /**
   * Keeps a report: `change` happened at `at`, in milliseconds since the Unix epoch; `captureNotStarted` says why the
   * app could not start Capture for it, if so.
   */
  fun keep(context: Context, at: Long, change: String, captureNotStarted: String?) {
    synchronized(this) {
      val preferences = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)
      val reports = JSONArray(preferences.getString(REPORTS, "[]"))
      reports.put(JSONObject().put("at", at).put("change", change).putOpt(CAPTURE_NOT_STARTED, captureNotStarted))
      // Written at once: Android may end the process as soon as the report is handled.
      preferences.edit().putString(REPORTS, reports.toString()).commit()
    }
    listener?.invoke()
  }

  /** The reports kept, the oldest first, which are no longer kept, as JavaScript reads them. */
  fun take(context: Context): List<Map<String, Any>> =
    synchronized(this) {
      val preferences = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)
      val reports = JSONArray(preferences.getString(REPORTS, "[]"))
      preferences.edit().remove(REPORTS).commit()
      List(reports.length()) { index ->
        val report = reports.getJSONObject(index)
        buildMap<String, Any> {
          // The long goes as a double, which holds it exactly.
          put("at", report.getLong("at").toDouble())
          put("change", report.getString("change"))
          if (report.has(CAPTURE_NOT_STARTED)) put(CAPTURE_NOT_STARTED, report.getString(CAPTURE_NOT_STARTED))
        }
      }
    }
}
