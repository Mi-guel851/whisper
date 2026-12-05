"use client";

import { Suspense, useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { KeyRound, Loader2, ShieldCheck, Smartphone } from "lucide-react";

import { AdminButton, adminInputClass } from "@/components/admin/primitives";
import { AdminRequestError, consoleFetch } from "@/lib/admin/consoleClient";
import { ADMIN_LOGIN_LEGACY_PATH, ADMIN_LOGIN_PATH } from "@/lib/admin/routes";

/**
 * Signing in to the admin console.
 *
 * THREE SCREENS, ONE PAGE
 *
 *   1. The password. `admin-login` checks it against GoTrue and answers with a
 *      five-minute, single-use challenge — not a session.
 *   2. The authenticator code. `admin-verify-totp` spends the challenge and
 *      returns the session token, which the proxy puts in an httpOnly cookie.
 *   3. Enrolment, for an admin who has no authenticator yet. `admin-setup-totp`
 *      issues a secret, and only a code generated from that secret turns it on.
 *
 * A password alone never opens the console, and the browser never holds a
 * credential: there is no token in state, in storage, or in the URL.
 *
 * The page lives outside `/admin` (see `ADMIN_LOGIN_PATH`). It renders in the
 * root layout, not the admin one, so nothing here depends on an identity.
 */

type Step = "password" | "totp" | "setup";

type LoginResponse = { step: "totp" | "setup"; challenge: string; email: string };
type SetupResponse = { secret: string; otpauth_url: string };
type SessionResponse = { new_country?: boolean };

/** Where to go after signing in. Only an /admin path, so this cannot be an open redirect. */
function safeNext(value: string | null): string {
  if (!value) return "/admin";
  const path = value.startsWith("/") && !value.startsWith("//") ? value : "/admin";
  /* The gate can hand back this page's own address (the old one, as `next`,
     when a bookmark pointed there). Signing in and landing on the sign-in
     form again is not what anyone meant. */
  const backToSignIn = [ADMIN_LOGIN_PATH, ADMIN_LOGIN_LEGACY_PATH].some(
    (signIn) => path === signIn || path.startsWith(`${signIn}?`)
  );
  return backToSignIn ? "/admin" : path;
}

function errorText(err: unknown): string {
  if (err instanceof AdminRequestError) return err.message;
  return "Couldn't reach the server. Check your connection and try again.";
}

export default function AdminLoginPage() {
  /* `useSearchParams` opts a statically rendered page into client rendering, and
     Next.js requires a boundary for it. This segment is rendered on demand
     (see `layout.tsx`), so the boundary is belt and braces rather than a
     workaround. */
  return (
    <Suspense fallback={<main className="min-h-screen theme-bg-gradient" />}>
      <AdminLoginForm />
    </Suspense>
  );
}

function AdminLoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = useMemo(() => safeNext(searchParams.get("next")), [searchParams]);
  const unavailable = searchParams.get("error") === "unavailable";

  const [step, setStep] = useState<Step>("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [challenge, setChallenge] = useState("");
  const [setup, setSetup] = useState<SetupResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(
    unavailable ? "The console could not be reached a moment ago. Try again." : null
  );

  const finish = useCallback(
    (result: SessionResponse) => {
      /* `router.replace` re-fetches the route, and that request goes through
         the middleware again — which is what makes the layout render with the
         identity the new cookie belongs to. */
      if (result.new_country) {
        setNotice("Signed in from a country this account has not used before. This has been logged.");
      }
      router.replace(next);
      router.refresh();
    },
    [next, router]
  );

  const submitPassword = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      setBusy(true);
      setError(null);
      try {
        const result = await consoleFetch<LoginResponse>("admin-login", {
          method: "POST",
          body: { email, password },
        });
        setChallenge(result.challenge);
        setPassword("");
        if (result.step === "setup") {
          const enrolment = await consoleFetch<SetupResponse>("admin-setup-totp", {
            method: "POST",
            body: { challenge: result.challenge, action: "begin" },
          });
          setSetup(enrolment);
          setStep("setup");
        } else {
          setStep("totp");
        }
      } catch (err) {
        setError(errorText(err));
      } finally {
        setBusy(false);
      }
    },
    [email, password]
  );

  const submitCode = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      setBusy(true);
      setError(null);
      try {
        const result = await consoleFetch<SessionResponse>(
          step === "setup" ? "admin-setup-totp" : "admin-verify-totp",
          {
            method: "POST",
            body:
              step === "setup"
                ? { challenge, action: "confirm", code }
                : { challenge, code },
          }
        );
        finish(result);
      } catch (err) {
        setError(errorText(err));
        /* A spent or expired challenge cannot be retried: the nonce is gone.
           Start again rather than leave an admin typing codes into a dead form. */
        if (err instanceof AdminRequestError && /expired|already been used/i.test(err.message)) {
          setStep("password");
          setChallenge("");
          setSetup(null);
        }
      } finally {
        setBusy(false);
      }
    },
    [challenge, code, finish, step]
  );

  return (
    <main className="grid min-h-screen place-items-center px-5 py-12 theme-bg-gradient text-[var(--admin-text)]">
      <div className="w-full max-w-sm rounded-[1.75rem] border border-[var(--admin-line)] bg-[var(--admin-surface)] p-7">
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-purple-500/15">
          {step === "password" ? (
            <ShieldCheck size={26} className="text-purple-300" />
          ) : (
            <Smartphone size={26} className="text-purple-300" />
          )}
        </div>

        {step === "password" && (
          <form onSubmit={submitPassword} className="mt-4 text-center">
            <h1 className="text-xl font-black">Admin sign in</h1>
            <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--admin-muted)]">
              Use your Whisper account. You will be asked for an authenticator code next.
            </p>

            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="Email"
              autoFocus
              autoComplete="username"
              aria-label="Email"
              className={`${adminInputClass} mt-5`}
            />
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Password"
              autoComplete="current-password"
              aria-label="Password"
              className={`${adminInputClass} mt-2.5`}
            />

            {error && (
              <p role="alert" className="mt-3 text-[12.5px] font-semibold text-red-300">
                {error}
              </p>
            )}
            {notice && !error && (
              <p className="mt-3 text-[12.5px] text-[var(--admin-muted)]">{notice}</p>
            )}

            <AdminButton
              type="submit"
              variant="primary"
              disabled={busy || !email.trim() || !password}
              className="mt-4 w-full"
            >
              {busy ? <Loader2 size={14} className="animate-spin" /> : <KeyRound size={14} />}
              {busy ? "Checking…" : "Continue"}
            </AdminButton>

            <Link
              href="/dashboard"
              className="mt-4 block text-[12.5px] font-semibold text-[var(--admin-muted)] hover:text-[var(--admin-text)]"
            >
              Back to Whisper
            </Link>
          </form>
        )}

        {step === "totp" && (
          <form onSubmit={submitCode} className="mt-4 text-center">
            <h1 className="text-xl font-black">Authenticator code</h1>
            <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--admin-muted)]">
              Enter the six-digit code from your authenticator app.
            </p>

            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
              placeholder="123456"
              autoFocus
              autoComplete="one-time-code"
              aria-label="Authenticator code"
              className={`${adminInputClass} mt-5 text-center text-lg tracking-[0.4em]`}
            />

            {error && (
              <p role="alert" className="mt-3 text-[12.5px] font-semibold text-red-300">
                {error}
              </p>
            )}

            <AdminButton type="submit" variant="primary" disabled={busy || code.length !== 6} className="mt-4 w-full">
              {busy ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={14} />}
              {busy ? "Verifying…" : "Sign in"}
            </AdminButton>

            <button
              type="button"
              onClick={() => {
                setStep("password");
                setCode("");
                setError(null);
              }}
              className="mt-4 text-[12.5px] font-semibold text-[var(--admin-muted)] hover:text-[var(--admin-text)]"
            >
              Use a different account
            </button>
          </form>
        )}

        {step === "setup" && setup && (
          <form onSubmit={submitCode} className="mt-4 text-center">
            <h1 className="text-xl font-black">Set up your authenticator</h1>
            <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--admin-muted)]">
              Scan this with an authenticator app, then enter the code it shows. The console stays
              locked until a code from this secret works.
            </p>

            <div className="mx-auto mt-4 w-fit rounded-2xl bg-white p-3">
              <QRCodeSVG value={setup.otpauth_url} size={168} level="M" />
            </div>

            <p className="mt-3 text-[11px] font-semibold uppercase tracking-wide text-[var(--admin-muted)]">
              Or enter this key by hand
            </p>
            <p className="mt-1 select-all break-all rounded-xl border border-[var(--admin-line)] px-3 py-2 font-mono text-[12px]">
              {setup.secret}
            </p>

            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
              placeholder="123456"
              autoFocus
              autoComplete="one-time-code"
              aria-label="Authenticator code"
              className={`${adminInputClass} mt-4 text-center text-lg tracking-[0.4em]`}
            />

            {error && (
              <p role="alert" className="mt-3 text-[12.5px] font-semibold text-red-300">
                {error}
              </p>
            )}

            <AdminButton type="submit" variant="primary" disabled={busy || code.length !== 6} className="mt-4 w-full">
              {busy ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={14} />}
              {busy ? "Verifying…" : "Finish setup"}
            </AdminButton>
          </form>
        )}
      </div>
    </main>
  );
}
