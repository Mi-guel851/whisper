import * as Linking from "expo-linking";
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
 *   • offer a second, working door: Supabase's hosted Google OAuth over the
 *     system browser, which does not depend on an Android OAuth client being
 *     registered at all (see `signInWithGoogleBrowser`);
 *   • finish the flow the same way both doors do — session persisted, then the
 *     profile state decides the destination, never the other way round.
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

/**
 * Where the browser fallback returns to.
 *
 * `whisper://` is the scheme `app.json` declares. This exact string must be
 * present in the Supabase project's Redirect URLs allow-list
 * (Authentication → URL Configuration) — a redirect that is not listed is
 * rewritten to the Site URL and the app never receives a code, which is why the
 * message this produces says exactly that rather than "sign-in failed".
 */
export const AUTH_REDIRECT = process.env.EXPO_PUBLIC_AUTH_REDIRECT || Linking.createURL("auth-callback");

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
  | { ok: true; userId: string; method: "native" | "browser" }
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
        "Google sign-in isn't set up for this build yet. Use Continue with Google below, or sign in with your email instead.",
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
 * Door 2 — Supabase's hosted OAuth, in the system browser
 * ------------------------------------------------------------------------ */

/**
 * The fallback that works without an Android OAuth client.
 *
 * `signInWithOAuth` with `skipBrowserRedirect` hands back a URL; opening it in
 * the browser runs Google's consent there, and Supabase sends the app back to
 * `AUTH_REDIRECT` with a `code` that `exchangeCodeForSession` turns into a
 * session. Nothing in this path needs the Play Services client registration
 * that produces DEVELOPER_ERROR, which is what makes it a genuine second door
 * rather than a retry.
 *
 * It is opt-in (`EXPO_PUBLIC_GOOGLE_BROWSER_FALLBACK=1`) because it leaves the
 * app for the browser, and because it only works once
 * `whisper://auth-callback` has been added to the Supabase redirect allow-list.
 * A redirect that is not allow-listed is silently rewritten to the site URL and
 * the app never sees a code — so pretending it always works would be worse than
 * saying why it might not.
 */
export const BROWSER_FALLBACK_ENABLED = process.env.EXPO_PUBLIC_GOOGLE_BROWSER_FALLBACK === "1";

export async function signInWithGoogleBrowser(): Promise<GoogleSignInResult> {
  if (!isOnline()) {
    return { ok: false, failure: "offline", message: "You look offline. Connect and try again." };
  }

  try {
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: AUTH_REDIRECT, skipBrowserRedirect: true, queryParams: { prompt: "select_account" } },
    });

    if (error || !data?.url) {
      console.error("[googleAuth] could not start the browser flow:", error?.message, { redirectTo: AUTH_REDIRECT });
      return {
        ok: false,
        failure: "supabase-refused",
        message: "Couldn't start Google sign-in. Please try again.",
        detail: error?.message ?? "no authorization url returned",
      };
    }

    // The app comes back through the `whisper://` scheme. `openURL` starts the
    // system browser; no in-app browser module is required for the round trip.
    const result = await new Promise<string | null>((resolve) => {
      let settled = false;
      const finish = (url: string | null) => {
        if (settled) return;
        settled = true;
        subscription.remove();
        clearTimeout(timer);
        resolve(url);
      };
      const subscription = Linking.addEventListener("url", ({ url }) => {
        if (url.includes("auth-callback") || url.includes("code=")) finish(url);
      });
      // Ten minutes is generous for a password + 2FA entry and short enough that
      // a stranded listener cannot outlive the screen that opened it.
      const timer = setTimeout(() => finish(null), 10 * 60 * 1000);
      void Linking.openURL(data.url).catch(() => finish(null));
    });

    if (!result) {
      return { ok: false, failure: "cancelled", message: "" };
    }

    const code = Linking.parse(result).queryParams?.code;
    if (typeof code !== "string" || !code) {
      console.error("[googleAuth] the redirect carried no code. Add the redirect URL to Supabase → Authentication → URL Configuration → Redirect URLs:", AUTH_REDIRECT);
      return {
        ok: false,
        failure: "supabase-refused",
        message: "Google sign-in returned without finishing. Please try again.",
        detail: `no code in redirect: ${result}`,
      };
    }

    const exchanged = await supabase.auth.exchangeCodeForSession(code);
    if (exchanged.error || !exchanged.data.user) {
      console.error("[googleAuth] code exchange failed:", exchanged.error?.message);
      return {
        ok: false,
        failure: "supabase-refused",
        message: "Google signed you in, but Whisper couldn't complete it. Please try again.",
        detail: exchanged.error?.message,
      };
    }

    return { ok: true, userId: exchanged.data.user.id, method: "browser" };
  } catch (cause) {
    const classified = classifyGoogleFailure(cause);
    console.error("[googleAuth] browser flow failed:", classified.detail);
    return { ok: false, failure: classified.failure, message: classified.message, detail: classified.detail };
  }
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
 * When the native door fails for a *configuration* reason (DEVELOPER_ERROR) and
 * the browser fallback is enabled, it is tried automatically: the user asked to
 * sign in with Google, and a second door that works is a better answer than an
 * accurate explanation of why the first one does not.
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

  if (native.ok) return native;
  if (native.failure === "cancelled") return native;

  const recoverable = native.failure === "developer-error" || native.failure === "native-module-missing";
  if (recoverable && BROWSER_FALLBACK_ENABLED) {
    console.warn("[googleAuth] falling back to the browser OAuth flow:", native.detail ?? native.failure);
    return signInWithGoogleBrowser();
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
