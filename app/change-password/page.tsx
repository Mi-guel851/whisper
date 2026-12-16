"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowRight, Check, LifeBuoy, Loader2, Lock, LogOut, X } from "lucide-react";

import { supabase } from "@/lib/supabase/client";
import { safeErrorMessage } from "@/lib/safeErrorMessage";
import { useToast } from "@/components/ToastProvider";
import AuthShell, { AuthBrand } from "@/components/auth/AuthShell";
import AuthField from "@/components/auth/AuthField";
import {
  FORCED_PASSWORD_RULES,
  FORCED_PASSWORD_RULE_MESSAGE,
  checkForcedPassword,
} from "@/lib/forcedPasswordChange";
import { markPasswordChanged } from "@/lib/useForcedPasswordChange";

/**
 * Replace the temporary password an admin set.
 *
 * Reached one of two ways, and it does not care which: `app/login/page.tsx`
 * sends a freshly signed-in account here when the profile flag is set, and
 * `components/PasswordChangeGate.tsx` sends anything else here on every
 * navigation until the flag is clear. The page works standalone too, which is
 * what makes it safe to link to from the gate.
 *
 * WHY THERE IS NO NAVIGATION ON THIS PAGE
 *
 * It renders in `AuthShell`, the same frameless column every auth screen uses and
 * the only shell in the app with no nav bar, no bottom tabs and no back link.
 * That is the brief's "user is trapped here" requirement, met by construction
 * rather than by intercepting anything: there is nothing on the page to navigate
 * with, and the gate in the root layout puts them back if they type a URL.
 *
 * WHAT IT DOES ON SUBMIT, AND THE ONE PART THAT CAN HALF-FAIL
 *
 *   1. `supabase.auth.updateUser({ password })` — the real change, in GoTrue.
 *   2. Clear `must_change_password` and `temp_password_set_at` on the profile.
 *   3. Tell the gate, toast, and go to the feed.
 *
 * Step 2 can fail after step 1 succeeded — a dropped connection between the two,
 * or a deployment missing 202610060001. Redirecting to the feed in that state
 * would send the user straight back here with a password they have already
 * changed, which reads as the app being broken. So the page separates the two:
 * once the password is set, the button becomes "Try again" and retries ONLY the
 * flag clear, and says plainly what happened.
 */
