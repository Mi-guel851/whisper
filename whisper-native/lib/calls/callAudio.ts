import { NativeModules, Platform } from "react-native";

type CallAudioBridge = {
  setCallSpeaker?: (speaker: boolean) => Promise<boolean>;
  setCallAudioActive?: (active: boolean) => void;
  startCallRingback?: (remainingMs: number) => void;
  stopCallRingback?: () => void;
};
function bridge(): CallAudioBridge | null {
  return Platform.OS === "android" ? (NativeModules?.WhisperCallService as CallAudioBridge | undefined) ?? null : null;
}
export function setCallAudioActive(active: boolean): void {
  try { bridge()?.setCallAudioActive?.(active); } catch (error) { console.warn("[calls] call audio routing failed", error); }
}
export function startNativeRingback(deadlineAt: number): boolean {
  const native = bridge();
  if (!native?.startCallRingback) return false;
  const remaining = Math.min(30000, Math.max(0, deadlineAt - Date.now()));
  if (!remaining) return false;
  try { native.startCallRingback(remaining); return true; } catch { return false; }
}
export function stopNativeRingback(): void {
  try { bridge()?.stopCallRingback?.(); } catch {}
}

/** null means this binary predates the routing bridge; false means OS refusal. */
export async function setCallSpeaker(speaker: boolean): Promise<boolean | null> {
  const native = bridge();
  if (!native?.setCallSpeaker) return null;
  try { return await native.setCallSpeaker(speaker); } catch { return false; }
}
