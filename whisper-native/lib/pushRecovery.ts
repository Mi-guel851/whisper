import { NativeModules, Platform } from "react-native";
import { supabase } from "./supabase";

export type PushHealth = {
  rendererVersion?: string;
  notificationsEnabled: boolean;
  backgroundRestricted: boolean;
  batteryExempt: boolean;
  recoveryReady: boolean;
  priorityReduced: boolean;
  receivedAt: number;
  postRequestedAt: number;
  postFailedAt: number;
  recovery_registered: number;
  recovery_rejected: number;
  droppedAt: number;
};
type RecoveryBridge = {
  provision(owner: string, endpoint: string, key: string): Promise<{ id: string; secret: string }>;
  activate(owner: string, secret: string): Promise<boolean>;
  deactivate(): void;
  status(): Promise<PushHealth | null>;
  dismissLockedAlert(): void;
};
function bridge(): RecoveryBridge | null {
  return Platform.OS === "android" ? NativeModules?.WhisperPushRecovery ?? null : null;
}

/** Authenticated enrollment issues only a token-rotation lease to native code.
 * Old binaries/deployments continue receiving their existing FCM registration. */
export async function enrollPushRecovery(owner: string, token: string, isCurrent: () => boolean): Promise<boolean> {
  const native = bridge();
  if (!native) return true;
  const endpoint = (process.env.EXPO_PUBLIC_SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || "";
  if (!endpoint || !key || !isCurrent()) return false;
  try {
    const lease = await native.provision(owner, endpoint, key);
    if (!isCurrent()) { native.deactivate(); return false; }
    const { data, error } = await supabase.rpc("enroll_push_installation", {
      p_installation_id: lease.id, p_secret: lease.secret, p_fcm_token: token,
    });
    if (error || data !== true) {
      console.warn("[push] background registration needs a resync");
      return false;
    }
    if (!isCurrent()) { native.deactivate(); return false; }
    return await native.activate(owner, lease.secret);
  } catch {
    // Never print lease credentials, token values, or backend request bodies.
    console.warn("[push] background registration unavailable");
    return false;
  }
}
export function deactivatePushRecovery(): void {
  try { bridge()?.deactivate(); } catch {}
}
export async function getPushHealth(): Promise<PushHealth | null> {
  try { return await bridge()?.status() ?? null; } catch { return null; }
}
export function dismissLockedPushAlert(): void {
  try { bridge()?.dismissLockedAlert(); } catch {}
}
