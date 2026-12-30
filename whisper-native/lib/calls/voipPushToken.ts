import { NativeModules, Platform } from "react-native";

import { authRequest, supabase } from "../supabase";
import {
  isMissingVoipRpc,
  normalizeVoipEnvironment,
  normalizeVoipToken,
} from "./voipPushTokenCore";

/**
 * iOS CallKit VoIP (PushKit) token upload — the JS half.
 *
 * WHERE THE TOKEN COMES FROM, AND THE FLAGGED NATIVE GAP
 *
 * The PushKit registry already exists natively: plugins/callKeepPatches.js
 * injects a PKPushRegistry into the app delegate, stores the hex token in
 * UserDefaults (`whisper.voipToken`), and reports incoming VoIP pushes to
 * CallKit before JS runs (the iOS 13 requirement). What does NOT exist yet
 * is any bridge from that UserDefaults value to JavaScript, nor a rotation/
 * invalidation callback (`pushRegistry(_:didInvalidatePushTokenFor:)` is not
 * implemented). That is native-required work for the next binary:
 *
 *   a `WhisperVoipToken` native module exposing
 *     getToken(): Promise<{ token: string; environment: "sandbox"|"production" } | null>
 *     addListener("onToken", ...) for rotation, "onInvalidate" for revoke.
 *
 * This module is written against that contract and is a guarded no-op until
 * the module exists — OTA-safe on every current binary. When the binary
 * lands, no JS change is needed: the same OTA bundle starts uploading.
 *
 * SERVER GAP (also flagged): no APNs VoIP sender exists yet. Tokens land in
 * `public.voip_push_tokens` (migration 202612310003); the sender needs an
 * APNs .p8 key, topic `com.whisper.app.voip`, priority 10,
 * `apns-push-type: voip`, 410-pruning. Until then iOS rings keep using the
 * existing alert-push path; nothing here changes call behaviour.
 *
 * FALLBACK CONTRACT
 *   * Android / Expo Go / no native module  -> no-op, returns false.
 *   * Migration unapplied (PGRST202/42883)  -> disable for the session,
 *     no retry storm, no throw. Next launch re-probes once.
 *   * Any other error                       -> warn with the code only
 *     (never the token), return false; the next registration retries.
 *   * Account switch                        -> upload is keyed to the
 *     userId the caller passes and re-checked against the live session, so
 *     a stale caller cannot claim the token for the previous account. The
 *     RPC itself only ever assigns to auth.uid().
 */

type VoipTokenBridge = {
  getToken?: () => Promise<unknown>;
  addListener?: (event: string, listener: (payload: unknown) => void) => { remove?: () => void } | void;
};

function bridge(): VoipTokenBridge | null {
  try {
    if (Platform?.OS !== "ios") return null;
    const mod = (NativeModules as Record<string, unknown> | undefined)?.WhisperVoipToken;
    return mod && typeof mod === "object" ? (mod as VoipTokenBridge) : null;
  } catch {
    return null;
  }
}

/** True once we know the database has no register_voip_push_token yet. */
let rpcMissing = false;
/** Last token successfully uploaded for each account, to skip no-op writes. */
let lastUploaded: { userId: string; token: string } | null = null;

async function readBridgeToken(): Promise<{ token: string; environment: string } | null> {
  const mod = bridge();
  if (!mod?.getToken) return null;
  try {
    const raw = await mod.getToken();
    if (typeof raw === "string") {
      const token = normalizeVoipToken(raw);
      return token ? { token, environment: "production" } : null;
    }
    if (raw && typeof raw === "object") {
      const record = raw as { token?: unknown; environment?: unknown };
      const token = normalizeVoipToken(record.token);
      if (!token) return null;
      return { token, environment: normalizeVoipEnvironment(record.environment) };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Upload this device's PushKit token for `userId`. Safe to call on every
 * sign-in / push registration; deduped and fully guarded. Returns true only
 * when the server accepted (or already holds) the token for this account.
 */
export async function uploadVoipPushToken(userId: string): Promise<boolean> {
  if (!userId || rpcMissing) return false;
  const found = await readBridgeToken();
  if (!found) return false;
  if (lastUploaded?.userId === userId && lastUploaded.token === found.token) return true;

  try {
    const { data } = await authRequest("voipPushToken.getSession", () => supabase.auth.getSession());
    if (data.session?.user?.id !== userId) return false;
  } catch {
    return false;
  }

  const { error } = await supabase.rpc("register_voip_push_token", {
    p_token: found.token,
    p_environment: found.environment,
    p_bundle_id: "com.whisper.app",
  });
  if (error) {
    if (isMissingVoipRpc(error)) {
      rpcMissing = true;
      console.warn(
        "[voip] register_voip_push_token is missing; VoIP token upload disabled for this session. " +
          "Apply supabase/migrations/202612310003_voip_push_tokens.sql."
      );
    } else {
      /* Code only — an error message could echo the request, token included. */
      console.warn("[voip] token upload failed:", error.code ?? "other");
    }
    return false;
  }
  lastUploaded = { userId, token: found.token };
  return true;
}

/**
 * Revoke this device's token for the signing-out account. Best-effort and
 * guarded exactly like the upload; the RPC scopes the delete to auth.uid(),
 * so this can never revoke another account's row.
 */
export async function revokeVoipPushToken(userId: string): Promise<void> {
  if (!userId || rpcMissing) return;
  const token =
    lastUploaded?.userId === userId ? lastUploaded.token : (await readBridgeToken())?.token;
  lastUploaded = null;
  if (!token) return;
  try {
    const { error } = await supabase.rpc("revoke_voip_push_token", { p_token: token });
    if (error && isMissingVoipRpc(error)) rpcMissing = true;
  } catch {
    /* Sign-out must never wait on, or fail because of, token hygiene. */
  }
}

/**
 * Watch for PushKit rotation/invalidation once the native bridge exists.
 * Returns cleanup; a no-op subscription on current binaries.
 */
export function watchVoipPushToken(userId: string): () => void {
  const mod = bridge();
  if (!mod?.addListener) return () => {};
  const handles: Array<{ remove?: () => void } | void> = [];
  try {
    handles.push(mod.addListener("onToken", () => void uploadVoipPushToken(userId)));
    handles.push(mod.addListener("onInvalidate", () => void revokeVoipPushToken(userId)));
  } catch {
    return () => {};
  }
  return () => {
    for (const handle of handles) {
      try {
        handle?.remove?.();
      } catch {}
    }
  };
}
