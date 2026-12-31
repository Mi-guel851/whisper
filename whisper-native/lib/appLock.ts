import { useSyncExternalStore } from "react";
import { Platform } from "react-native";

import {
  APP_LOCK_OFF,
  appLockAppliesTo,
  appLockInitialRuntime,
  appLockOnBackground,
  appLockOnForeground,
  appLockOnPromptResult,
  appLockOnPromptStart,
  appLockPromptMessage,
  appLockPromptOutcome,
  appLockReset,
  appLockSettingIsStale,
  appLockShieldVisible,
  parseAppLockSetting,
  serializeAppLockSetting,
  type AppLockRuntime,
  type AppLockSetting,
  type AppLockTimeoutId,
  type BiometricCapability,
  type BiometricKind,
} from "./appLockCore";
import { kvDelete, kvGet, kvSet } from "./storage";

/**
 * APP LOCK RUNTIME — biometric unlock (WhatsApp-style).
 *
 * The pure decisions live in `lib/appLockCore.ts`; this module owns the
 * persisted setting, the in-process lock state, and the bridge to
 * `expo-local-authentication`.
 *
 * NATIVE DEPENDENCY, HONESTLY: `expo-local-authentication` was NOT in the
 * shipped binary when this was written, so this feature needs a native
 * (store) build and a runtime-version bump — it cannot arrive by OTA.
 * The module is therefore loaded through a guarded `require`, exactly like
 * MMKV in `lib/storage.ts`: on an older binary (or Expo Go) the absence is
 * a caught throw, the capability reads as unavailable, Settings explains
 * why, and the lock simply never arms. Nothing crashes, nobody is trapped.
 *
 * INSTANT OPEN: with the lock OFF (the default, and most users) the whole
 * feature costs one synchronous MMKV read at module scope and renders
 * nothing. With the lock ON, the setting is read synchronously too, so the
 * lock screen is what the first frame paints — no content flash, no splash.
 */

const SETTING_KEY = "whisper.appLock.v1";

/* ------------------------------------------------------------------ */
/* Native module bridge (guarded)                                      */
/* ------------------------------------------------------------------ */

interface LocalAuthenticationModule {
  hasHardwareAsync(): Promise<boolean>;
  isEnrolledAsync(): Promise<boolean>;
  supportedAuthenticationTypesAsync(): Promise<number[]>;
  authenticateAsync(options?: {
    promptMessage?: string;
    cancelLabel?: string;
    fallbackLabel?: string;
    disableDeviceFallback?: boolean;
    requireConfirmation?: boolean;
    biometricsSecurityLevel?: "weak" | "strong";
  }): Promise<{ success: boolean; error?: string }>;
  AuthenticationType: { FINGERPRINT: number; FACIAL_RECOGNITION: number; IRIS: number };
}

let nativeModule: LocalAuthenticationModule | null | undefined;

function loadNativeModule(): LocalAuthenticationModule | null {
  if (nativeModule !== undefined) return nativeModule;
  try {
    /* eslint-disable-next-line @typescript-eslint/no-require-imports */
    nativeModule = require("expo-local-authentication") as LocalAuthenticationModule;
    if (typeof nativeModule?.authenticateAsync !== "function") nativeModule = null;
  } catch {
    /* Older binary / Expo Go: the native side is absent. Degrade, never crash. */
    nativeModule = null;
  }
  return nativeModule;
}

/** True when this binary actually carries the biometric module. */
export function biometricModuleAvailable(): boolean {
  return loadNativeModule() !== null;
}

export async function readBiometricCapability(): Promise<BiometricCapability> {
  const mod = loadNativeModule();
  if (!mod) return { moduleAvailable: false, hasHardware: false, enrolled: false, kinds: [] };
  try {
    const [hasHardware, enrolled, types] = await Promise.all([
      mod.hasHardwareAsync(),
      mod.isEnrolledAsync(),
      mod.supportedAuthenticationTypesAsync(),
    ]);
    const kinds: BiometricKind[] = [];
    if (types.includes(mod.AuthenticationType.FACIAL_RECOGNITION)) kinds.push("face");
    if (types.includes(mod.AuthenticationType.FINGERPRINT)) kinds.push("fingerprint");
    if (types.includes(mod.AuthenticationType.IRIS)) kinds.push("iris");
    return { moduleAvailable: true, hasHardware, enrolled, kinds };
  } catch {
    return { moduleAvailable: true, hasHardware: false, enrolled: false, kinds: [] };
  }
}

export interface AppLockPromptResult {
  unlocked: boolean;
  /** User-facing explanation when the prompt did not unlock; null on cancel. */
  message: string | null;
}

/**
 * One biometric prompt, with the device credential as the built-in fallback
 * (`disableDeviceFallback: false`): after failed biometric attempts the OS
 * itself offers PIN/pattern/password inside the same prompt, so there is
 * no state in which the owner of the phone cannot get in. If biometrics
 * were removed after enabling, the OS falls straight to the credential.
 */
export async function promptBiometricUnlock(promptMessage: string): Promise<AppLockPromptResult> {
  const mod = loadNativeModule();
  if (!mod) {
    return {
      unlocked: false,
      message: "Biometric unlock needs the latest Whisper app update from the store.",
    };
  }
  try {
    const result = await mod.authenticateAsync({
      promptMessage,
      cancelLabel: "Cancel",
      fallbackLabel: "Use device PIN",
      disableDeviceFallback: false,
      requireConfirmation: false,
    });
    const outcome = appLockPromptOutcome(result);
    return { unlocked: outcome === "unlocked", message: appLockPromptMessage(outcome) };
  } catch {
    return {
      unlocked: false,
      message: "Biometrics aren't available right now. Use your device PIN, pattern or password.",
    };
  }
}

