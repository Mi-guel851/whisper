import { Platform, TurboModuleRegistry } from "react-native";

import { supabase } from "@/lib/supabase";

/**
 * Google sign-in — the native SDK path, replacing the Capacitor plugin the
 * shell used for the same job.
 *
 * The flow is the web app's native branch of `signInWithGoogle`
 * (`app/login/page.tsx`), step for step:
 *
 *   1. the native account picker (`GoogleSignin.signIn()` — the same popup
 *      `@codetrix-studio/capacitor-google-auth` produced; never a WebView);
 *   2. its `idToken`;
 *   3. `supabase.auth.signInWithIdToken({ provider: "google", token })`,
 *      which signs an existing account in *and* creates a new one — nothing
 *      in the API asks for only the first, which is why the signup gate has
 *      to exist at all.
 *
 * The client id is the web app's (`226343458064-…`, the same string the web
 * hardcodes in its Google handlers and `capacitor.config.ts` declares for
 * GoogleAuth). Override with `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` if the
 * project's OAuth client ever rotates.
 */

/** The web app's Google OAuth web client id. */
const WEB_CLIENT_ID_FALLBACK = "226343458064-tq6nf31ekoos2h6r7dk4dc1o1cobaoh5.apps.googleusercontent.com";

const webClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID || WEB_CLIENT_ID_FALLBACK;
const GOOGLE_SIGN_IN_NATIVE_MODULE_ERROR =
  "Google Sign-In's native module is missing from this app build. Expo Go does not include it. From whisper-native, run `npx expo prebuild --clean --platform android` and `npx expo run:android`, then open the installed Whisper development build.";

let configured = false;

type GoogleSigninApi = typeof import("@react-native-google-signin/google-signin").GoogleSignin;

function getGoogleSignin(): GoogleSigninApi | null {
  if (Platform.OS === "web") return null;

  try {
    /* The package calls getEnforcing("RNGoogleSignin") at import time. Check
       non-throwingly first so Expo Go / an old development binary can show a
       useful action instead of surfacing a TurboModule invariant. */
    if (!TurboModuleRegistry.get("RNGoogleSignin")) return null;
    return require("@react-native-google-signin/google-signin").GoogleSignin as GoogleSigninApi;
  } catch {
    return null;
  }
}

export function isGoogleSignInAvailable() {
  return getGoogleSignin() !== null;
}

function getConfiguredGoogleSignin(): GoogleSigninApi | null {
  const GoogleSignin = getGoogleSignin();
  if (!GoogleSignin) return null;
  if (configured) return GoogleSignin;

  GoogleSignin.configure({
    webClientId,
    scopes: ["profile", "email"],
    offlineAccess: false,
  });
  configured = true;
  return GoogleSignin;
}

export type GoogleSignInResult =
  | { cancelled: true }
  | { cancelled: false; error: string }
  | { cancelled: false; userId: string };

/** Whether new-account creation is open — the web app's `lib/signupGate.ts`. */
export const SIGNUPS_OPEN = process.env.EXPO_PUBLIC_SIGNUPS_OPEN === "true";
/** Closed is the interesting state, so most call sites read better as this. */
export const SIGNUPS_CLOSED = !SIGNUPS_OPEN;

/**
 * What the gate says, verbatim from the web's `lib/signupGate.ts`.
 *
 * Kept beside the flag rather than in the screen, for the same reason the web
 * keeps it beside its own: every surface that turns a new user away has to say
 * the same thing, and a second copy of the sentence is how the two clients start
 * disagreeing about whether the product is open.
 */
export const SIGNUP_GATE_COPY = {
  title: "Coming Soon",
  body: "Whisper is in private testing right now, so new accounts aren't open just yet. Leave your name at the door — we're opening to everyone soon.",
  note: "Already have an account? You can still log in as normal.",
} as const;

/**
 * Run the native picker and exchange the result for a Supabase session.
 *
 * Resolves with `{ cancelled: true }` when the user backs out of the picker —
 * a choice, not an error, so callers stay quiet (the web handler skips its
 * toast on the same condition). Any other failure surfaces as a message.
 */
export async function signInWithGoogle(): Promise<GoogleSignInResult> {
  try {
    const GoogleSignin = getConfiguredGoogleSignin();
    if (!GoogleSignin) {
      return { cancelled: false, error: GOOGLE_SIGN_IN_NATIVE_MODULE_ERROR };
    }
    if (Platform.OS === "android") {
      /* Throws if Play Services are missing/outdated unless we allow the
         recovery dialog — the same prompt the Capacitor plugin showed. */
      await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    }

    const response = await GoogleSignin.signIn();

    if (response.type === "cancelled") {
      return { cancelled: true };
    }

    const idToken = response.data.idToken;
    if (!idToken) {
      return { cancelled: false, error: "Google sign-in failed. No token received." };
    }

    const { data, error } = await supabase.auth.signInWithIdToken({
      provider: "google",
      token: idToken,
    });

    if (error) {
      return { cancelled: false, error: error.message };
    }

    return { cancelled: false, userId: data.user?.id ?? "" };
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Google sign-in failed.";
    /* A dismissed picker reports as a cancelled code on some SDK versions. */
    if (message.toLowerCase().includes("cancel")) {
      return { cancelled: true };
    }
    return { cancelled: false, error: message };
  }
}
