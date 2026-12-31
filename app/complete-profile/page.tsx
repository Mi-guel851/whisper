"use client";

import { consumeSignupNext } from "@/lib/signupNext";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase/client";
import { useToast } from "@/components/ToastProvider";
import AuthShell, { AuthBrand } from "@/components/auth/AuthShell";
import AuthFormSkeleton from "@/components/auth/AuthFormSkeleton";
import AuthField from "@/components/auth/AuthField";
import ComingSoonGate from "@/components/auth/ComingSoonGate";
import CountryPhoneInput, { type CountryPhoneValue } from "@/components/CountryPhoneInput";
import PasswordStrength from "@/components/auth/PasswordStrength";
import UsernameAvailability from "@/components/UsernameAvailability";
import { useUsernameAvailability, usernameBlocksSubmit } from "@/lib/usernameAvailability";
import { PASSWORD_RULE_MESSAGE, checkPassword } from "@/lib/passwordStrength";
import { COUNTRIES } from "@/lib/countries";
import { SIGNUPS_CLOSED } from "@/lib/signupGate";
import { consumePendingConsent, grantConsent, hasCurrentConsent } from "@/lib/consent";
import Link from "next/link";
import { ArrowRight, AtSign, Lock, ShieldCheck, Loader2 } from "lucide-react";

/* No silent default: a profile that never chose a country resolves to "", and
   the form refuses to submit until the user picks one — pricing and payments
   depend on it, so it has to be their answer, not ours. */
function countryCodeFromProfile(countryName: string | null | undefined, fallbackCode: string | null | undefined) {
  if (fallbackCode) return fallbackCode;
  if (!countryName) return "";

  return COUNTRIES.find((country) => country.name === countryName)?.code || "";
}

function countryNameFromCode(countryCode: string) {
  return COUNTRIES.find((country) => country.code === countryCode)?.name || countryCode;
}

