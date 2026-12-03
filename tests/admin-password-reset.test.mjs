/**
 * Admin password reset — the parts that can be executed, executed.
 *
 * WHAT THIS FILE ACTUALLY RUNS
 *
 *   * `generateTempPassword` and `randomInt` from the Edge Function's shared
 *     module, 2,000 times, checking the contract the panel and the brief both
 *     depend on: 12 characters, all four classes present, no ambiguous glyphs,
 *     no repeats.
 *   * `checkForcedPassword`, the rule /change-password enforces.
 *   * `isTempPasswordExpired`, the 24-hour line the panel's badge and the
 *     `admin_actions` sweep both read.
 *
 * The generator lives in supabase/functions/_shared/tempPassword.ts precisely so
 * this is possible: the Edge Function's index.ts calls `Deno.serve` at module
 * scope and imports from esm.sh, so nothing outside the Edge Runtime can load
 * it. A test that could only grep its source would be asserting that a regex
 * exists, not that a password is strong.
 *
 * WHAT IT CANNOT RUN, AND SAYS SO
 *
 * The reset itself — `auth.admin.updateUserById`, the profile flag, the audit
 * row — needs a live Supabase project, and the RLS policy on `admin_actions`
 * needs a real JWT. Those are covered by source-level contracts below, which
 * check that the code calls the right thing and never writes the secret
 * anywhere. They are not a substitute for the manual pass listed at the bottom
 * of this file.
 *
 * Run: node tests/admin-password-reset.test.mjs
 */
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFile } from "node:fs/promises";

/* tests/harness/hooks.mjs resolves `@/` and .ts extensions. Its three stubs
   (@/lib/offline, @/lib/haptics, @/lib/supabase/client) are not imported by
   anything this file loads, so nothing here is doubled. */
register("./harness/hooks.mjs", import.meta.url);

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

const {
  generateTempPassword,
  randomInt,
  TEMP_PASSWORD_LENGTH,
} = await import("../supabase/functions/_shared/tempPassword.ts");
const {
  checkForcedPassword,
  FORCED_PASSWORD_RULES,
  FORCED_PASSWORD_RULE_MESSAGE,
} = await import("@/lib/forcedPasswordChange");
const { checkPassword, PASSWORD_MIN_LENGTH } = await import("@/lib/passwordStrength");
const { isTempPasswordExpired, TEMP_PASSWORD_MAX_AGE_MS } = await import(
  "@/lib/admin/tempPassword"
);

/* ========================================================================== */
/* 1. The temporary password                                                  */
/* ========================================================================== */

assert.equal(TEMP_PASSWORD_LENGTH, 12, "the brief asks for exactly 12 characters");

const UPPER = /[A-Z]/;
const LOWER = /[a-z]/;
const DIGIT = /[0-9]/;
const SYMBOL = /[^A-Za-z0-9\s]/;
/** 0/O, 1/l/I — dropped from the alphabet so an admin can read one out loud. */
const AMBIGUOUS = /[0O1lI]/;

const seen = new Set();
const SAMPLES = 2000;

for (let i = 0; i < SAMPLES; i++) {
  const pw = generateTempPassword();

  assert.equal(pw.length, TEMP_PASSWORD_LENGTH, `length: ${pw}`);
  assert.match(pw, UPPER, `no uppercase: ${pw}`);
  assert.match(pw, LOWER, `no lowercase: ${pw}`);
  assert.match(pw, DIGIT, `no digit: ${pw}`);
  assert.match(pw, SYMBOL, `no symbol: ${pw}`);
  assert.doesNotMatch(pw, AMBIGUOUS, `ambiguous glyph: ${pw}`);
  assert.ok(!/\s/.test(pw), `whitespace: ${pw}`);

  seen.add(pw);
}

/* 2,000 draws from a ~68-bit space. A collision here would mean the generator
   is not drawing from that space. */
assert.equal(seen.size, SAMPLES, "the generator repeated itself inside 2,000 draws");
console.log(`PASS ${SAMPLES} temporary passwords: 12 chars, four classes, unambiguous, no repeats`);

/* The guaranteed characters must not be parked at the front. Over 2,000
   shuffled draws the first position should see all four classes; a generator
   that appended the filler before shuffling would put a symbol there every
   time. */
const firstCharClasses = new Set();
for (let i = 0; i < 2000; i++) {
  const c = generateTempPassword()[0];
  firstCharClasses.add(UPPER.test(c) ? "U" : LOWER.test(c) ? "L" : DIGIT.test(c) ? "D" : "S");
}
assert.equal(firstCharClasses.size, 4, "the guaranteed characters are not shuffled into position");
console.log("PASS the four guaranteed characters are shuffled, not prefixed");

