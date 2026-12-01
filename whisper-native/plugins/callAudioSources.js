/** Native voice-stream support shared by the call bridge and generated service. */
module.exports = function callAudioSources(packageName) {
  return `package ${packageName}.calls

import android.app.Activity
import android.content.Context
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.os.Build
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.PowerManager
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.Arguments
import com.facebook.react.modules.core.DeviceEventManagerModule

/** All mutations run on the main looper; ToneGenerator never uses STREAM_MUSIC. */
object WhisperCallAudio {
  private val handler = Handler(Looper.getMainLooper())
  private var active = false
  private var voiceSensors: SensorManager? = null
  private var voiceSensor: Sensor? = null
  private var voiceListener: SensorEventListener? = null
  private var voiceAudio: AudioManager? = null
  private var voiceAudioListener: AudioDeviceCallback? = null
  private var voiceScreenLock: PowerManager.WakeLock? = null
  private fun stopVoiceProximity() {
    voiceListener?.let { voiceSensors?.unregisterListener(it) }
    voiceAudioListener?.let { voiceAudio?.unregisterAudioDeviceCallback(it) }
    voiceAudioListener = null; voiceAudio = null
    voiceListener = null; voiceSensors = null; voiceSensor = null
    voiceScreenLock?.let { if (it.isHeld) it.release() }
    voiceScreenLock = null
  }
  fun setVoiceNoteProximity(context: ReactApplicationContext, enabled: Boolean) { runOnMain {
    stopVoiceProximity()
    if (!enabled || active) return@runOnMain
    val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    val sensors = context.getSystemService(Context.SENSOR_SERVICE) as SensorManager
    val sensor = sensors.getDefaultSensor(Sensor.TYPE_PROXIMITY) ?: return@runOnMain
    val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
    var previous = false
    var lastEvent: SensorEvent? = null
    val listener = object : SensorEventListener {
      override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
      override fun onSensorChanged(event: SensorEvent) {
        if (voiceListener !== this || active) return
        lastEvent = event
        // Never blank the display or steal audio from a wired/Bluetooth headset.
        val external = audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any {
          it.type in setOf(AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
            AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
            AudioDeviceInfo.TYPE_BLE_HEADSET, AudioDeviceInfo.TYPE_USB_HEADSET)
        }
        val earpiece = audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any { it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE }
        val near = earpiece && !external && event.values.firstOrNull()?.let { it < sensor.maximumRange && it < 5f } == true
        if (near == previous) return
        previous = near
        if (near && power.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK)) {
          val lock = power.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK, "Whisper:voice-note")
          lock.setReferenceCounted(false); lock.acquire(30 * 60 * 1000L); voiceScreenLock = lock
        } else { voiceScreenLock?.let { if (it.isHeld) it.release() }; voiceScreenLock = null }
        val data = Arguments.createMap(); data.putBoolean("near", near)
        if (context.hasActiveReactInstance()) {
          context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit("WhisperVoiceProximity", data)
        } else stopVoiceProximity()
      }
    }
    voiceSensors = sensors; voiceSensor = sensor; voiceListener = listener
    val audioListener = object : AudioDeviceCallback() {
      override fun onAudioDevicesAdded(devices: Array<AudioDeviceInfo>) { lastEvent?.let { listener.onSensorChanged(it) } }
      override fun onAudioDevicesRemoved(devices: Array<AudioDeviceInfo>) { lastEvent?.let { listener.onSensorChanged(it) } }
    }
    voiceAudio = audio; voiceAudioListener = audioListener
    audio.registerAudioDeviceCallback(audioListener, handler)
    if (!sensors.registerListener(listener, sensor, SensorManager.SENSOR_DELAY_NORMAL)) stopVoiceProximity()
  } }

  private var requestedSpeaker: Boolean? = null
  private var routeGeneration = 0
  private var stopRouteMonitor: (() -> Unit)? = null
  private var routeRepair: Runnable? = null

  private fun externalDevice(device: AudioDeviceInfo): Boolean = device.type in setOf(
    AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_BLE_HEADSET,
    AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_USB_HEADSET)

  @android.annotation.TargetApi(31)
  private fun desiredDevice(audio: AudioManager, speaker: Boolean): AudioDeviceInfo? {
    val devices = audio.availableCommunicationDevices
    if (speaker) return devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
    val current = audio.communicationDevice
    return devices.firstOrNull { it.id == current?.id && externalDevice(it) }
      ?: devices.firstOrNull { externalDevice(it) }
      ?: devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE }
      ?: devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
  }

  private fun requestRoute(audio: AudioManager, speaker: Boolean): Boolean {
    if (!active || audio.mode == AudioManager.MODE_IN_CALL) return false
    audio.mode = AudioManager.MODE_IN_COMMUNICATION
    return if (Build.VERSION.SDK_INT >= 31) {
      val target = desiredDevice(audio, speaker)
      target != null && (audio.communicationDevice?.id == target.id || audio.setCommunicationDevice(target))
    } else {
      @Suppress("DEPRECATION")
      audio.isSpeakerphoneOn = speaker
      @Suppress("DEPRECATION")
      audio.isSpeakerphoneOn == speaker
    }
  }

  private fun routeMatches(audio: AudioManager, speaker: Boolean): Boolean {
    if (!active || audio.mode != AudioManager.MODE_IN_COMMUNICATION) return false
    return if (Build.VERSION.SDK_INT >= 31) {
      val target = desiredDevice(audio, speaker)
      target != null && audio.communicationDevice?.id == target.id
    } else {
      @Suppress("DEPRECATION")
      audio.isSpeakerphoneOn == speaker
    }
  }

  private fun monitorRoute(audio: AudioManager) {
    stopRouteMonitor?.invoke()
    if (Build.VERSION.SDK_INT < 31) return
    val repair = {
      if (active && requestedSpeaker != null && routeRepair == null) {
        val work = Runnable {
          routeRepair = null
          val requested = requestedSpeaker
          if (active && requested != null) runCatching { if (!routeMatches(audio, requested)) requestRoute(audio, requested) }
        }
        routeRepair = work
        handler.post(work)
      }
    }
    val executor = java.util.concurrent.Executor { work -> handler.post(work) }
    val deviceListener = AudioManager.OnCommunicationDeviceChangedListener { repair() }
    val modeListener = AudioManager.OnModeChangedListener { repair() }
    val devices = object : AudioDeviceCallback() {
      override fun onAudioDevicesAdded(added: Array<AudioDeviceInfo>) { repair() }
      override fun onAudioDevicesRemoved(removed: Array<AudioDeviceInfo>) { repair() }
    }
    val stop: () -> Unit = {
      runCatching { audio.removeOnCommunicationDeviceChangedListener(deviceListener) }
      runCatching { audio.removeOnModeChangedListener(modeListener) }
      runCatching { audio.unregisterAudioDeviceCallback(devices) }
    }
    try {
      audio.addOnCommunicationDeviceChangedListener(executor, deviceListener)
      audio.addOnModeChangedListener(executor, modeListener)
      audio.registerAudioDeviceCallback(devices, handler)
      stopRouteMonitor = stop
    } catch (error: RuntimeException) { stop(); throw error }
  }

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
        val voiceOwned = voiceListener != null
        stopVoiceProximity()
        if (!active) {
          previousMode = if (voiceOwned && audio.mode == AudioManager.MODE_IN_COMMUNICATION) AudioManager.MODE_NORMAL else audio.mode
          active = true
          requestedSpeaker = false
          monitorRoute(audio)
        }
        audio.mode = AudioManager.MODE_IN_COMMUNICATION
        attachActivity(foreground)
      } else {
        stopVoiceProximity()
        stopToneNow()
        if (active) {
          active = false
          requestedSpeaker = null; routeGeneration++
          routeRepair?.let { handler.removeCallbacks(it) }; routeRepair = null
          stopRouteMonitor?.let { runCatching { it() } }; stopRouteMonitor = null
          if (Build.VERSION.SDK_INT >= 31) audio.clearCommunicationDevice()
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
        if (!active) { complete(false); return@post }
        if (requestedSpeaker != speaker) routeGeneration++
        requestedSpeaker = speaker
        val generation = routeGeneration
        if (!requestRoute(audio, speaker)) { complete(false); return@post }
        // Acceptance of setCommunicationDevice is not proof the hardware switched.
        // Verify a bounded number of times; no permanent timer or volume forcing.
        fun verify(attempt: Int) {
          try {
            if (!active || generation != routeGeneration) { complete(false); return }
            if (routeMatches(audio, speaker)) { complete(true); return }
            if (attempt >= 6) { complete(false); return }
            handler.postDelayed({ verify(attempt + 1) }, 80L)
          } catch (_: RuntimeException) { complete(false) }
        }
        verify(0)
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
