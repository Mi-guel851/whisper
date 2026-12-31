/**
 * APP LOCK — the pure state machine behind biometric unlock.
 *
 * Kept free of React Native, storage and the biometric module so every
 * transition that decides whether a person sees their chats can be pinned
 * by a node test: lock timing, cold start, logout, account switch, and the
 * no-biometrics / biometrics-removed fallbacks.
 *
 * OWNERSHIP MODEL (deliberate): the lock is a DEVICE lock bound to the
 * account that enabled it (`ownerId`). Biometrics prove "the device owner is
 * holding the phone", not "this account is signed in", so the setting lives
 * on the device, not on the server. The binding is what stops the lock from
 * trapping anyone else:
 *   - signed out            → never locked (the welcome page is public);
 *   - a different account   → never locked by the previous account's lock,
 *                             and the stale setting is cleared;
 *   - logout                → the setting is cleared with the session, so
 *                             the next person on this phone starts clean.
 * Re-enabling is one successful biometric prompt in Settings.
 */

export type AppLockTimeoutId = "immediately" | "1m" | "15m" | "1h";

export interface AppLockTimeoutOption {
  id: AppLockTimeoutId;
  label: string;
  /** Background duration after which the lock re-arms. 0 = on every return. */
  ms: number;
}

export const APP_LOCK_TIMEOUTS: readonly AppLockTimeoutOption[] = [
  { id: "immediately", label: "Immediately", ms: 0 },
  { id: "1m", label: "After 1 minute", ms: 60_000 },
  { id: "15m", label: "After 15 minutes", ms: 15 * 60_000 },
  { id: "1h", label: "After 1 hour", ms: 60 * 60_000 },
] as const;

/** WhatsApp's default, and ours: lock as soon as the app leaves the screen. */
export const DEFAULT_APP_LOCK_TIMEOUT: AppLockTimeoutId = "immediately";

export interface AppLockSetting {
  enabled: boolean;
  timeout: AppLockTimeoutId;
  /** Account that enabled the lock; null when disabled. */
  ownerId: string | null;
}

export const APP_LOCK_OFF: AppLockSetting = {
  enabled: false,
  timeout: DEFAULT_APP_LOCK_TIMEOUT,
  ownerId: null,
};

export function appLockTimeoutMs(timeout: AppLockTimeoutId): number {
  return APP_LOCK_TIMEOUTS.find((option) => option.id === timeout)?.ms ?? 0;
}

function isTimeoutId(value: unknown): value is AppLockTimeoutId {
  return APP_LOCK_TIMEOUTS.some((option) => option.id === value);
}

/** Parse the persisted setting; anything malformed reads as OFF, never as a trap. */
export function parseAppLockSetting(raw: string | null | undefined): AppLockSetting {
  if (!raw) return APP_LOCK_OFF;
  try {
    const parsed = JSON.parse(raw) as Partial<AppLockSetting> | null;
    if (!parsed || typeof parsed !== "object") return APP_LOCK_OFF;
    const enabled = parsed.enabled === true;
    const ownerId = typeof parsed.ownerId === "string" && parsed.ownerId ? parsed.ownerId : null;
    /* An enabled lock with no owner cannot be attributed to an account, so it
       must not gate anyone — treat the record as corrupt and stay off. */
    if (enabled && !ownerId) return APP_LOCK_OFF;
    return {
      enabled,
      timeout: isTimeoutId(parsed.timeout) ? parsed.timeout : DEFAULT_APP_LOCK_TIMEOUT,
      ownerId: enabled ? ownerId : null,
    };
  } catch {
    return APP_LOCK_OFF;
  }
}

export function serializeAppLockSetting(setting: AppLockSetting): string {
  return JSON.stringify({
    enabled: setting.enabled,
    timeout: setting.timeout,
    ownerId: setting.enabled ? setting.ownerId : null,
  });
}

/**
 * Does this setting gate the account currently signed in?
 * Signed-out and other-account sessions are never gated.
 */
export function appLockAppliesTo(setting: AppLockSetting, userId: string | null): boolean {
  return Boolean(setting.enabled && userId && setting.ownerId === userId);
}

/**
 * A stored setting that belongs to somebody else (or to a signed-out device)
 * is stale: the caller clears it so the next account never inherits a lock
 * it did not ask for. `loading` exempts the cold-start session read — the
 * owner may simply not be known yet.
 */
export function appLockSettingIsStale(
  setting: AppLockSetting,
  userId: string | null,
  loading: boolean,
): boolean {
  if (loading || !setting.enabled) return false;
  return setting.ownerId !== userId;
}

export interface AppLockRuntime {
  /** True while the lock screen owns the display. */
  locked: boolean;
  /** When the app last left the foreground (ms epoch), null while active. */
  backgroundedAt: number | null;
  /** A biometric prompt is on screen; AppState flaps during it must not re-lock. */
  prompting: boolean;
}

export const APP_LOCK_RUNTIME_UNLOCKED: AppLockRuntime = {
  locked: false,
  backgroundedAt: null,
  prompting: false,
};

/**
 * Cold start: a fresh process has no unlocked session to inherit, so an
 * applicable lock starts locked regardless of the timeout — the timeout
 * only governs returns from the background within one process. (WhatsApp
 * behaves the same way: killing the app always re-locks.)
 */
export function appLockInitialRuntime(applies: boolean): AppLockRuntime {
  return { locked: applies, backgroundedAt: null, prompting: false };
}

