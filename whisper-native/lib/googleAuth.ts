import { Platform, TurboModuleRegistry } from "react-native";

import { supabase, withAuthTimeout } from "@/lib/supabase";
import { isProfileComplete } from "@/lib/profile";
import { mustChangePassword } from "@/lib/passwordFlag";

/**
 * Google sign-in for the native app only.
 *
 * The in-app Google account picker returns an ID token directly to Supabase's
 * `signInWithIdToken`. Google failures stay in the app: there is deliberately
 * no hosted OAuth, deep-link callback, or system-browser recovery path.
 */

/**
 * The Web (server) OAuth client id — the audience of the ID token.
 *
 * `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` is authoritative; the built-in web client
 * belongs to the Firebase project used by the Android app, so an unconfigured
 * build still requests an ID token with the expected audience.
 *
 * This MUST be a Web application client (google-services.json
 * `client_type: 3`), never the Android client (`client_type: 1`) or its
 * certificate-bound identity. `npm run check:env` rejects an Android id here,
 * because Google mints no usable token for it and the picker fails with
 * DEVELOPER_ERROR (10). Trimmed: a trailing newline pasted into `.env` or an
 * EAS variable would otherwise become part of the audience string.
 */
const WEB_CLIENT_ID_FALLBACK = "843868218772-25vfin4sglvbo1b2092j09vut1a7d3kk.apps.googleusercontent.com";

export const googleWebClientId =
  (process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ?? "").trim() || WEB_CLIENT_ID_FALLBACK;

/** iOS uses its own client id, paired with the reversed-scheme URL in app.json. */
export const googleIosClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID || "";

const GOOGLE_SIGN_IN_NATIVE_MODULE_ERROR =
  "Google Sign-In is not in this build. Open the installed Whisper development build, not Expo Go — or rebuild with `npx expo prebuild --clean --platform android && npx expo run:android`.";

/** How the sign-in ended, for the caller to route and for the log to explain. */
export type GoogleSignInFailure =
  | "cancelled"
  | "in-progress"
  | "no-play-services"
  | "developer-error"
  | "native-module-missing"
  | "supabase-refused"
  | "offline"
  | "unknown";

export type GoogleSignInResult =
  | { status: "authenticated"; userId: string; method: "native" }
  | { status: "failed"; failure: GoogleSignInFailure; /** Human copy. */ message: string; /** Raw, for the log. */ detail?: string };

let configured = false;
let signInRequestActive = false;

type GoogleSigninApi = typeof import("@react-native-google-signin/google-signin").GoogleSignin;
type GoogleSigninModule = typeof import("@react-native-google-signin/google-signin");

function getGoogleSigninModule(): GoogleSigninModule | null {
  if (Platform.OS === "web") return null;
  try {
    /* The package calls `getEnforcing("RNGoogleSignin")` at import time. Check
       non-throwingly first so Expo Go or an older development binary produces an
       actionable message instead of a TurboModule invariant. */
    if (!TurboModuleRegistry.get("RNGoogleSignin")) return null;
    return require("@react-native-google-signin/google-signin") as GoogleSigninModule;
  } catch {
    return null;
  }
}

export function isGoogleSignInAvailable() {
  return getGoogleSigninModule() !== null;
}

function getConfiguredGoogleSignin(): GoogleSigninApi | null {
  const mod = getGoogleSigninModule();
  if (!mod) return null;
  const GoogleSignin = mod.GoogleSignin;
  if (configured) return GoogleSignin;

  GoogleSignin.configure({
    webClientId: googleWebClientId,
    // Only set when the project actually has one; passing an empty string makes
    // the SDK treat iOS as unconfigured, which reads as a developer error.
    ...(Platform.OS === "ios" && googleIosClientId ? { iosClientId: googleIosClientId } : {}),
    scopes: ["profile", "email"],
    offlineAccess: false,
    /* `profile` + `email` are already granted by the picker; asking for the
       profile image as part of the token request is what forces an extra
       consent round on some Play Services versions. */
    forceCodeForRefreshToken: false,
  });
  configured = true;
  return GoogleSignin;
}

/** Configure the native picker once at application startup. */
export function configureGoogleSignIn(): void {
  try {
    getConfiguredGoogleSignin();
  } catch (cause) {
    console.error("[googleAuth] native Google Sign-In configuration failed:", cause);
  }
}

