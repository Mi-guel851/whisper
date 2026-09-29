import { Platform, TurboModuleRegistry } from "react-native";

import { supabase } from "@/lib/supabase";
import { isOnline } from "@/lib/net";
import { isProfileComplete } from "@/lib/profile";

/**
 * Google sign-in.
 *
 * WHAT WAS ACTUALLY BROKEN
 *
 * The account chooser worked, and then the flow died with "Developer Error" —
 * Google's `DEVELOPER_ERROR` (status code 10). That error is not a code bug and
 * cannot be caught and retried away: it means the OAuth client ids in play do
 * not belong to the same Google Cloud project that signed the app.
 *
 * It is reproducible from the two files in this repo:
 *
 *   `google-services.json`  →  project_number 843868218772 ("whisper-8390a"),
 *                              package com.whisper.app, `"oauth_client": []` —
 *                              an empty list, so there is no Android OAuth
 *                              client registered for this package at all.
 *   `lib/googleAuth.ts`     →  webClientId 226343458064-… , a client in a
 *                              *different* project entirely.
 *
 * GoogleSignIn hands the picker's result to the app, the app asks Play Services
 * for an ID token for `aud = 226343458064-…`, the Android app is not registered
 * in that project, and Play Services answers DEVELOPER_ERROR. Exactly the
 * observed sequence.
 *
 * THE RESOLUTION (2026-09-28, done in the consoles — not in this repo)
 *
 *   • the SHA-1 `E2:E2:86:…:A2` is registered on the Firebase Android app in
 *     project 843868218772, so an Android OAuth client now exists for
 *     `com.whisper.app` and `google-services.json` can carry it in `oauth_client`;
 *   • a **web** client was created in that same project —
 *     `843868218772-25vfin4sglvbo1b2092j09vut1a7d3kk` — and is what
 *     `WEB_CLIENT_ID_FALLBACK` below now points at, so the `aud` of the ID token
 *     and the project that signed the app are the same project;
 *   • both that web client and the Android client are in the Supabase project's
 *     Google provider *Authorized Client IDs*, which is where `signInWithIdToken`
 *     checks the audience, and `whisper://auth-callback` is in its Redirect URLs.
 *
 * `google-services.json` in this repo must still be the file re-downloaded
 * *after* the fingerprint was added: the copy here had `"oauth_client": []`, and
 * an empty list is the DEVELOPER_ERROR above. `npm run check:env` says so in
 * one line, and `tests/google-signin.test.mjs` holds the ids in agreement.
 *
 * WHAT THIS FILE FIXES, AND WHAT IT CANNOT
 *
 * It can, and now does:
 *
 *   • read both client ids from the environment so a rotated or corrected
 *     project is a build-time change rather than a source edit;
 *   • classify every failure — cancelled / no Play Services / developer error /
 *     Supabase refusal / offline — and log the underlying code and message. A
 *     user never sees the words "developer error";
 *   • use Google's native account picker only; there is no browser redirect
 *     fallback and no OAuth credential carried through an external URL;
 *   • persist the returned ID token through Supabase, then let profile state
 *     decide the destination.
 *
 * It cannot create the missing OAuth client. `scripts/check-env.mjs` now fails
 * the build when the ids and `google-services.json` disagree, and prints the
 * one-line fix, so this can never silently ship again.
 */

/**
 * The web (server) OAuth client id.
 *
 * `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` is authoritative; the literal is the value
 * the web app and the old Capacitor shell used, kept so an unconfigured build
 * behaves exactly as before rather than throwing.
 */
const WEB_CLIENT_ID_FALLBACK = "843868218772-25vfin4sglvbo1b2092j09vut1a7d3kk.apps.googleusercontent.com";

export const googleWebClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID || WEB_CLIENT_ID_FALLBACK;

/** iOS uses its own client id, paired with the reversed-scheme URL in app.json. */
export const googleIosClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID || "";

const GOOGLE_SIGN_IN_NATIVE_MODULE_ERROR =
  "Google Sign-In is not in this build. Open the installed Whisper development build, not Expo Go — or rebuild with `npx expo prebuild --clean --platform android && npx expo run:android`.";

/** How the sign-in ended, for the caller to route and for the log to explain. */
export type GoogleSignInFailure =
  | "cancelled"
  | "no-play-services"
  | "developer-error"
  | "native-module-missing"
  | "supabase-refused"
  | "offline"
  | "unknown";

export type GoogleSignInResult =
  | { ok: true; userId: string; method: "native" }
  | { ok: false; failure: GoogleSignInFailure; /** Human copy. */ message: string; /** Raw, for the log. */ detail?: string };