/* randomInt must reach the top of its range. `% max` on a 32-bit draw cannot:
   for a max that does not divide 2^32 the last residues are unreachable or
   under-represented, and 251 is chosen because 2^32 mod 251 is not 0. */
for (const max of [2, 26, 34, 251]) {
  const hits = new Set();
  for (let i = 0; i < 20_000; i++) {
    const value = randomInt(max);
    assert.ok(Number.isInteger(value) && value >= 0 && value < max, `out of range: ${value}`);
    hits.add(value);
  }
  assert.equal(hits.size, max, `randomInt(${max}) never produced every residue`);
}
assert.throws(() => randomInt(0), RangeError);
assert.throws(() => randomInt(-1), RangeError);
assert.throws(() => randomInt(1.5), RangeError);
console.log("PASS randomInt covers its whole range and rejects a non-positive or fractional max");

/* ========================================================================== */
/* 2. The rule /change-password enforces                                      */
/* ========================================================================== */

assert.equal(FORCED_PASSWORD_RULES.length, 3);
assert.deepEqual(
  FORCED_PASSWORD_RULES.map((r) => r.key),
  ["length", "digit", "symbol"],
  "the checklist and the predicate must list the same three things"
);

for (const [password, expected] of [
  ["", false],
  ["ab!1", false], // too short
  ["abcdefgh!", false], // no digit
  ["abcd1234", false], // no symbol
  ["ABCDEFG1!", true], // 9 chars, has all three
  ["abcd1234!", true],
  ["Passw0rd!2026", true],
  ["12345678!", true], // weak but legal: the rule does not ask for a letter
]) {
  assert.equal(checkForcedPassword(password).valid, expected, `checkForcedPassword(${password})`);
}

assert.equal(checkForcedPassword("").met, 0);
assert.equal(checkForcedPassword("ab!").met, 1, "symbol only");
assert.equal(checkForcedPassword("abcd1234").met, 2, "length + digit");
assert.equal(checkForcedPassword("abcd1234!").met, 3);
assert.match(FORCED_PASSWORD_RULE_MESSAGE, /8 characters/);
assert.match(FORCED_PASSWORD_RULE_MESSAGE, /number/);
assert.match(FORCED_PASSWORD_RULE_MESSAGE, /special character/);
console.log("PASS the forced-change rule: 8+ chars, a digit and a symbol, and only those");

/* The generated temp password must PASS the rule it is about to be replaced by.
   If it did not, /change-password would be showing the user a password that its
   own form would reject. */
for (let i = 0; i < 200; i++) {
  const pw = generateTempPassword();
  assert.ok(checkForcedPassword(pw).valid, `temp password fails its own rule: ${pw}`);
  assert.ok(checkPassword(pw).valid, `temp password fails the product-wide rule: ${pw}`);
}
console.log("PASS a generated temp password satisfies both the shared rule and the forced-change rule");

/* The forced rule must stay STRICTER than the shared one: something signup
   accepts without a symbol must not pass here. If this ever fails, the two
   rules have converged and this module has no reason to exist. */
assert.ok(checkPassword("abcdefgh1").valid, "the shared rule accepts a symbol-free password");
assert.ok(!checkForcedPassword("abcdefgh1").valid, "the forced rule must not");
assert.equal(PASSWORD_MIN_LENGTH, 8);
console.log("PASS the forced rule is strictly narrower than lib/passwordStrength's");

/* The shared rule is byte-identical to the native app's copy, and this feature
   must not be the thing that breaks that. */
const webRule = await read("lib/passwordStrength.ts");
const nativeRule = await read("whisper-native/lib/passwordStrength.ts");
assert.equal(webRule, nativeRule, "lib/passwordStrength.ts drifted from whisper-native's copy");
console.log("PASS lib/passwordStrength.ts is still byte-identical to whisper-native's copy");

/* ========================================================================== */
/* 3. The 24-hour line                                                        */
/* ========================================================================== */

assert.equal(TEMP_PASSWORD_MAX_AGE_MS, 24 * 60 * 60 * 1000);

const now = Date.now();
const iso = (msAgo) => new Date(now - msAgo).toISOString();

