/**
 * Masking, and the temporary-password clock, for the Edge Functions.
 *
 * The same two functions lib/admin/mask.ts and lib/admin/tempPassword.ts
 * provide to the Next.js routes. They are separate copies because the two
 * runtimes cannot import each other (Deno resolves `npm:` and `https://`; the
 * Next.js build resolves `@/`), and tests/admin-console.test.mjs checks that
 * the masking agrees — a list that masked differently in the two places would
 * leak a full address through whichever one forgot.
 */

export const TEMP_PASSWORD_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** `08031234567` → `0803•••567`. Recognisable, not usable. */
export function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 7) return phone;
  return `${digits.slice(0, 4)}•••${digits.slice(-3)}`;
}

/** `someone@gmail.com` → `s••••@gmail.com`. */
export function maskEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const at = email.indexOf("@");
  if (at <= 1) return email;
  return `${email[0]}••••${email.slice(at)}`;
}

/** True when a temporary password issued at `issuedAt` is past its useful life. */
export function isTempPasswordExpired(issuedAt: string | null | undefined): boolean {
  if (!issuedAt) return false;
  const then = new Date(issuedAt).getTime();
  if (Number.isNaN(then)) return false;
  return Date.now() - then > TEMP_PASSWORD_MAX_AGE_MS;
}
