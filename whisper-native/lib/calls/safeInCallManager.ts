import { NativeModules, TurboModuleRegistry } from "react-native";

type InCallManagerModule = typeof import("react-native-incall-manager").default;

/**
 * Expo Go safe wrapper around `react-native-incall-manager`.
 *
 * `react-native-incall-manager` is a custom native module that is linked in
 * Whisper development/production builds, not in Expo Go. When present, every
 * call forwards straight to the real module; when absent in Expo Go, methods
 * degrade cleanly to no-ops instead of throwing on `NativeModules.InCallManager`.
 */
function hasNativeInCallManager(): boolean {
  try {
    return (
      Boolean(TurboModuleRegistry.get("InCallManager")) ||
      Boolean((NativeModules as Record<string, unknown>)?.InCallManager)
    );
  } catch {
    return false;
  }
}

const NOOP_IN_CALL_MANAGER: InCallManagerModule = {
  start: () => {},
  stop: () => {},
  turnScreenOff: () => {},
  turnScreenOn: () => {},
  getIsWiredHeadsetPluggedIn: async () => ({ isWiredHeadsetPluggedIn: false }),
  setFlashOn: () => {},
  setKeepScreenOn: () => {},
  setSpeakerphoneOn: () => {},
  setForceSpeakerphoneOn: () => {},
  setMicrophoneMute: () => {},
  startRingtone: () => {},
  stopRingtone: () => {},
  startRingback: () => {},
  stopRingback: () => {},
  pokeScreen: () => {},
  getAudioUri: async () => null,
  chooseAudioRoute: async () => ({ availableAudioDeviceList: "[]", selectedAudioDevice: "" }),
  requestAudioFocus: async () => "GRANTED",
  abandonAudioFocus: async () => "GRANTED",
  startProximitySensor: () => {},
  stopProximitySensor: () => {},
} as unknown as InCallManagerModule;

function loadReal(): InCallManagerModule {
  try {
    if (!hasNativeInCallManager()) return NOOP_IN_CALL_MANAGER;
    const mod = require("../../node_modules/react-native-incall-manager/index") as { default?: InCallManagerModule };
    return mod.default ?? (mod as unknown as InCallManagerModule);
  } catch {
    return NOOP_IN_CALL_MANAGER;
  }
}
const SafeInCallManager: InCallManagerModule = loadReal();

export default SafeInCallManager;