/** App left the foreground. Records when; the lock itself arms on return. */
export function appLockOnBackground(runtime: AppLockRuntime, now: number): AppLockRuntime {
  if (runtime.prompting) return runtime;
  if (runtime.backgroundedAt !== null) return runtime;
  return { ...runtime, backgroundedAt: now };
}

/**
 * App returned to the foreground. Locks when the background stay reached the
 * chosen timeout. A clock that went backwards (backgroundedAt in the
 * future) locks too — a negative stay is not evidence of a short one.
 */
export function appLockOnForeground(
  runtime: AppLockRuntime,
  setting: AppLockSetting,
  applies: boolean,
  now: number,
): AppLockRuntime {
  if (!applies) return APP_LOCK_RUNTIME_UNLOCKED;
  if (runtime.locked) return { ...runtime, backgroundedAt: null };
  if (runtime.backgroundedAt === null) return runtime;
  const awayMs = now - runtime.backgroundedAt;
  const shouldLock = awayMs < 0 || awayMs >= appLockTimeoutMs(setting.timeout);
  return { locked: shouldLock, backgroundedAt: null, prompting: false };
}

export function appLockOnPromptStart(runtime: AppLockRuntime): AppLockRuntime {
  return { ...runtime, prompting: true };
}

/** Prompt outcome. Cancel/failure stays locked; only success unlocks. */
export function appLockOnPromptResult(runtime: AppLockRuntime, success: boolean): AppLockRuntime {
  return success
    ? APP_LOCK_RUNTIME_UNLOCKED
    : { locked: true, backgroundedAt: null, prompting: false };
}

/** Logout / account switch / lock disabled: nothing may stay locked. */
export function appLockReset(): AppLockRuntime {
  return APP_LOCK_RUNTIME_UNLOCKED;
}

/**
 * Privacy shield: cover the content whenever the lock is armed for this
 * account and the app is not the active foreground app, so the
 * recent-apps snapshot never carries chat content. While locked it stays
 * covered even in the foreground (the lock screen itself is the cover).
 */
export function appLockShieldVisible(input: {
  applies: boolean;
  locked: boolean;
  appState: string;
}): boolean {
  if (!input.applies) return false;
  return input.locked || input.appState !== "active";
}

/* ------------------------------------------------------------------ */
/* Biometric capability + prompt outcomes                              */
/* ------------------------------------------------------------------ */

export type BiometricKind = "face" | "fingerprint" | "iris" | "generic";

export interface BiometricCapability {
  /** Native module present in this binary at all. */
  moduleAvailable: boolean;
  hasHardware: boolean;
  enrolled: boolean;
  kinds: BiometricKind[];
}

export const BIOMETRIC_UNAVAILABLE: BiometricCapability = {
  moduleAvailable: false,
  hasHardware: false,
  enrolled: false,
  kinds: [],
};

/** The toggle may only turn on when a prompt can actually succeed. */
export function canEnableAppLock(capability: BiometricCapability): boolean {
  return capability.moduleAvailable && capability.hasHardware && capability.enrolled;
}

/** Human label for the device's biometric, e.g. "Face ID", "Fingerprint". */
export function biometricLabel(capability: BiometricCapability, platformOs: string): string {
  if (capability.kinds.includes("face")) return platformOs === "ios" ? "Face ID" : "Face unlock";
  if (capability.kinds.includes("fingerprint")) {
    return platformOs === "ios" ? "Touch ID" : "Fingerprint";
  }
  if (capability.kinds.includes("iris")) return "Iris unlock";
  return "Biometric unlock";
}

/** Why the toggle is unavailable, in words a person can act on. */
export function biometricUnavailableReason(
  capability: BiometricCapability,
  platformOs: string,
): string | null {
  if (canEnableAppLock(capability)) return null;
  if (!capability.moduleAvailable) {
    return "Biometric unlock needs the latest Whisper app update from the store.";
  }
  if (!capability.hasHardware) {
    return "This device doesn't have biometric hardware, so Whisper can't lock with it.";
  }
  return platformOs === "ios"
    ? "Set up Face ID or Touch ID in iOS Settings first, then turn this on."
    : "Add a fingerprint or face unlock in your phone's Settings first, then turn this on.";
}

/**
 * What a finished prompt means. `device_fallback` is the OS offering the
 * PIN/pattern/password — with `disableDeviceFallback: false` the OS handles
 * it inside the same prompt, so this only surfaces on platforms that report
 * it back; either way it is a retry-with-credential path, never a lockout.
 */
export type AppLockPromptOutcome =
  | "unlocked"
  | "cancelled"
  | "failed"
  | "unavailable"
  | "lockout";

export function appLockPromptOutcome(result: {
  success: boolean;
  error?: string;
}): AppLockPromptOutcome {
  if (result.success) return "unlocked";
  switch (result.error) {
    case "user_cancel":
    case "app_cancel":
    case "system_cancel":
      return "cancelled";
    case "not_enrolled":
    case "not_available":
    case "passcode_not_set":
      return "unavailable";
    case "lockout":
      return "lockout";
    default:
      return "failed";
  }
}

/** Copy for a prompt that did not unlock. Cancel is silent — the user chose it. */
export function appLockPromptMessage(outcome: AppLockPromptOutcome): string | null {
  switch (outcome) {
    case "unlocked":
    case "cancelled":
      return null;
    case "lockout":
      return "Too many attempts. Use your device PIN, pattern or password to unlock.";
    case "unavailable":
      return "Biometrics aren't available right now. Use your device PIN, pattern or password.";
    case "failed":
      return "That didn't match. Try again, or use your device PIN, pattern or password.";
  }
}
