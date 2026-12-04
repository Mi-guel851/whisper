/**
 * admin-login — step one of signing in to the console: the password.
 *
 * WHAT COMES BACK IS NOT A SESSION
 *
 * A password alone never opens the console. It buys a five-minute, single-use
 * challenge, and `admin-verify-totp` (or `admin-setup-totp`, for an admin who
 * has not enrolled an authenticator yet) turns that into a session. So a stolen
 * password is worth nothing without the second factor, and the thing a
 * password-only attacker can reach is a rate limiter.
 *
 * THE ORDER OF THE CHECKS
 *
 *   1. The proxy gate — before anything else, so the function cannot be used
 *      as an oracle for "is this address an admin".
 *   2. Rate limits, per address and per account, before the password check.
 *   3. GoTrue's password grant, which is the only way to verify a Supabase
 *      password.
 *   4. `admin_users`: is this account an admin, is it active, is it locked.
 *
 * A wrong password and a right password for a non-admin are both refused
 * without saying which address is an admin. The difference only becomes
 * visible to someone who already holds the account's password.
 *
 * THE GOTRUE SESSION IS DELETED
 *
 * The password grant creates a real user session as a side effect.
 * `verifyPassword` drops it immediately (`admin_drop_auth_session`), so
 * signing in to the console leaves no refresh token behind and does not touch
 * the admin's own sessions in the app.
 */

import {
  consumeRate,
  errorResponse,
  findAdminByUserId,
  getSupabase,
  jsonResponse,
  methodNotAllowed,
  readJsonBody,
  readRequestMeta,
  requireProxy,
  serveAdmin,
  totpKey,
  verifyPassword,
  writeAnonymousAudit,
  writeAudit,
  type AdminRow,
} from "../_shared/adminAuth.ts";
import { signChallenge } from "../_shared/adminCore.ts";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function rateLimited(retryAfterSeconds: number): Response {
  return jsonResponse(
    { error: "Too many sign-in attempts. Wait before trying again.", code: "rate_limited" },
    429,
    { "Retry-After": String(Math.max(1, retryAfterSeconds)) }
  );
}

/** Best-effort housekeeping: one login in twenty prunes old counters. */
async function maybePurge(): Promise<void> {
  const draw = new Uint32Array(1);
  crypto.getRandomValues(draw);
  if (draw[0] % 20 !== 0) return;
  const { error } = await getSupabase().rpc("admin_purge_rate_limits");
  if (error) console.warn("[admin-login] rate-limit purge unavailable:", error.message);
}

serveAdmin("admin-login", async (req) => {
  if (req.method !== "POST") return methodNotAllowed(["POST"]);
  await requireProxy(req);

  const meta = readRequestMeta(req.headers);
  const body = await readJsonBody(req);

  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!EMAIL_PATTERN.test(email) || email.length > 254 || !password || password.length > 256) {
    return errorResponse(400, "bad_request", "Enter an email address and a password.");
  }

  const ipVerdict = await consumeRate(meta.ip, "login");
  if (!ipVerdict.allowed) return rateLimited(ipVerdict.retryAfterSeconds);

  const emailVerdict = await consumeRate(email, "login-email");
  if (!emailVerdict.allowed) return rateLimited(emailVerdict.retryAfterSeconds);

  const check = await verifyPassword(email, password);
  if (!check.ok) {
    if (check.reason === "unavailable") {
      return errorResponse(503, "auth_unavailable", "Sign-in is temporarily unavailable. Try again shortly.");
    }
    await writeAnonymousAudit(meta, { action: "auth.login_failed", status: "failed", subject: email });
    return errorResponse(401, "invalid_credentials", "That email and password do not match.");
  }

  const admin = await findAdminByUserId(check.userId);
  if (!admin) {
    /* The password was right, so the caller owns the account; saying "not an
       admin" tells them nothing they are not entitled to know, and the audit
       row is what makes a probe visible. */
    await writeAnonymousAudit(meta, { action: "auth.login_denied", status: "blocked", subject: email });
    return errorResponse(403, "not_an_admin", "This account is not an admin.");
  }

  if (!admin.is_active) {
    await writeAudit(admin, meta, { action: "auth.login_denied", status: "blocked", metadata: { reason: "inactive" } });
    return errorResponse(403, "admin_inactive", "This admin account has been deactivated.");
  }

  if (admin.locked_until && new Date(admin.locked_until).getTime() > Date.now()) {
    await writeAudit(admin, meta, { action: "auth.login_denied", status: "blocked", metadata: { reason: "locked" } });
    return errorResponse(403, "admin_locked", "This admin account is temporarily locked. Try again later.");
  }

  /* Keep the display copy of the address in step with GoTrue. Best effort: a
     failure here changes nothing about whether the login may proceed. */
  if (admin.email !== check.email) {
    const { error } = await getSupabase().from("admin_users").update({ email: check.email }).eq("id", admin.id);
    if (error) console.warn("[admin-login] could not sync the admin email:", error.message);
  }

  await writeAudit(admin, meta, { action: "auth.password_verified", status: "success" });
  await maybePurge();

  const challenge = await signChallenge({ adminId: admin.id, userId: admin.user_id }, totpKey());
  return jsonResponse({
    step: (admin as AdminRow).totp_enabled ? "totp" : "setup",
    challenge,
    email: check.email,
  });
});
