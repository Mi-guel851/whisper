/** Native voice-stream support shared by the call bridge and generated service. */
module.exports = function callAudioSources(packageName) {
  return `package ${packageName}.calls

import android.app.Activity
import android.content.Context
import android.media.AudioDeviceInfo
import android.os.Build
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Handler
import android.os.Looper
import android.os.SystemClock

/** All mutations run on the main looper; ToneGenerator never uses STREAM_MUSIC. */
object WhisperCallAudio {
  private val handler = Handler(Looper.getMainLooper())
  private var active = false
  private var previousMode = AudioManager.MODE_NORMAL
  private var previousStream = AudioManager.USE_DEFAULT_STREAM_TYPE
  private var activity: Activity? = null
  private var tone: ToneGenerator? = null
  private var toneUntil = 0L
  private val expiry = Runnable { runCatching { stopToneNow() } }
  private fun runOnMain(block: () -> Unit) {
    handler.post {
      try { block() } catch (error: RuntimeException) {
        android.util.Log.w("WhisperCallAudio", "Call audio operation refused", error)
      }
    }
  }

  fun setActive(context: Context, foreground: Activity?, enabled: Boolean) {
    runOnMain {
      val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
      if (enabled) {
        if (!active) { previousMode = audio.mode; active = true }
        audio.mode = AudioManager.MODE_IN_COMMUNICATION
        attachActivity(foreground)
      } else {
        stopToneNow()
        if (active) {
          if (Build.VERSION.SDK_INT >= 31) audio.clearCommunicationDevice()
          active = false
          activity?.setVolumeControlStream(previousStream)
          activity = null
          // Do not undo a cellular call taking over the audio manager.
          if (audio.mode == AudioManager.MODE_IN_COMMUNICATION) audio.mode = previousMode
        }
      }
    }
  }

  private fun attachActivity(next: Activity?) {
    if (next == null) return
    if (activity !== next) {
      activity?.setVolumeControlStream(previousStream)
      previousStream = next.volumeControlStream
      activity = next
    }
    next.setVolumeControlStream(AudioManager.STREAM_VOICE_CALL)
  }

  fun detachActivity() { runOnMain {
    activity?.setVolumeControlStream(previousStream)
    activity = null
  } }
  fun resume(foreground: Activity?) { runOnMain { if (active) attachActivity(foreground) } }

  fun setSpeaker(context: Context, speaker: Boolean, complete: (Boolean) -> Unit) {
    handler.post {
      try {
        val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        if (Build.VERSION.SDK_INT >= 31) {
          val devices = audio.availableCommunicationDevices
          val target = if (speaker) devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
            else devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO || it.type == AudioDeviceInfo.TYPE_BLE_HEADSET || it.type == AudioDeviceInfo.TYPE_WIRED_HEADSET || it.type == AudioDeviceInfo.TYPE_USB_HEADSET }
              ?: devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE }
          complete(target != null && audio.setCommunicationDevice(target))
        } else {
          @Suppress("DEPRECATION")
          audio.isSpeakerphoneOn = speaker
          @Suppress("DEPRECATION")
          complete(audio.isSpeakerphoneOn == speaker)
        }
      } catch (_: RuntimeException) { complete(false) }
    }
  }

  fun startRingback(remainingMs: Int) {
    runOnMain {
      if (!active || remainingMs <= 0) return@runOnMain
      if (tone != null && SystemClock.elapsedRealtime() < toneUntil) return@runOnMain
      stopToneNow()
      val duration = remainingMs.coerceIn(1, 30000)
      try {
        val next = ToneGenerator(AudioManager.STREAM_VOICE_CALL, 90)
        tone = next
        toneUntil = SystemClock.elapsedRealtime() + duration
        if (!next.startTone(ToneGenerator.TONE_SUP_RINGTONE, duration)) stopToneNow()
        else handler.postDelayed(expiry, duration.toLong())
      } catch (_: RuntimeException) { stopToneNow() }
    }
  }

  fun stopRingback() { runOnMain { stopToneNow() } }
  private fun stopToneNow() {
    handler.removeCallbacks(expiry)
    val previous = tone
    tone = null; toneUntil = 0L
    try { previous?.stopTone() } finally { previous?.release() }
  }
}
`;
};
