"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabase/client";
import { authRedirectOrigin } from "@/lib/siteUrl";
import { safeErrorMessage } from "@/lib/safeErrorMessage";
import { useToast } from "@/components/ToastProvider";
import AuthShell, { AuthBrand } from "@/components/auth/AuthShell";
import AuthField from "@/components/auth/AuthField";
import GoogleMark from "@/components/auth/GoogleMark";
import { SIGNUPS_CLOSED } from "@/lib/signupGate";
import { Mail, Lock, Loader2, ArrowRight, KeyRound } from "lucide-react";
import { Capacitor } from "@capacitor/core";

export default function LoginPage() {
  const router = useRouter();
  const { showToast } = useToast();
  const [loadingGoogle, setLoadingGoogle] = useState(false);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  async function registerFcmToken() {
    const isNative = Capacitor.isNativePlatform();
    if (!isNative) return;

    try {
      const { PushNotifications } = await import("@capacitor/push-notifications");

      const permission = await PushNotifications.requestPermissions();
      if (permission.receive !== "granted") return;

      await PushNotifications.register();

      PushNotifications.addListener("registration", async (token) => {
        /* AUDIT 2026-10-06 §4: never log the token value. See the same note
           in app/FcmTokenSync.tsx — an FCM token is a push credential and this
           file runs inside the Capacitor WebView, where console.log reaches
           Android logcat. */
        console.log("FCM token registered");

        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
          await supabase
            .from("profiles")
            .update({ fcm_token: token.value })
            .eq("id", user.id);
        }
      });

      PushNotifications.addListener("registrationError", (err) => {
        console.error("FCM registration error:", err);
      });

    } catch (err) {
      console.error("Push notification setup failed:", err);
    }
  }

  async function signInWithGoogle() {
    /* Google is the same call on both screens: `signInWithOAuth` signs in an
       existing account and creates a new one, with nothing in the API to ask for
       only the first. So while signups are closed this button can't be offered
       here either — it would be the side door around /signup's gate.

       Email and password below are untouched, which is what keeps the test
       accounts working: those already exist, so they need no creation path. */
    if (SIGNUPS_CLOSED) {
      router.push("/signup");
      return;
    }

    setLoadingGoogle(true);
    const isNative = Capacitor.isNativePlatform();

    if (isNative) {
      try {
        const { GoogleAuth } = await import("@codetrix-studio/capacitor-google-auth");

        await GoogleAuth.initialize({
          clientId: "226343458064-tq6nf31ekoos2h6r7dk4dc1o1cobaoh5.apps.googleusercontent.com",
          scopes: ["profile", "email"],
        });

        const googleUser = await GoogleAuth.signIn();

        const idToken = googleUser?.authentication?.idToken;
        if (!idToken) {
          showToast("Google sign-in failed. No token received.");
          setLoadingGoogle(false);
          return;
        }

        const { data, error } = await supabase.auth.signInWithIdToken({
          provider: "google",
          token: idToken,
        });

        if (error) {
          showToast(safeErrorMessage(error));
          setLoadingGoogle(false);
          return;
        }

        const { data: profile } = await supabase
          .from("profiles")
          .select("profile_completed")
          .eq("id", data.user?.id)
          .maybeSingle();

        /* Separate query rather than one combined select: on a deployment that
           has not had 202610060001 applied, `must_change_password` does not
           exist, and adding it to the select above would fail the whole read —
           sending every completed account to /complete-profile. A failure here
           only means "not flagged". */
        let googleMustChange = false;
        if (data.user?.id) {
          const { data: flagRow } = await supabase
            .from("profiles")
            .select("must_change_password")
            .eq("id", data.user.id)
            .maybeSingle();
          googleMustChange = flagRow?.must_change_password === true;
        }

        await registerFcmToken();

        /* Same ordering as the password path: a temporary password outranks
           both destinations, because an account that has not replaced one
           should not be dropped into onboarding holding a secret an admin can
           still see in a DM. */
        router.push(
          googleMustChange
            ? "/change-password"
            : profile?.profile_completed
              ? "/dashboard"
              : "/complete-profile"
        );

      } catch (err: unknown) {
        setLoadingGoogle(false);
        const message = err instanceof Error ? err.message : "Google sign-in failed.";
        console.error("[Google Sign-In]", err);
        if (!message.toLowerCase().includes("cancel")) {
          showToast(message);
        }
      }
      return;
    }

    /* Canonical origin on the retired host, this origin on preview/localhost
       (lib/siteUrl.ts) — never a token in a query string. */
    const redirectTo = `${authRedirectOrigin()}/complete-profile`;
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo,
        /* ALWAYS THE ACCOUNT PICKER — 2026-10-20.
         *
         * "Continue with Google" used to hand the whole flow to Google with no
         * prompt parameter, so a browser that still held a Google session for
         * the account someone just signed out of silently reused it: one tap,
         * no chooser, straight back into the same profile. That is correct
         * behaviour for a "remember me" button and wrong for a door labelled
         * "Continue with Google" — the person is usually on this screen BECAUSE
         * they want a different account.
         *
         * `prompt=select_account` is Google's own parameter for this: the
         * chooser is shown even when exactly one session is available, with an
         * "Use another account" row inside it. It does not change consent, does
         * not request extra scopes, and does not affect the redirect back to
         * /complete-profile. */
        queryParams: { prompt: "select_account" },
      },
    });

    if (error) {
      showToast(safeErrorMessage(error));
      setLoadingGoogle(false);
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);

    const { data, error } = await supabase.auth.signInWithPassword({ email, password });

    if (error) {
      setLoading(false);
      showToast(safeErrorMessage(error));
      return;
    }

    /* An admin may have reset this password while the account was signed out.
       Read the flag here rather than letting PasswordChangeGate catch it on the
       next navigation, for two reasons: the toast should say "set a new
       password" and not "welcome back", and the redirect should land on
       /change-password directly instead of painting the dashboard and then
       pulling it away.

       Queried by the id GoTrue just returned rather than through the cached
       session, because `onAuthStateChange` may not have fired yet and a stale
       cache would read as "not flagged". */
    let mustChange = false;
    if (data?.user?.id) {
      const { data: profile } = await supabase
        .from("profiles")
        .select("must_change_password")
        .eq("id", data.user.id)
        .maybeSingle();
      mustChange = profile?.must_change_password === true;
    }

    setLoading(false);

    if (mustChange) showToast("Set a new password to continue.");
    await registerFcmToken();
    router.push(mustChange ? "/change-password" : "/dashboard");
  }

  return (
    <AuthShell>
      <AuthBrand />

      <h1 className="auth-welcome">Welcome back</h1>
      <p className="auth-welcome-sub">Log in to your Whisper account.</p>

      <form onSubmit={handleLogin} className="mt-7 space-y-4">
        <AuthField
          label="Email"
          type="email"
          icon={Mail}
          value={email}
          onChange={setEmail}
          placeholder="you@example.com"
          autoComplete="email"
          inputMode="email"
          required
        />

        <div>
          <AuthField
            label="Password"
            type="password"
            icon={Lock}
            value={password}
            onChange={setPassword}
            placeholder="••••••••"
            autoComplete="current-password"
            required
          />

          <div className="mt-2 text-right">
            <Link href="/forgot-password" className="auth-link">
              Forgot password?
            </Link>
          </div>
        </div>

        <button type="submit" disabled={loading} className="auth-submit">
          {loading ? (
            <span className="inline-flex items-center gap-2">
              <Loader2 size={18} className="animate-spin" />
              Signing in...
            </span>
          ) : (
            <>
              Sign In
              <ArrowRight size={18} aria-hidden />
            </>
          )}
        </button>
      </form>

      {/* Hidden rather than disabled while signups are closed. A greyed-out
          Google button invites a tap and then explains nothing; the guard in
          `signInWithGoogle` stays as the backstop for any path that still
          reaches it. The divider goes with it — "or" with nothing after it. */}
      {!SIGNUPS_CLOSED && (
        <>
          <div className="auth-divider">
            <span>or continue with</span>
          </div>

          <div className="auth-secondary-row">
            <button
              onClick={signInWithGoogle}
              disabled={loadingGoogle}
              className="auth-google"
              aria-label="Continue with Google"
            >
              {loadingGoogle ? <Loader2 size={20} className="animate-spin" /> : <GoogleMark size={22} />}
              Continue with Google
            </button>

            <Link href="/forgot-password" className="auth-secondary">
              <KeyRound size={18} aria-hidden />
              Recovery Key
            </Link>
          </div>
        </>
      )}

      <p className="auth-footnote">
        Don&apos;t have an account?{" "}
        <Link href="/signup" className="auth-link">
          Create one
        </Link>
      </p>
    </AuthShell>
  );
}
