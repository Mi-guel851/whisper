/**
 * The admin allowlist, as an Edge Function can read it.
 *
 * WHY THIS IS A COPY AND NOT AN IMPORT
 *
 * `lib/admin/emails.ts` is the source of truth: it is what app/premium/page.tsx
 * uses to decide whether to show the panel shortcut, what
 * `lib/admin/auth.ts:requireAdmin` checks on every `/api/admin/*` request, and
 * what `components/admin/AdminShell.tsx` checks before it renders anything. It
 * lives in the Next.js app and imports nothing, but it is compiled by the Next
 * toolchain and is not reachable from a Deno isolate — an Edge Function cannot
 * `import "@/lib/admin/emails"` because there is no `@/` alias and no bundler
 * here.
 *
 * So the two default addresses are written down twice. The failure mode that
 * matters is a third admin added to one list and not the other, which produces
 * a Reset Password button that returns 403 — the exact failure
 * `lib/admin/emails.ts` exists to prevent inside the app. There are two things
 * that keep this copy honest, and both are deliberate:
 *
 *   1. `ADMIN_EMAILS` overrides it, exactly as it overrides the server copy.
 *      `supabase secrets set ADMIN_EMAILS=a@x.com,b@x.com` and
 *      `ADMIN_EMAILS=a@x.com,b@x.com` on the Next deployment then agree without
 *      a code change. Set both, or set neither.
 *
 *   2. `tests/admin-password-reset.test.mjs` reads both files and fails the
 *      suite when the two default lists differ. That is the check a human
 *      editing one file will not remember to run by hand.
 *
 * Everything else here mirrors the original: lowercased, trimmed, and the
 * defaults win when the variable is unset or empty rather than locking the
 * panel out.
 */

/** The accounts allowed to reset another user's password. Lowercased. */
export const DEFAULT_ADMIN_EMAILS = [
  "mfonisobassey851@gmail.com",
  "basseyaniekeme43@gmail.com",
] as const;

/**
 * The effective allowlist for an Edge Function.
 *
 * `ADMIN_EMAILS` is the same variable name the Next server reads, so one
 * `supabase secrets set` and one Vercel env var with the same name keep every
 * admin surface in step. An unset variable yields the defaults — the safe
 * direction, because the alternative is an allowlist that is silently empty.
 */
export function adminEmails(): Set<string> {
  const raw = Deno.env.get("ADMIN_EMAILS");

  const parsed = (raw ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);

  return new Set(parsed.length > 0 ? parsed : DEFAULT_ADMIN_EMAILS);
}

/** True when this email may reset another user's password. */
export function isAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return adminEmails().has(email.trim().toLowerCase());
}

/**
 * The two operator identities stay protected even if the panel allowlist
 * changes. Mirrors `isProtectedAdminEmail` in lib/admin/emails.ts, which
 * admin-ban-user uses so an operator account cannot be banned from the console.
 */
export function isProtectedAdminEmail(email: string | null | undefined): boolean {
  const normalized = email?.trim().toLowerCase();
  return Boolean(normalized && (DEFAULT_ADMIN_EMAILS as readonly string[]).includes(normalized));
}
