import { isVoicePlaybackCallActive } from "./voicePlaybackFocus";
import { useEffect } from "react";
import { AppState, NativeEventEmitter, NativeModules, Platform } from "react-native";
import { setAudioModeAsync } from "expo-audio";

/** Only the active voice player owns the sensor; there are no polling timers. */
export function useVoiceNoteProximity(playing: boolean) {
  useEffect(() => {
    if (!playing || Platform?.OS !== "android") return;
    const bridge = NativeModules?.WhisperCallService;
    if (!bridge?.setVoiceNoteProximityActive) return;
    let active = true;
    let route = Promise.resolve();
    const setRoute = (near: boolean) => {
      route = route.catch(() => {}).then(async () => {
        if (isVoicePlaybackCallActive() || (near && !active)) return;
        await setAudioModeAsync({ shouldRouteThroughEarpiece: near, playsInSilentMode: true,
          allowsRecording: false, interruptionMode: "doNotMix" });
      });
    };
    const events = new NativeEventEmitter(bridge);
    const subscription = events.addListener("WhisperVoiceProximity", (event: { near: boolean }) => {
      if (active) setRoute(event.near === true);
    });
    bridge.setVoiceNoteProximityActive(true);
    const background = AppState.addEventListener("change", state => {
      if (state !== "active") { bridge.setVoiceNoteProximityActive(false); setRoute(false); }
    });
    return () => {
      active = false;
      subscription.remove(); background.remove();
      bridge.setVoiceNoteProximityActive(false);
      setRoute(false);
    };
  }, [playing]);
}
