"use client";

import { supabase } from "@/lib/supabase/client";
import { authRedirectOrigin } from "@/lib/siteUrl";
import { safeErrorMessage } from "@/lib/safeErrorMessage";
import { useToast } from "@/components/ToastProvider";
import AuthShell, { AuthBrand } from "@/components/auth/AuthShell";
import AuthFormSkeleton from "@/components/auth/AuthFormSkeleton";
import ComingSoonGate from "@/components/auth/ComingSoonGate";
import GoogleMark from "@/components/auth/GoogleMark";
import { SIGNUPS_CLOSED } from "@/lib/signupGate";
import { grantConsent, markConsentPending } from "@/lib/consent";
import { consumeSignupNext, rememberSignupNext } from "@/lib/signupNext";
import { Capacitor } from "@capacitor/core";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { Loader2, ChevronLeft, ShieldCheck } from "lucide-react";
import { shouldShowPlatformChoice } from "@/lib/platformChoice";

export default function SignupPage() {
  const { showToast } = useToast();
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  /* Unchecked by default on purpose: a pre-ticked box is a consent screen in
     name only. The button below stays disabled while it is unchecked, and the
     real gate is server-side (the profiles trigger in 202609090001 refuses to
     complete an account with no consent row), so this state is friction, not
     enforcement. */
  const [agreed, setAgreed] = useState(false);
  const gateChecked = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );

  // Enforce the "Continue on site or Download app" choice before the Google step.
  // Native shell never sees the gate; web sees it exactly once (stored in localStorage).
  // Preserve recipient context from a public whisper link (/signup?next=/u/…)
  // across the OAuth round trip; validated to a /u/ path in lib/signupNext.
  useEffect(() => {
    try { rememberSignupNext(new URLSearchParams(window.location.search).get("next")); } catch {}
  }, []);

  useEffect(() => {
    if (SIGNUPS_CLOSED) return;
    let isNative = false;
    try { isNative = Capacitor.isNativePlatform(); } catch {}
    if (shouldShowPlatformChoice(isNative)) {
      router.replace("/choose-platform");
      return;
    }
  }, [router]);

  /* Return before any of the Google machinery is reachable.
     Not a disabled button: `signInWithOAuth` is what *creates* the account, so
     the correct place to stop is in front of the call, not on the control that
     happens to trigger it. See lib/signupGate.ts. */
  if (SIGNUPS_CLOSED) {
    return <ComingSoonGate />;
  }

  if (!gateChecked) {
    return (
      <AuthShell>
        <AuthFormSkeleton />
      </AuthShell>
    );
  }

  async function registerFcmToken() {
    const isNative = Capacitor.isNativePlatform();
    if (!isNative) return;

    try {
      const { PushNotifications } = await import("@capacitor/push-notifications");

      const permission = await PushNotifications.requestPermissions();
      if (permission.receive !== "granted") return;

      await PushNotifications.register();

      PushNotifications.addListener("registration", async (token) => {
        /* AUDIT 2026-10-06 §4: never log the token value — see the note in
           app/FcmTokenSync.tsx. */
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

  async function signupWithGoogle() {
    setLoading(true);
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
          showToast("Google sign-in failed. Please try again.");
          setLoading(false);
          return;
        }

        const { data, error } = await supabase.auth.signInWithIdToken({
          provider: "google",
          token: idToken,
        });

        if (error) {
          showToast(safeErrorMessage(error));
          setLoading(false);
          return;
        }

        /* The account exists now, so the consent row can be written here rather
           than on /complete-profile. Awaiting it (one cheap RPC) keeps the
           checkbox already ticked when onboarding continues. A failure must
           not fail the sign-in: the person just consented, and /complete-profile
           re-shows the checkbox if the row is missing. */
        if (agreed) {
          await grantConsent().catch(() => {});
        }

        const { data: profile } = await supabase
          .from("profiles")
          .select("profile_completed")
          .eq("id", data.user?.id)
          .maybeSingle();

        await registerFcmToken();

        if (profile?.profile_completed) {
          router.push(consumeSignupNext() ?? "/dashboard");
        } else {
          router.push("/complete-profile");
        }

      } catch (err: unknown) {
        setLoading(false);
        const message = err instanceof Error ? err.message : "Google sign-in was cancelled.";
        console.error("[Google Sign-In]", err);
        if (!message.toLowerCase().includes("cancel")) {
          showToast(message);
        }
      }
      return;
    }

    /* The OAuth round trip leaves the device and returns to /complete-profile
       with no React state left behind, so the tick travels as a sessionStorage
       flag that /complete-profile consumes when it writes the consent row. The
       flag is a hint only — the profiles trigger is the gate. The caller is
       only reachable with the box ticked (the button is disabled otherwise). */
    if (agreed) markConsentPending();

    /* Canonical origin on the retired host, this origin on preview/localhost
       (lib/siteUrl.ts) — never a token in a query string. */
    const redirectTo = `${authRedirectOrigin()}/complete-profile`;
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo,
        /* The account picker, always — same reasoning as app/login/page.tsx.
           Creating a second account on a device that is already signed into a
           Google session was impossible before this: Google reused the cached
           account and the "new" sign-up landed on the existing profile. */
        queryParams: { prompt: "select_account" },
      },
    });

    if (error) {
      showToast(safeErrorMessage(error));
      setLoading(false);
    }
  }

  return (
    <AuthShell>
      <Link href="/login" className="auth-back mb-4 self-start" aria-label="Back to login">
        <ChevronLeft size={20} aria-hidden />
      </Link>

      <AuthBrand />

      <h1 className="auth-title">Create your account</h1>
      <p className="auth-subtitle">Join in under a minute. Get your own Whisper link — no real name needed.</p>

      <div className="mt-8 space-y-3">
        {/* `auth-check` is the form-checkbox treatment already used by the
            recovery-phrase confirmation, so the gate reads as part of the same
            form rather than a foreign widget. */}
        <label className="auth-check">
          <span className="auth-check-icon" aria-hidden="true">
            <ShieldCheck size={26} />
          </span>
          <span className="auth-check-copy">
            <span className="auth-check-title">Privacy &amp; Terms</span>
            <span>
              I agree to Whisper&apos;s{" "}
              <Link href="/privacy" className="auth-link">
                Privacy Policy
              </Link>{" "}
              and{" "}
              <Link href="/terms" className="auth-link">
                Terms
              </Link>
              .
            </span>
          </span>
          <input
            type="checkbox"
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
          />
        </label>

        <button
          onClick={signupWithGoogle}
          disabled={loading || !agreed}
          className="auth-google"
        >
          {loading ? (
            <span className="inline-flex items-center gap-2">
              <Loader2 size={18} className="animate-spin" />
              Connecting...
            </span>
          ) : (
            <>
              <GoogleMark />
              <span className="auth-google-sep" aria-hidden />
              Continue with Google
            </>
          )}
        </button>
      </div>

      <p className="auth-footnote">
        Already have an account?{" "}
        <Link href="/login" className="auth-link">
          Login
        </Link>
      </p>
    </AuthShell>
  );
}
