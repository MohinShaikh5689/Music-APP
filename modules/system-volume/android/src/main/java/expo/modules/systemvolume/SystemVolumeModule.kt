package expo.modules.systemvolume

import android.content.Context
import android.content.Intent
import android.database.ContentObserver
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The device's music stream volume, rather than a gain on our own player.
 *
 * Android has no volume-change broadcast that is part of the public API, so
 * changes made with the hardware buttons are picked up by watching the system
 * settings the volume is stored in.
 */
class SystemVolumeModule : Module() {
  private val context: Context
    get() = requireNotNull(appContext.reactContext) { "React context is unavailable" }

  private val audioManager: AudioManager
    get() = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager

  private var observer: ContentObserver? = null
  private var deviceCallback: AudioDeviceCallback? = null

  override fun definition() = ModuleDefinition {
    Name("SystemVolume")

    Events("onVolumeChange", "onRouteChange")

    Function("getOutputRoute") {
      return@Function currentRoute()
    }

    // Android has no in-app output picker to borrow, so this opens the
    // Bluetooth settings, where headphones are connected from.
    AsyncFunction("showRoutePicker") {
      val intent = Intent(Settings.ACTION_BLUETOOTH_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(intent)
    }

    OnStartObserving("onRouteChange") {
      val callback = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>?) {
          sendEvent("onRouteChange", currentRoute())
        }

        override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>?) {
          sendEvent("onRouteChange", currentRoute())
        }
      }
      audioManager.registerAudioDeviceCallback(callback, Handler(Looper.getMainLooper()))
      deviceCallback = callback
    }

    OnStopObserving("onRouteChange") {
      deviceCallback?.let { audioManager.unregisterAudioDeviceCallback(it) }
      deviceCallback = null
    }

    Function("getVolume") {
      return@Function currentVolume()
    }

    AsyncFunction("setVolume") { volume: Double ->
      val max = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
      val step = Math.round(volume.coerceIn(0.0, 1.0) * max).toInt()
      audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, step, 0)
    }

    OnStartObserving("onVolumeChange") {
      val handler = Handler(Looper.getMainLooper())
      val next = object : ContentObserver(handler) {
        override fun onChange(selfChange: Boolean, uri: Uri?) {
          sendEvent("onVolumeChange", mapOf("volume" to currentVolume()))
        }
      }
      context.contentResolver.registerContentObserver(Settings.System.CONTENT_URI, true, next)
      observer = next
    }

    OnStopObserving("onVolumeChange") {
      observer?.let { context.contentResolver.unregisterContentObserver(it) }
      observer = null
    }

    OnDestroy {
      observer?.let { context.contentResolver.unregisterContentObserver(it) }
      observer = null
      deviceCallback?.let { audioManager.unregisterAudioDeviceCallback(it) }
      deviceCallback = null
    }
  }

  /** The output most likely carrying the music: headphones over the speaker. */
  private fun currentRoute(): Map<String, String> {
    val devices = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
    fun kindOf(type: Int): String? = when (type) {
      AudioDeviceInfo.TYPE_BLUETOOTH_A2DP -> "bluetooth"
      AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_WIRED_HEADSET,
      AudioDeviceInfo.TYPE_USB_HEADSET -> "headphones"
      else -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
        (type == AudioDeviceInfo.TYPE_BLE_HEADSET || type == AudioDeviceInfo.TYPE_BLE_SPEAKER)) "bluetooth" else null
    }
    val device = devices.firstOrNull { kindOf(it.type) != null }
      ?: return mapOf("name" to "Phone", "kind" to "speaker")
    val name = device.productName?.toString()?.takeIf { it.isNotBlank() } ?: "Headphones"
    return mapOf("name" to name, "kind" to kindOf(device.type)!!)
  }

  private fun currentVolume(): Double {
    val max = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
    if (max <= 0) return 0.0
    return audioManager.getStreamVolume(AudioManager.STREAM_MUSIC).toDouble() / max
  }
}