export default function CompleteProfilePage() {
  const router = useRouter();
  const { showToast } = useToast();

  const [checking, setChecking] = useState(true);
  const [gated, setGated] = useState(false);
  const [userId, setUserId] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [countryPhone, setCountryPhone] = useState<CountryPhoneValue>({
    countryCode: "",
    dialCode: "",
    phoneNumber: "",
  });
  const [loading, setLoading] = useState(false);
  const availability = useUsernameAvailability(username);

  // Recovery phrase step
  const [step, setStep] = useState<"form" | "recovery">("form");
  const [recoveryPhrase, setRecoveryPhrase] = useState("");
  const [confirmedSaved, setConfirmedSaved] = useState(false);
  const [savingPhrase, setSavingPhrase] = useState(false);

  /* Consent gate state. `consentChecked` is the box; `consentRecorded` is
     whether the row already exists server-side (it can — the native Google
     path writes it on /signup the moment the account is created). The submit
     button waits on the box, and handleSubmit waits on the row, so a UI
     check without a database row never reaches the profile update. The row
     is what the profiles trigger (202609090001) verifies when
     profile_completed flips, so these two states can disagree in only one
     direction: checked but not yet written, which submit repairs. */
  const [consentChecked, setConsentChecked] = useState(false);
  const [consentRecorded, setConsentRecorded] = useState(false);

  useEffect(() => {
    async function init() {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session) {
        router.push("/login");
        return;
      }

      const { data: profile } = await supabase
        .from("profiles")
        .select("username, profile_completed, country_code")
        .eq("id", session.user.id)
        .single();
      if (profile?.profile_completed) {
        router.push(consumeSignupNext() ?? "/dashboard");
        return;
      }

      // Phone and dial code are owner-only, never SELECT-granted for a public
      // profile row. A failed read leaves the inputs empty rather than leaking
      // another account's cached contact information.
      const { data: contact } = await supabase.rpc("my_profile_contact");
      const myContact = (contact as { country: string | null; country_code: string | null;
        dial_code: string | null; phone_number: string | null }[] | null)?.[0];

      /* The gate. This runs *after* the profile lookup on purpose: reaching here
         with `profile_completed` false is the definition of a signup in
         progress, and it's the only signal that distinguishes a brand-new
         Google account from a test account that has already onboarded. Existing
         users never get this far — the redirect above catches them first.

         The account does exist in auth.users by now; Supabase created it during
         the OAuth exchange and there is no client-side way to undo that. Signing
         out is what keeps that from mattering: without it the app would hold a
         live session for an account with no username that can never finish
         onboarding, and every guarded screen would bounce it back here forever.
         Signed out, the row is inert — and it costs nothing, because the same
         person can complete signup normally once signups reopen. */
      if (SIGNUPS_CLOSED) {
        setGated(true);
        setChecking(false);
        await supabase.auth.signOut();
        return;
      }

      setUserId(session.user.id);
      setUsername(profile?.username || "");
      setCountryPhone({
        countryCode: countryCodeFromProfile(myContact?.country, profile?.country_code ?? myContact?.country_code),
        dialCode: myContact?.dial_code || "",
        phoneNumber: myContact?.phone_number || "",
      });

      /* Consent, in priority order: an existing row (native path wrote it on
         /signup, or a re-onboarding user) → the tick that rode the OAuth
         redirect back as a sessionStorage flag → show the box unchecked. */
      if (!(await hasCurrentConsent(session.user.id))) {
        if (consumePendingConsent() && (await grantConsent())) {
          setConsentChecked(true);
          setConsentRecorded(true);
        }
      } else {
        setConsentChecked(true);
        setConsentRecorded(true);
      }

      setChecking(false);
    }

    init();
  }, [router]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    /* Consent before anything else: the profile update below is the first
       server write of onboarding, and profile_completed (a few steps later)
       is the moment the database's trigger looks for the consent row. Writing
       it here — before the username lands — means the row exists with room to
       spare, and a consent that is only a UI check can never complete an
       account. */
    if (!consentChecked) {
      showToast("Please accept the Privacy Policy and Terms to continue.");
      return;
    }
    if (!consentRecorded) {
      if (!(await grantConsent())) {
        showToast("Couldn't record your consent. Please try again.");
        return;
      }
      setConsentRecorded(true);
    }

    const cleanUsername = username.trim().toLowerCase();

    if (!/^[a-z0-9_.]{3,24}$/.test(cleanUsername)) {
      showToast("Username must be 3-24 characters: letters, numbers, underscores and dots only.");
      return;
    }

    if (!checkPassword(password).valid) {

      showToast(PASSWORD_RULE_MESSAGE);

      return;

    }

    if (password !== confirmPassword) {
      showToast("Passwords don't match.");
      return;
    }

    if (!countryPhone.countryCode) {
      showToast("Please select your country.");
      return;
    }

    if (countryPhone.phoneNumber.trim().length < 4) {
      showToast("Please enter a valid phone number.");
      return;
    }

    setLoading(true);

    const { data: existing } = await supabase
      .from("profiles")
      .select("id")
      .eq("username", cleanUsername)
      .neq("id", userId)
      .maybeSingle();

    if (existing) {
      setLoading(false);
      showToast("That username is already taken.");
      return;
    }

    const { error: passError } = await supabase.auth.updateUser({ password });

    if (passError && passError.code !== "same_password") {
      setLoading(false);
      showToast(passError.message);
      return;
    }

    const { error: profileError } = await supabase
      .from("profiles")
      .update({
        username: cleanUsername,
        country: countryNameFromCode(countryPhone.countryCode),
        country_code: countryPhone.countryCode,
        dial_code: countryPhone.dialCode,
        phone_number: countryPhone.phoneNumber,
      })
      .eq("id", userId);

    setLoading(false);

    if (profileError) {
      showToast(profileError.code === "23505" || /duplicate|unique/i.test(profileError.message)
        ? "That username is already taken."
        : profileError.message);
      return;
    }

    // Move to the mandatory recovery phrase step instead of finishing yet
    setStep("recovery");
  }

  async function handleSaveRecoveryPhrase() {
    if (recoveryPhrase.trim().length < 8) {
      showToast("Recovery phrase must be at least 8 characters.");
      return;
    }

    if (!confirmedSaved) {
      showToast("Please confirm you've saved your recovery phrase somewhere safe.");
      return;
    }

    setSavingPhrase(true);

    /* The route derives the target account from the Bearer token — not from any
       id in the body — so the fetch must carry the session. Without this it 401s
       with "Not authenticated" and the phrase never gets saved. */
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const accessToken = session?.access_token;

    const res = await fetch("/api/set-recovery-phrase", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify({ phrase: recoveryPhrase.trim() }),
    });

    const data = await res.json();

    if (!res.ok) {
      setSavingPhrase(false);
      showToast(data.error || "Something went wrong saving your recovery phrase.");
      return;
    }

    const { error: profileError } = await supabase
      .from("profiles")
      .update({ profile_completed: true })
      .eq("id", userId);

    setSavingPhrase(false);

    if (profileError) {
      showToast(profileError.message);
      return;
    }

    showToast("You're all set! 🎉");
    router.push(consumeSignupNext() ?? "/dashboard");
  }

  if (checking) {
    return (
      <AuthShell>
        <AuthFormSkeleton />
      </AuthShell>
    );
  }

  /* After the skeleton, so a gated arrival sees the loading state resolve into an
     explanation rather than a flash of the username form it can't submit. */
  if (gated) {
    return <ComingSoonGate />;
  }

  if (step === "recovery") {
    return (
      <AuthShell>
        <AuthBrand />

        <h1 className="auth-title">Set a recovery phrase</h1>
        <p className="auth-subtitle">
          Whisper doesn&apos;t use email to reset passwords, so this phrase is the only way back
          into your account. Store it somewhere safe.
        </p>

        <div className="mt-7 space-y-4">
          <AuthField
            label="Recovery phrase"
            value={recoveryPhrase}
            onChange={setRecoveryPhrase}
            placeholder="e.g. purple-ghost-echoes-42"
            required
          />

          <p className="auth-note">
            If you lose this phrase, no one — including us — can recover your account.
          </p>

          <label className="auth-check">
            <span className="auth-check-icon" aria-hidden="true">
              <ShieldCheck size={26} />
            </span>
            <input
              type="checkbox"
              checked={confirmedSaved}
              onChange={(e) => setConfirmedSaved(e.target.checked)}
            />
            <span>
              I&apos;ve saved this recovery phrase somewhere secure. I understand it cannot be
              recovered if I lose it.
            </span>
          </label>

          <button
            onClick={handleSaveRecoveryPhrase}
            disabled={savingPhrase}
            className="auth-submit"
          >
            {savingPhrase ? (
              <span className="inline-flex items-center gap-2">
                <Loader2 size={18} className="animate-spin" />
                Saving...
              </span>
            ) : (
              <>
                Finish Setup
                <ArrowRight size={18} aria-hidden />
              </>
            )}
          </button>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <AuthBrand />

      <h1 className="auth-title">One last step</h1>
      <p className="auth-subtitle">
        Pick a username, set a password, and tell us where you&apos;re based so payments land in
        the right currency.
      </p>

      <form onSubmit={handleSubmit} className="mt-7 space-y-4">
        <AuthField
          label="Username"
          icon={AtSign}
          value={username}
          onChange={(value) => setUsername(value.replace(/[^a-zA-Z0-9_.]/g, "").slice(0, 24).toLowerCase())}
          placeholder="yourname"
          autoComplete="username"
          required
        />
        {username && (
          <p className="auth-link-preview">
            <span>Your link: </span>whi-sper.me/@{username}
          </p>
        )}
        <UsernameAvailability availability={availability} onPick={setUsername} />

        <AuthField
          label="Password"
          type="password"
          icon={Lock}
          value={password}
          onChange={setPassword}
          placeholder="8+ characters, letters and numbers"
          autoComplete="new-password"
          required
        />
        <PasswordStrength password={password} />

        <AuthField
          label="Confirm password"
          type="password"
          icon={Lock}
          value={confirmPassword}
          onChange={setConfirmPassword}
          placeholder="Repeat your password"
          autoComplete="new-password"
          required
        />

        <div>
          <span className="auth-label">Country &amp; phone</span>
          <div className="auth-phone rounded-2xl border border-white/10 bg-white/5 p-4">
            <CountryPhoneInput value={countryPhone} onChange={setCountryPhone} />
          </div>
        </div>

        {/* Same treatment as the /signup gate: `auth-check` styling, unchecked
            unless a consent row already exists, and the submit button cannot
            be pressed while it is unchecked. Pre-ticked state is not
            invented — it only appears when the database already has the row. */}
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
            checked={consentChecked}
            onChange={(e) => setConsentChecked(e.target.checked)}
          />
        </label>

        <button
          type="submit"
          disabled={loading || !consentChecked || !countryPhone.countryCode || !checkPassword(password).valid || usernameBlocksSubmit(availability)}
          className="auth-submit"
        >
          {loading ? (
            <span className="inline-flex items-center gap-2">
              <Loader2 size={18} className="animate-spin" />
              Saving...
            </span>
          ) : (
            <>
              Continue
              <ArrowRight size={18} aria-hidden />
            </>
          )}
        </button>
      </form>
    </AuthShell>
  );
}
