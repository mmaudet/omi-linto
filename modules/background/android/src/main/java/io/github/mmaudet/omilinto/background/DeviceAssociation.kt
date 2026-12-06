package io.github.mmaudet.omilinto.background

import android.app.Activity
import android.bluetooth.le.ScanFilter
import android.companion.AssociationInfo
import android.companion.AssociationRequest
import android.companion.BluetoothLeDeviceFilter
import android.companion.CompanionDeviceManager
import android.content.Context
import android.content.IntentSender
import android.content.pm.PackageManager
import android.os.Build
import androidx.annotation.ChecksSdkIntAtLeast
import androidx.annotation.RequiresApi
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Android's association of the user's Device with the app, from Android 16: Android then reports the Device's presence
 * to the app, and starts the app when the Device comes back in range. The Device goes by its Bluetooth address.
 */
internal object DeviceAssociation {
  /** The dialog's request code; the app reads how the dialog ended from Android's callback instead. */
  private const val REQUEST_CODE = 52

  /** Whether the phone can associate a Device with the app and report its presence to it: from Android 16. */
  @ChecksSdkIntAtLeast(api = Build.VERSION_CODES.BAKLAVA)
  fun available(context: Context): Boolean =
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.BAKLAVA &&
      context.packageManager.hasSystemFeature(PackageManager.FEATURE_COMPANION_DEVICE_SETUP)

  /** Whether the Device with this address is associated with the app. */
  fun isAssociated(context: Context, address: String): Boolean {
    if (!available(context)) return false
    return manager(context).myAssociations.any { association ->
      association.deviceMacAddress?.toString().equals(address, ignoreCase = true)
    }
  }

  /**
   * Shows Android's dialog over `activity`: it looks for the Device with this address among those that advertise, and
   * asks the user to associate it with the app. Calls `onEnded` once with how the dialog ended: associated, refused,
   * notFound or cancelled; or `onError` when Android could not show the dialog or make the association.
   */
  @RequiresApi(Build.VERSION_CODES.BAKLAVA)
  fun associate(activity: Activity, address: String, onEnded: (String) -> Unit, onError: (String) -> Unit) {
    val request =
      AssociationRequest.Builder()
        .addDeviceFilter(
          BluetoothLeDeviceFilter.Builder()
            .setScanFilter(ScanFilter.Builder().setDeviceAddress(address).build())
            .build(),
        )
        .setSingleDevice(true)
        .build()
    // Android may call back more than once, as for a failure, which it reports through both onFailure.
    val ended = AtomicBoolean(false)
    fun end(outcome: String) {
      if (ended.compareAndSet(false, true)) onEnded(outcome)
    }
    fun fail(message: String) {
      if (ended.compareAndSet(false, true)) onError(message)
    }
    val callback =
      object : CompanionDeviceManager.Callback() {
        override fun onAssociationPending(intentSender: IntentSender) {
          try {
            activity.startIntentSenderForResult(intentSender, REQUEST_CODE, null, 0, 0, 0)
          } catch (refused: IntentSender.SendIntentException) {
            fail("Android did not show its association dialog: ${refused.message}")
          }
        }

        override fun onAssociationCreated(associationInfo: AssociationInfo) = end("associated")

        override fun onFailure(errorCode: Int, error: CharSequence?) {
          when (errorCode) {
            CompanionDeviceManager.RESULT_USER_REJECTED -> end("refused")
            // After 20 s of search, as AOSP's main branch has it. Android 16.0's dialog does not give up by itself: the
            // user closes it, which it reports as a refusal.
            CompanionDeviceManager.RESULT_DISCOVERY_TIMEOUT -> end("notFound")
            CompanionDeviceManager.RESULT_CANCELED -> end("cancelled")
            else -> fail("Android could not associate the Device (result $errorCode): $error")
          }
        }

        // Android calls the other onFailure first, with the code that tells how the dialog ended.
        override fun onFailure(error: CharSequence?) {}
      }
    manager(activity).associate(request, activity.mainExecutor, callback)
  }

  private fun manager(context: Context): CompanionDeviceManager =
    context.getSystemService(CompanionDeviceManager::class.java)
}