let configured = false;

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
 * Whether new-account creation is open — the web app's `lib/signupGate.ts`.
 *
 * ONE SOURCE OF TRUTH, TWO SPELLINGS. The web reads
 * `NEXT_PUBLIC_SIGNUPS_OPEN === "true"`; the native `.env.example` also
 * documented an inverse `EXPO_PUBLIC_SIGNUPS_CLOSED`, and the signup screen
 * read *that* one directly — so a build could be open on one screen and closed
 * on the next. Both spellings are accepted here, the open flag wins, and every
 * screen now imports `SIGNUPS_CLOSED` from this module.
 */
const SIGNUPS_OPEN_FLAG = process.env.EXPO_PUBLIC_SIGNUPS_OPEN === "true";
const SIGNUPS_FORCE_CLOSED =
  process.env.EXPO_PUBLIC_SIGNUPS_CLOSED === "1" || process.env.EXPO_PUBLIC_SIGNUPS_CLOSED === "true";

export const SIGNUPS_OPEN = SIGNUPS_OPEN_FLAG && !SIGNUPS_FORCE_CLOSED;
/** Closed is the interesting state, so most call sites read better as this. */
export const SIGNUPS_CLOSED = !SIGNUPS_OPEN;

/**
 * What the gate says, verbatim from the web's `lib/signupGate.ts`.
 *
 * Kept beside the flag rather than in the screen, for the same reason the web
 * keeps it beside its own: every surface that turns a new user away has to say
 * the same thing, and a second copy of the sentence is how the two clients
 * start disagreeing about whether the product is open.
 */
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
    return { ok: false, failure: "native-module-missing", message: GOOGLE_SIGN_IN_NATIVE_MODULE_ERROR };
  }

  if (Platform.OS === "android") {
    /* Throws if Play Services are missing/outdated unless we allow the recovery
       dialog — the same prompt the Capacitor plugin showed. */
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
  }

  const response = await GoogleSignin.signIn();
  if (response.type === "cancelled") {
    return { ok: false, failure: "cancelled", message: "" };
  }

  const idToken = response.data.idToken;
  if (!idToken) {
    return {
      ok: false,
      failure: "unknown",
      message: "Google didn't return a sign-in token. Please try again.",
      detail: "signIn() resolved without an idToken",
    };
  }

  const { data, error } = await supabase.auth.signInWithIdToken({ provider: "google", token: idToken });
  if (error) {
    console.error("[googleAuth] Supabase refused the Google id token:", error.message, {
      status: (error as { status?: number }).status,
      hint: "Usually a Supabase provider/client-id mismatch: Authentication → Providers → Google must be configured with the SAME client id the app requests the token for.",
      audience: googleWebClientId,
    });
    return {
      ok: false,
      failure: "supabase-refused",
      message: "Google signed you in, but Whisper couldn't complete it. Please try again in a moment.",
      detail: error.message,
    };
  }

  const userId = data.user?.id ?? "";
  if (!userId) {
    return { ok: false, failure: "unknown", message: "Sign-in returned no account.", detail: "signInWithIdToken returned no user" };
  }
  return { ok: true, userId, method: "native" };
}

/* ---------------------------------------------------------------------------
 * The one entry point every screen calls
 * ------------------------------------------------------------------------ */

/**
 * Run the picker and exchange the result for a Supabase session.
 *
 * A cancelled picker resolves as `{ failure: "cancelled" }` — a choice, not an
 * error, so callers stay quiet (the web handler skips its toast on the same
 * condition).
 *
 * Whisper's mobile Google flow uses only the native account picker. If the
 * build is misconfigured, it returns an actionable error without opening a
 * browser or handing credentials through a URL.
 */
export async function signInWithGoogle(): Promise<GoogleSignInResult> {
  let native: GoogleSignInResult;
  try {
    native = await signInWithNativePicker();
  } catch (cause) {
    const classified = classifyGoogleFailure(cause);
    console.error("[googleAuth] native sign-in threw:", classified.detail);
    native = { ok: false, failure: classified.failure, message: classified.message, detail: classified.detail };
  }

  return native;
}

/**
 * Where a freshly authenticated account belongs.
 *
 * The whole point of §4: an account whose profile step is already finished must
 * never be sent back to /complete-profile. `isProfileComplete` answers `null`
 * when nobody could tell us, and `null` routes to the app — the recoverable
 * direction — exactly as the `/index` fork does.
 */
export async function destinationAfterAuth(userId: string): Promise<"/complete-profile" | "/(tabs)/feed"> {
  const complete = await isProfileComplete(userId);
  return complete === false ? "/complete-profile" : "/(tabs)/feed";
}