assert.equal(isTempPasswordExpired(iso(60_000)), false, "one minute old");
assert.equal(isTempPasswordExpired(iso(23 * 60 * 60 * 1000)), false, "23 hours old");
assert.equal(isTempPasswordExpired(iso(25 * 60 * 60 * 1000)), true, "25 hours old");
assert.equal(isTempPasswordExpired(null), false, "no timestamp is unknown, not expired");
assert.equal(isTempPasswordExpired(undefined), false);
assert.equal(isTempPasswordExpired("not a date"), false, "unparseable is unknown, not expired");
console.log("PASS the 24-hour expiry line, including the unknown-timestamp cases");

/* ========================================================================== */
/* 4. The two admin allowlists must agree                                     */
/* ========================================================================== */

const allowlistFrom = (source, label) => {
  const block = source.match(/DEFAULT_ADMIN_EMAILS\s*=\s*\[([\s\S]*?)\]/);
  assert.ok(block, `${label}: DEFAULT_ADMIN_EMAILS not found`);
  return [...block[1].matchAll(/"([^"]+)"/g)].map((m) => m[1].toLowerCase()).sort();
};

const nextAllowlist = allowlistFrom(await read("lib/admin/emails.ts"), "lib/admin/emails.ts");
const denoAllowlist = allowlistFrom(
  await read("supabase/functions/_shared/adminEmails.ts"),
  "supabase/functions/_shared/adminEmails.ts"
);

/* The failure this exists to catch: a third admin added to the Next copy and
   not the Deno one, which produces a Reset Password button that returns 403 —
   the exact failure lib/admin/emails.ts was written to prevent inside the app. */
assert.deepEqual(
  denoAllowlist,
  nextAllowlist,
  "the Edge Function's admin allowlist differs from lib/admin/emails.ts — " +
    "the panel would show a Reset Password button that always returns 403"
);
assert.ok(nextAllowlist.length >= 2, "an allowlist with fewer than two accounts is a mistake");
console.log(`PASS both admin allowlists agree (${nextAllowlist.length} accounts)`);

/* ========================================================================== */
/* 5. Source contracts — the parts that need a live database                  */
/* ========================================================================== */

const fn = await read("supabase/functions/admin-reset-password/index.ts");