/**
 * Signups — OPEN ON NATIVE, CLOSED ON WEB. 2026-10-20.
 *
 * The web app keeps its gate (`lib/signupGate.ts`, read at
 * /complete-profile); the phone does not. That asymmetry is a product decision,
 * not an oversight, and it is expressed here rather than in a screen so no
 * future screen can quietly re-close it:
 *
 *   `SIGNUPS_OPEN` is a constant `true`. There is no env flag that turns it
 *   off, because the failure mode of a flag is exactly what happened before —
 *   a build shipped without the variable, and every new account on the phone
 *   was refused by a screen that looked like a normal signup form.
 *
 * The old `EXPO_PUBLIC_SIGNUPS_OPEN` / `EXPO_PUBLIC_SIGNUPS_CLOSED` pair is
 * gone. It also disagreed with itself: the two spellings inverted each other,
 * so a build could be open on one screen and closed on the next. `.env.example`
 * no longer lists them; an old `.env` still setting them changes nothing.
 *
 * `SIGNUPS_CLOSED` stays exported and `false` so the few call sites that
 * reference it compile, and stays a constant so none of them can gate anything.
 * `SIGNUP_GATE_COPY` is kept for the historical record — no surface renders it.
 */
export const SIGNUPS_OPEN = true;
export const SIGNUPS_CLOSED = false;

/** The copy the web gate still uses. Nothing on native renders it. */
export const SIGNUP_GATE_COPY = {
  title: "Coming Soon",
  body: "Whisper is in private testing right now, so new accounts aren't open just yet. Leave your name at the door — we're opening to everyone soon.",
  note: "Already have an account? You can still log in as normal.",
} as const;

/* ---------------------------------------------------------------------------
 * Error classification
 * ------------------------------------------------------------------------ */

type GoogleErrorish = { code?: string | number; message?: string; nativeErrorMessage?: string };

function asGoogleError(cause: unknown): GoogleErrorish | null {
  if (!cause || typeof cause !== "object") return null;
  return cause as GoogleErrorish;
}

export function classifyGoogleFailure(cause: unknown): { failure: GoogleSignInFailure; message: string; detail: string } {
  const error = asGoogleError(cause);
  const code = String(error?.code ?? "");
  const raw = [error?.message, error?.nativeErrorMessage].filter(Boolean).join(" · ");
  const detail = [code && `code=${code}`, raw].filter(Boolean).join(" ") || String(cause);

  if (/IN_PROGRESS|SIGN_IN_IN_PROGRESS/i.test(code) || /already in progress/i.test(raw)) {
    return {
      failure: "in-progress",
      message: "Google sign-in is already open. Finish or close the account picker, then try again.",
      detail,
    };
  }

  // `SIGN_IN_CANCELLED` and the old numeric 12501: a choice, not a failure.
  if (/SIGN_IN_CANCELLED|^12501$|cancel/i.test(code) || /cancel/i.test(raw)) {
    return { failure: "cancelled", message: "", detail };
  }

  if (/PLAY_SERVICES_NOT_AVAILABLE|^2$/i.test(code) || /play services/i.test(raw)) {
    return {
      failure: "no-play-services",
      message: "Google Play Services needs updating to sign in. Update it in the Play Store and try again.",
      detail,
    };
  }

  // The one from the report. It is a *configuration* problem, so the message
  // says what to fix rather than implying the user did something wrong.
  if (/DEVELOPER_ERROR|^10$/i.test(code) || /developer error/i.test(raw)) {
    return {
      failure: "developer-error",
      message:
        "Google sign-in isn't set up for this build yet. Please update Whisper or sign in with your email instead.",
      detail,
    };
  }

  if (/network|timeout|unable to resolve|offline/i.test(raw)) {
    return { failure: "offline", message: "You look offline. Connect and try again.", detail };
  }

  return { failure: "unknown", message: "Google sign-in didn't complete. Please try again.", detail };
}

/* ---------------------------------------------------------------------------
 * Door 1 — the native picker
 * ------------------------------------------------------------------------ */

