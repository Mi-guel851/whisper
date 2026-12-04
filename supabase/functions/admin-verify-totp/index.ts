/**
 * admin-verify-totp — step two of signing in: the authenticator code.
 *
 * Takes the challenge `admin-login` issued and a six-digit code, and returns
 * the one thing the rest of the console runs on: a session token. The Next.js
 * proxy puts it in an httpOnly cookie and the browser never sees it.
 *
 * THREE THINGS MAKE A CHALLENGE SINGLE-USE
 *
 *   • The HMAC signature, so it cannot be forged.
 *   • A five-minute expiry, so an intercepted one goes stale.
 *   • The nonce, spent through `admin_rate_limit_consume` with a limit of one.
 *
 * And the code itself is single-use too: `admin_users.last_totp_step` records
 * the step that was accepted, and a later attempt at the same step or earlier
 * is refused. A code seen over a shoulder works for thirty seconds and then
 * never again.
 *
 * A NEW COUNTRY IS FLAGGED, NOT BLOCKED
 *
 * An admin travelling, or on a VPN, signs in from somewhere new every week.
 * Refusing that would be theatre. The login succeeds, the response carries
 * `new_country`, the UI shows it, and the audit trail keeps both countries.
 */

import {
  checkTotp,
  consumeRate,
  createSession,
  errorResponse,
  findAdminById,
  jsonResponse,
  methodNotAllowed,
  publicAdmin,
  readJsonBody,
  readRequestMeta,
  recordLoginSuccess,
  recordTotpFailure,
  requireProxy,
  serveAdmin,
  totpKey,
  writeAnonymousAudit,
  writeAudit,
} from "../_shared/adminAuth.ts";
import { permissionsFor } from "../_shared/adminRoles.ts";
import { verifyChallenge } from "../_shared/adminCore.ts";

const CODE_PATTERN = /^\d{6}$/;

function rateLimited(retryAfterSeconds: number): Response {
  return jsonResponse(
    { error: "Too many sign-in attempts. Wait before trying again.", code: "rate_limited" },
    429,
    { "Retry-After": String(Math.max(1, retryAfterSeconds)) }
  );
}

serveAdmin("admin-verify-totp", async (req) => {
  if (req.method !== "POST") return methodNotAllowed(["POST"]);
  await requireProxy(req);

  const meta = readRequestMeta(req.headers);
  const body = await readJsonBody(req);

  const challengeToken = typeof body.challenge === "string" ? body.challenge : "";
  const code = typeof body.code === "string" ? body.code.replace(/\s+/g, "") : "";
  if (!challengeToken || !CODE_PATTERN.test(code)) {
    return errorResponse(400, "bad_request", "Enter the six-digit code from your authenticator.");
  }

  const ipVerdict = await consumeRate(meta.ip, "login");
  if (!ipVerdict.allowed) return rateLimited(ipVerdict.retryAfterSeconds);

  const challenge = await verifyChallenge(challengeToken, totpKey());
  if (!challenge) {
    await writeAnonymousAudit(meta, { action: "auth.totp_challenge_invalid", status: "failed" });
    return errorResponse(401, "challenge_expired", "That sign-in attempt has expired. Start again.");
  }

  /* Spend the nonce. A second use of the same challenge is refused here, before
     any code is compared, so a replay cannot even test a guess. */
  const nonceVerdict = await consumeRate(`challenge:${challenge.nonce}`, "challenge");
  if (!nonceVerdict.allowed) {
    return errorResponse(401, "challenge_spent", "That sign-in attempt has already been used. Start again.");
  }

  const admin = await findAdminById(challenge.adminId);
  if (!admin || !admin.is_active || !admin.totp_enabled) {
    await writeAnonymousAudit(meta, { action: "auth.totp_denied", status: "blocked", subject: challenge.adminId });
    return errorResponse(403, "not_allowed", "This admin account cannot sign in.");
  }
  if (admin.locked_until && new Date(admin.locked_until).getTime() > Date.now()) {
    return errorResponse(403, "admin_locked", "This admin account is temporarily locked. Try again later.");
  }

  const verdict = await checkTotp(admin, code);
  if (!verdict.ok) {
    await recordTotpFailure(admin);
    await writeAudit(admin, meta, { action: "auth.totp_failed", status: "failed" });
    return errorResponse(401, "invalid_code", "That code is not correct.");
  }

  const newCountry = Boolean(admin.last_login_country && meta.country && admin.last_login_country !== meta.country);
  const session = await createSession(admin, meta);
  await recordLoginSuccess(admin, meta, verdict.timeStep);

  await writeAudit(admin, meta, {
    action: "auth.login",
    status: "success",
    metadata: {
      session_id: session.sessionId,
      ...(newCountry ? { new_country: true, previous_country: admin.last_login_country } : {}),
    },
  });

  return jsonResponse({
    session_token: session.token,
    expires_at: session.expiresAt,
    admin: publicAdmin(admin, permissionsFor(admin.role, admin.totp_enabled)),
    new_country: newCountry,
  });
});