/* The caller is validated, not decoded, and rejected with 403 rather than 401. */
assert.match(fn, /verifier\.auth\.getUser\(token\)/, "the JWT must be validated by GoTrue");
assert.ok(!/jwtVerify|decode\(/.test(fn), "decoding a JWT is not verifying one");
assert.match(fn, /isAdminEmail\(adminEmail\)/, "the allowlist must be checked");
assert.match(fn, /fail\(403, "forbidden"/, "a non-admin gets 403, not 401");
assert.ok(
  fn.indexOf("isAdminEmail(adminEmail)") < fn.indexOf('req.headers.get("x-admin-pin")'),
  "the allowlist must be checked before the PIN, so a non-admin cannot burn the PIN budget"
);
assert.match(fn, /pinMatches\(/, "the PIN must be compared in constant time");
assert.match(fn, /rateLimited\(adminId\)/, "resets must be rate-limited per admin");

/* The privileged write and the flag. */
assert.match(fn, /auth\.admin\.updateUserById\(targetUserId, \{\s*password: tempPassword/);
assert.match(fn, /must_change_password: true/);
assert.match(fn, /temp_password_set_at: new Date\(\)\.toISOString\(\)/);

/* The audit row, in the table the brief specified, with the shape it specified. */
assert.match(fn, /\.from\("admin_actions"\)\.insert\(/);
assert.match(fn, /action_type: "password_reset"/);
assert.match(fn, /target_user_id: targetUserId/);
assert.match(fn, /admin_id: adminId/);
assert.match(fn, /temp_password_set: true/);

/* And the one thing that must never happen: the secret in a log or a row. */
for (const [where, source] of [["admin_actions insert", fn]]) {
  const insert = source.slice(
    source.indexOf('.from("admin_actions").insert('),
    source.indexOf(".from(\"admin_actions\").insert(") + 700
  );
  assert.ok(!/tempPassword/.test(insert), `${where} must not contain the temporary password`);
}
assert.match(fn, /return json\(200, \{\s*success: true,\s*temp_password: tempPassword/,
  "the password is returned exactly once, in the success response");
assert.ok(!/console\.(log|info|warn|error)\([^)]*tempPassword/.test(fn),
  "the temporary password must never be logged");
console.log("PASS the Edge Function validates, authorizes, writes, audits and never persists the secret");

/* --- Migrations ----------------------------------------------------------- */

const m1 = await read("supabase/migrations/202610060001_profiles_must_change_password.sql");
assert.match(m1, /add column if not exists must_change_password\s+boolean default false/);
assert.match(m1, /add column if not exists temp_password_set_at\s+timestamptz/);
assert.match(m1, /guard_profiles_password_flag_trigger/, "a trigger must guard the flag");
assert.match(m1, /errcode = 'WH004'/, "client writes of the flag are refused with a code");
assert.match(m1, /pending_reset/, "the read models gained the filter the panel chip uses");
assert.match(m1, /must_change_password\s+boolean,\s*\n\s*temp_password_set_at\s+timestamptz/,
  "admin_users_page must return the two new columns");
/* Rebuilt functions get default grants, which on Supabase means PUBLIC. */
assert.ok(
  m1.indexOf("revoke all on function %s from anon") > m1.indexOf("create or replace function public.admin_users_page"),
  "the rebuilt read models must be re-revoked from anon and authenticated"
);

const m2 = await read("supabase/migrations/202610060002_admin_actions.sql");
assert.match(m2, /create table if not exists public\.admin_actions/);
assert.match(m2, /admin_id\s+uuid references public\.profiles\(id\) on delete set null/);
assert.match(m2, /action_type\s+text not null/);
assert.match(m2, /target_user_id uuid references public\.profiles\(id\) on delete set null/);
assert.match(m2, /metadata\s+jsonb default '\{\}'::jsonb/);
assert.match(m2, /alter table public\.admin_actions enable row level security/);
assert.match(m2, /create policy "Admins can read admin_actions"/);
assert.match(m2, /for select/, "the only policy is a SELECT — no client can write the trail");
assert.match(m2, /current_setting\('app\.admin_emails', true\)/);
assert.ok(!/for insert|for update|for delete/i.test(m2), "no write policy may exist on admin_actions");
assert.match(m2, /revoke insert, update, delete, truncate, references, trigger/,
  "DML is revoked from anon and authenticated as well as blocked by RLS");
assert.match(m2, /create or replace function public\.flag_stale_temp_passwords/);
assert.match(m2, /interval '24 hours'/);
assert.match(m2, /'temp_password_expired'/);
assert.match(m2, /a\.created_at > p\.temp_password_set_at/, "the sweep must not log the same expiry twice");
assert.match(m2, /revoke all on function public\.flag_stale_temp_passwords\(interval\) from public, anon, authenticated/);
console.log("PASS both migrations: schema, guards, grants, RLS and the idempotent 24-hour sweep");

/* --- The panel ------------------------------------------------------------ */

const users = await read("app/admin/users/page.tsx");
assert.match(users, /Reset Password/, "the Users table must offer a reset per row");
assert.match(users, /<ResetPasswordDialog/);
assert.match(users, /<TempPasswordDialog/);
assert.match(users, /pending_reset/, "the pending-reset filter chip");
assert.match(users, /must_change_password/, "the row shows the flag");

const confirm = await read("components/admin/ResetPasswordDialog.tsx");
assert.match(confirm, /Reset password for @\$\{username\}\?/);
assert.match(confirm, /temporary password and must change it on next login/);
assert.match(confirm, />\s*Cancel\s*</);
assert.match(confirm, /"Confirm"/);
assert.match(confirm, /Loader2[^]*animate-spin/, "the button shows a spinner while it works");
assert.match(confirm, /dismissOnBackdrop=\{!busy\}/, "the dialog cannot be dismissed mid-reset");

const shown = await read("components/admin/TempPasswordDialog.tsx");
assert.match(shown, /Password Reset Successfully/);
assert.match(shown, /Temporary password for/);
assert.match(shown, /font-mono/, "the password is shown in a monospace face");
assert.match(shown, /Copy to clipboard/);
assert.match(shown, /copyText\(/, "copying must use lib/clipboard, which survives the Android WebView");
assert.match(shown, /Send this to the user via DM or support chat/);
assert.match(shown, />\s*Close\s*</);
assert.match(shown, /dismissOnBackdrop=\{false\}/, "a stray backdrop click must not destroy the only copy");

const detail = await read("app/admin/users/[id]/page.tsx");
assert.match(detail, /Reset Password/, "the detail page offers the same reset");
assert.match(detail, /<TempPasswordDialog/);

const client = await read("lib/admin/resetPassword.ts");
assert.match(client, /functions\.invoke<ResetPasswordResult>\("admin-reset-password"/);
assert.match(client, /"x-admin-pin": getStoredPin\(\) \?\? ""/, "the PIN travels in a header, not a body");
assert.match(client, /clearStoredPin\(\)/, "a 401 clears the PIN, as adminFetch does");
assert.match(client, /if \(!payload\.temp_password\)/, "a 200 with no password must fail loudly");

/* The list endpoint must not send what its own header promises it never sends. */
const listRoute = await read("app/api/admin/users/route.ts");
assert.match(listRoute, /const \{ email, phone_number, \.\.\.rest \}/,
  "the unmasked email and phone are pulled out of every row");
assert.ok(!/\.\.\.row,/.test(listRoute), "the row must not be spread back into the response");
assert.match(listRoute, /sweepStaleTempPasswordsSoon\(\)/);
assert.match(listRoute, /temp_password_expired/);

/* --- The gate and the page ------------------------------------------------ */

const layout = await read("app/layout.tsx");
assert.match(layout, /import AppExperienceBoundary from "@\/components\/AppExperienceBoundary"/);
const experienceBoundary = await read("components/AppExperienceBoundary.tsx");
assert.match(experienceBoundary, /import PasswordChangeGate from "@\/components\/PasswordChangeGate"/);
assert.ok(experienceBoundary.includes("<PasswordChangeGate />"), "the gate must be mounted in the shared app boundary");
assert.ok(
  experienceBoundary.indexOf("<PasswordChangeGate />") < experienceBoundary.indexOf("<BanGate />"),
  "the ban notice must render above the password notice"
);

const gate = await read("components/PasswordChangeGate.tsx");
assert.match(gate, /"\/change-password"/, "/change-password is exempt, or the gate loops forever");
assert.match(gate, /"\/contact-support"/, "the support escape hatch must stay reachable");
assert.match(gate, /"\/login"/);
assert.match(gate, /z-\[9500\]/, "below BanGate's z-[10000]");
assert.match(gate, /router\.replace\("\/change-password"\)/);

const page = await read("app/change-password/page.tsx");
assert.match(page, /Change Your Password/);
assert.match(page, /You must set a new password before continuing/);
assert.match(page, /Update Password/);
assert.match(page, /supabase\.auth\.updateUser\(\{ password \}\)/);
assert.match(page, /must_change_password: false/);
assert.match(page, /temp_password_set_at: null/);
assert.match(page, /Password updated successfully/);
assert.match(page, /router\.replace\("\/dashboard"\)/);
assert.match(page, /markPasswordChanged\(\)/, "the gate must be told before the navigation lands");
assert.match(page, /AuthShell/, "the auth shell has no navigation, which is the requirement");
assert.match(page, /autoComplete="new-password"/);
/* After GoTrue accepts the new password the page flips `passwordUpdated` and
   only then attempts the flag clear, so a failed clear is retried as a flag
   clear and not as a second password change. */
const flagSetAt = page.indexOf("setPasswordUpdated(true)");
const clearAfterFlag = page.indexOf("clearFlagAndFinish()", flagSetAt);
assert.ok(flagSetAt !== -1, "the page must record that GoTrue accepted the password");
assert.ok(clearAfterFlag !== -1,
  "the flag clear must follow setPasswordUpdated(true), not precede it");

const login = await read("app/login/page.tsx");
assert.match(login, /must_change_password/, "login routes a flagged account to /change-password");
assert.match(login, /"\/change-password"/);
assert.ok(
  login.includes('.select("must_change_password")'),
  "the flag must be read in its own query, so a missing column cannot break the profile read"
);

const hook = await read("lib/useForcedPasswordChange.ts");
assert.match(hook, /onSessionChange/, "the cache must follow sign-in and sign-out");
assert.match(hook, /if \(error\) return CLEAR/, "a missing column must not lock everyone out");

console.log("PASS the panel, the gate, the login path and the change-password page contracts");

console.log(`
STILL REQUIRES A LIVE PROJECT (not covered here):
  1. supabase db push, then supabase functions deploy admin-reset-password
  2. supabase secrets set ADMIN_GRANT_PIN=<the Next deployment's value>
  3. Reset a real account from /admin/users and confirm the modal shows a
     password that actually signs that account in — on web AND on native, since
     GoTrue is shared and this is the point of the feature.
  4. Confirm the account lands on /change-password on its next sign-in, and that
     every other route bounces back to it.
  5. As anon and authenticated: insert into admin_actions is denied,
     flag_stale_temp_passwords() is denied, and admin_users_page is denied.
`);
