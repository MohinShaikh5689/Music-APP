package expo.modules.systemvolume

import android.content.Context
import android.database.ContentObserver
import android.media.AudioManager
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

  override fun definition() = ModuleDefinition {
    Name("SystemVolume")

    Events("onVolumeChange")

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
    }
  }

  private fun currentVolume(): Double {
    val max = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
    if (max <= 0) return 0.0
    return audioManager.getStreamVolume(AudioManager.STREAM_MUSIC).toDouble() / max
  }
}
