import { PermissionsAndroid, Platform } from "react-native";

/**
 * The one runtime permission the call path has to ask for itself.
 *
 * `getUserMedia({ audio: true })` already triggers the microphone prompt — the
 * WebRTC module does that internally — so RECORD_AUDIO needs no code here.
 * Bluetooth routing is different: `react-native-incall-manager`'s audio manager
 * *checks* `BLUETOOTH_CONNECT` on Android 12+ and, if it is missing, disables
 * its Bluetooth branch with a log line. Nothing asks the user, so a headset
 * simply never rang or carried the call, with no visible reason.
 *
 * WHY ASK AT CALL TIME
 *
 * The permission is "Nearby devices", and asking for it at launch has no
 * context. Asking when a call is being set up does: the prompt appears over the
 * ringing call sheet, and the call proceeds either way. A refusal must never
 * fail a call — earpiece/speaker/wired audio all still work, so this returns a
 * boolean for logging rather than gating anything.
 *
 * Android 12 (API 31) introduced the permission; below that the legacy
 * install-time BLUETOOTH permission (capped at API 30 in the plugin) covers it.
 */
export async function ensureCallBluetoothPermission(): Promise<boolean> {
  if (Platform.OS !== "android" || Number(Platform.Version) < 31) return true;

  try {
    if (await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT)) {
      return true;
    }
    const result = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
      {
        title: "Bluetooth calling",
        message: "Allow Whisper to use your Bluetooth headset for calls.",
        buttonPositive: "Allow",
        buttonNegative: "Not now",
      }
    );
    return result === PermissionsAndroid.RESULTS.GRANTED;
  } catch {
    /* A device without Bluetooth, or a policy that refuses the request. The
       call continues on the built-in audio route. */
    return false;
  }
}