async function signInWithNativePicker(): Promise<GoogleSignInResult> {
  const GoogleSignin = getConfiguredGoogleSignin();
  if (!GoogleSignin) {
    return { status: "failed", failure: "native-module-missing", message: GOOGLE_SIGN_IN_NATIVE_MODULE_ERROR };
  }

  if (Platform.OS === "android") {
    /* Throws if Play Services are missing/outdated unless we allow the recovery
       dialog — the same prompt the Capacitor plugin showed. */
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
  }

  /* ALWAYS THE ACCOUNT PICKER — 2026-10-20.
   *
   * `GoogleSignin.signIn()` reuses the account the app already holds a session
   * for. After a sign-out inside Whisper that session is still cached in Play
   * Services / the iOS credential store — signing the user out of Supabase does
   * not touch it — so "Continue with Google" resolved instantly with the last
   * account and skipped the chooser entirely. Someone who logged out and wanted
   * to come back as a different person had no way to say so.
   *
   * `signOut()` clears that cached account. It does NOT revoke the Google grant
   * (that is `revokeAccess()`, deliberately not called: revoking would drop the
   * app from the person's Google account settings every time they signed out),
   * and it is a no-op when nothing is cached. The next `signIn()` therefore has
   * no account to reuse and shows the picker, which is what the button claims.
   *
   * Wrapped: a failure here must not block sign-in. If the SDK refuses to clear
   * its cache the worst case is the old behaviour, not a dead button. */
  try {
    await GoogleSignin.signOut();
  } catch (cause) {
    console.warn("[googleAuth] could not clear the cached Google account:", cause);
  }

  const response = await GoogleSignin.signIn();
  if (response.type === "cancelled") {
    return { status: "failed", failure: "cancelled", message: "" };
  }

  const idToken = response.data.idToken;
  if (!idToken) {
    return {
      status: "failed",
      failure: "unknown",
      message: "Google didn't return a sign-in token. Please try again.",
      detail: "signIn() resolved without an idToken",
    };
  }

  const { data, error } = await withAuthTimeout("signInWithIdToken", () =>
    supabase.auth.signInWithIdToken({ provider: "google", token: idToken })
  );
  if (error) {
    console.error("[googleAuth] Supabase refused the Google id token:", error.message, {
      status: (error as { status?: number }).status,
      hint: "Usually a Supabase provider/client-id mismatch: Authentication → Providers → Google must be configured with the SAME client id the app requests the token for.",
      audience: googleWebClientId,
    });
    return {
      status: "failed",
      failure: "supabase-refused",
      message: "Google signed you in, but Whisper couldn't complete it. Please try again in a moment.",
      detail: error.message,
    };
  }

  const userId = data.user?.id ?? "";
  if (!userId) {
    return { status: "failed", failure: "unknown", message: "Sign-in returned no account.", detail: "signInWithIdToken returned no user" };
  }
  return { status: "authenticated", userId, method: "native" };
}

/* ---------------------------------------------------------------------------
 * The one native-only entry point every screen calls
 * ------------------------------------------------------------------------ */

export async function signInWithGoogle(): Promise<GoogleSignInResult> {
  if (signInRequestActive) {
    return {
      status: "failed",
      failure: "in-progress",
      message: "Google sign-in is already open. Finish or close the account picker, then try again.",
    };
  }

  signInRequestActive = true;
  try {
    return await signInWithNativePicker();
  } catch (cause) {
    const classified = classifyGoogleFailure(cause);
    if (classified.failure !== "cancelled") {
      console.error("[googleAuth] native sign-in failed:", classified.detail);
    }
    return {
      status: "failed",
      failure: classified.failure,
      message: classified.message,
      detail: classified.detail,
    };
  } finally {
    /* Cancellation, Play Services errors and Supabase refusals all restore the
       button. A retry never inherits a stuck in-progress state. */
    signInRequestActive = false;
  }
}

/**
 * Where a freshly authenticated account belongs.
 *
 * The whole point of §4: an account whose profile step is already finished must
 * never be sent back to /complete-profile. `isProfileComplete` answers `null`
 * when nobody could tell us, and `null` routes to the app — the recoverable
 * direction — exactly as the `/index` fork does.
 */
export async function destinationAfterAuth(userId: string): Promise<"/change-password" | "/complete-profile" | "/(tabs)/feed"> {
  /* A temporary password outranks both destinations, the same order the web login uses. */
  if (await mustChangePassword(userId)) return "/change-password";
  const complete = await isProfileComplete(userId);
  return complete === false ? "/complete-profile" : "/(tabs)/feed";
}