export default function ChangePasswordPage() {
  const router = useRouter();
  const { showToast } = useToast();

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  /**
   * Set once GoTrue has accepted the new password. From here on the form is not
   * about the password any more — it is about clearing the flag — so the fields
   * are locked and the button's job changes.
   */
  const [passwordUpdated, setPasswordUpdated] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const check = checkForcedPassword(password);

  async function clearFlagAndFinish() {
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      setError("Your session has expired. Sign in again with your new password.");
      return false;
    }

    /* The write 202610060001 §C2 permits on one's own row and no other: the
       flag may be cleared by the account it belongs to, and only ever from
       true. A trigger refuses every other shape of this update. */
    const { error: flagError } = await supabase
      .from("profiles")
      .update({ must_change_password: false, temp_password_set_at: null })
      .eq("id", user.id);

    if (flagError) {
      setError(
        "Your new password is saved, but the temporary-password flag could not be cleared. Try again in a moment, or contact support if it keeps happening."
      );
      return false;
    }

    /* Cleared locally before the navigation, so the gate does not bounce the
       user back here in the moment between the write landing and the router
       resolving. It re-reads behind this, so a write that silently did not land
       still traps them rather than letting them through. */
    markPasswordChanged();
    showToast("Password updated successfully", { variant: "success" });
    router.replace("/dashboard");
    return true;
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);

    /* After a successful update the form is only retrying the flag clear, and
       the password fields are locked. Re-validating them would be validating a
       value that is no longer the one that matters. */
    if (passwordUpdated) {
      setLoading(true);
      await clearFlagAndFinish();
      setLoading(false);
      return;
    }

    if (!check.valid) {
      showToast(FORCED_PASSWORD_RULE_MESSAGE);
      return;
    }

    if (password !== confirm) {
      showToast("Passwords don't match.");
      return;
    }

    setLoading(true);

    const { error: updateError } = await supabase.auth.updateUser({ password });

    if (updateError) {
      setLoading(false);
      setError(safeErrorMessage(updateError));
      return;
    }

    setPasswordUpdated(true);
    const done = await clearFlagAndFinish();
    setLoading(false);
    if (!done) return;
  }

  async function signOut() {
    await supabase.auth.signOut();
    router.replace("/login");
  }

  return (
    <AuthShell>
      <AuthBrand />

      <h1 className="auth-title">Change Your Password</h1>
      <p className="auth-subtitle">You must set a new password before continuing</p>

      <form onSubmit={handleSubmit} className="mt-7 space-y-4">
        <AuthField
          label="New password"
          type="password"
          icon={Lock}
          value={password}
          onChange={setPassword}
          placeholder="At least 8 characters"
          autoComplete="new-password"
          required
        />

        <AuthField
          label="Confirm new password"
          type="password"
          icon={Lock}
          value={confirm}
          onChange={setConfirm}
          placeholder="Repeat your new password"
          autoComplete="new-password"
          required
        />

        <Requirements check={check} />

        {error && (
          <p
            role="alert"
            className="rounded-xl border border-red-500/25 bg-red-500/8 px-3.5 py-3 text-[12.5px] leading-relaxed text-red-100/90"
          >
            {error}
          </p>
        )}

        <button type="submit" disabled={loading} className="auth-submit">
          {loading ? (
            <span className="inline-flex items-center gap-2">
              <Loader2 size={18} className="animate-spin" />
              {passwordUpdated ? "Finishing up..." : "Updating..."}
            </span>
          ) : passwordUpdated ? (
            "Try again"
          ) : (
            <>
              Update Password
              <ArrowRight size={18} aria-hidden />
            </>
          )}
        </button>
      </form>

      {/* The one escape hatch, and the reason it is here rather than nowhere.
          "Trapped until you change your password" is the requirement, and it
          holds — but an account that cannot set one for any reason (a GoTrue
          policy, a dead network, a password the provider rejects) would
          otherwise sit on this page forever with no route out. Signing out is
          not navigation into the app; it is leaving. */}
      <div className="mt-6 flex items-center justify-center gap-4">
        <Link href="/contact-support" className="auth-link inline-flex items-center gap-1.5">
          <LifeBuoy size={14} />
          Contact support
        </Link>
        <button
          type="button"
          onClick={signOut}
          className="auth-link inline-flex items-center gap-1.5"
        >
          <LogOut size={14} />
          Sign out
        </button>
      </div>
    </AuthShell>
  );
}

/**
 * The three requirements, live.
 *
 * Rendered from `FORCED_PASSWORD_RULES` — the same list the predicate checks —
 * so a rule added to one and not the other is not a thing that can happen. Shown
 * from the first keystroke rather than on submit, because "at least one special
 * character" discovered after a password has been typed twice is the single most
 * annoying place to discover it.
 */
function Requirements({ check }: { check: ReturnType<typeof checkForcedPassword> }) {
  return (
    <ul className="space-y-1" aria-live="polite">
      {FORCED_PASSWORD_RULES.map((rule) => {
        const ok = check.checks[rule.key];
        return (
          <li
            key={rule.key}
            className="flex items-center gap-1.5 text-[12px]"
            style={{ color: ok ? "var(--auth-success)" : "var(--theme-text-muted, #7a7a8a)" }}
          >
            {ok ? <Check size={12} strokeWidth={3} /> : <X size={12} strokeWidth={2.5} />}
            {rule.text}
          </li>
        );
      })}
    </ul>
  );
}