/* ------------------------------------------------------------------ */
/* Persisted setting + runtime store                                   */
/* ------------------------------------------------------------------ */

let setting: AppLockSetting = parseAppLockSetting(kvGet(SETTING_KEY));
let runtime: AppLockRuntime = appLockInitialRuntime(false);
let currentUserId: string | null = null;
let sessionLoading = true;
let appState = "active";

const listeners = new Set<() => void>();

export interface AppLockSnapshot {
  setting: AppLockSetting;
  /** The lock is armed for the signed-in account. */
  applies: boolean;
  locked: boolean;
  prompting: boolean;
  /** Cover content (lock screen / recent-apps snapshot protection). */
  shieldVisible: boolean;
}

let snapshot: AppLockSnapshot = buildSnapshot();

function buildSnapshot(): AppLockSnapshot {
  /* A binary without the native module (OTA rollback, Expo Go) can never
     prompt, so it must never lock: the stored setting survives for the
     next capable binary, but this one stays open. Trapping the owner
     behind a prompt that cannot appear is the one unforgivable state. */
  const applies = appLockAppliesTo(setting, currentUserId) && biometricModuleAvailable();
  return {
    setting,
    applies,
    locked: applies && runtime.locked,
    prompting: runtime.prompting,
    shieldVisible: appLockShieldVisible({
      applies,
      locked: runtime.locked,
      appState,
    }),
  };
}

function publish() {
  snapshot = buildSnapshot();
  for (const listener of listeners) listener();
}

export function subscribeAppLock(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getAppLockSnapshot(): AppLockSnapshot {
  return snapshot;
}

export function useAppLock(): AppLockSnapshot {
  return useSyncExternalStore(subscribeAppLock, getAppLockSnapshot, getAppLockSnapshot);
}

function persistSetting(next: AppLockSetting) {
  setting = next;
  if (next.enabled) kvSet(SETTING_KEY, serializeAppLockSetting(next));
  else kvDelete(SETTING_KEY);
}

/**
 * Session identity feed, called from the root shell on every change.
 *
 * Cold start: the first settled identity decides the initial lock — an
 * applicable lock starts locked (fresh process, nothing unlocked yet).
 * Logout / account switch: a setting owned by anyone else is cleared and
 * the runtime resets, so the welcome page and the next account are never
 * gated by a previous account's lock.
 */
export function syncAppLockSession(userId: string | null, loading: boolean) {
  const wasLoading = sessionLoading;
  const previousUserId = currentUserId;
  currentUserId = userId;
  sessionLoading = loading;

  if (loading) {
    publish();
    return;
  }

  if (appLockSettingIsStale(setting, userId, false)) {
    persistSetting(APP_LOCK_OFF);
    runtime = appLockReset();
    publish();
    return;
  }

  const applies = appLockAppliesTo(setting, userId);
  if (wasLoading || previousUserId !== userId) {
    /* First settled identity this process (or a fresh sign-in): the lock
       starts armed. Signing in just proved account credentials, but the
       device lock is a separate promise — WhatsApp re-locks the same way
       when the app is reopened, and a sign-in on a borrowed phone should
       not silently disarm the owner's lock. The prompt is one tap. */
    runtime = appLockInitialRuntime(applies);
  } else if (!applies) {
    runtime = appLockReset();
  }
  publish();
}

/** AppState feed from the root shell: arms the lock on background return. */
export function syncAppLockAppState(nextState: string, now: number = Date.now()) {
  appState = nextState;
  const applies = appLockAppliesTo(setting, currentUserId);
  if (nextState === "active") {
    runtime = appLockOnForeground(runtime, setting, applies, now);
  } else {
    runtime = appLockOnBackground(runtime, now);
  }
  publish();
}

/**
 * Enable the lock for `userId`. The caller (Settings) must have just
 * completed a successful biometric prompt — this function records the
 * decision, it does not re-prove it. Enabling while signed in does not
 * lock the current session; the lock arms on the next background return
 * or cold start.
 */
export function enableAppLock(userId: string, timeout: AppLockTimeoutId) {
  persistSetting({ enabled: true, timeout, ownerId: userId });
  runtime = appLockReset();
  publish();
}

export function disableAppLock() {
  persistSetting(APP_LOCK_OFF);
  runtime = appLockReset();
  publish();
}

export function setAppLockTimeout(timeout: AppLockTimeoutId) {
  if (!setting.enabled) return;
  persistSetting({ ...setting, timeout });
  publish();
}

/**
 * Run the unlock prompt for the lock screen. Single-flight: auto-prompt on
 * foreground and a tap on Unlock can race, and two OS prompts must never
 * stack. Cancel/failure stays locked with a retry; success unlocks.
 */
let promptInFlight: Promise<AppLockPromptResult> | null = null;

export function requestAppLockUnlock(): Promise<AppLockPromptResult> {
  if (promptInFlight) return promptInFlight;
  runtime = appLockOnPromptStart(runtime);
  publish();
  promptInFlight = (async () => {
    const result = await promptBiometricUnlock("Unlock Whisper");
    runtime = appLockOnPromptResult(runtime, result.unlocked);
    promptInFlight = null;
    publish();
    return result;
  })();
  return promptInFlight;
}

export const APP_LOCK_PLATFORM = Platform.OS;
