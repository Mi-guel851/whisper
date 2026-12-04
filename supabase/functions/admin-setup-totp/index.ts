/**
 * admin-setup-totp — enrolling an authenticator.
 *
 * Reached from the sign-in flow, with the challenge `admin-login` issued, when
 * the admin's `totp_enabled` is false. Two calls:
 *
 *   { challenge, action: "begin" }            → { secret, otpauth_url }
 *   { challenge, action: "confirm", code }    → { session_token, expires_at, admin }
 *
 * THE SECRET IS STORED BEFORE IT IS CONFIRMED, AND ENABLED AFTER
 *
 * `begin` encrypts the secret and writes it with `totp_enabled` still false.
 * `confirm` accepts a code generated from that secret and only then turns it
 * on. Doing it the other way round would leave an admin who closed the tab
 * mid-enrolment locked out of their own account with a secret nobody has.
 *
 * WHY THIS CANNOT BE USED TO TAKE OVER AN ACCOUNT
 *
 * The challenge is only issued after the password was verified, and it is
 * single-use per action. There is no path from a logged-in session to
 * `begin`: an admin who loses their phone has a superadmin reset the
 * authenticator from /admin/team (`reset_totp`), which is audited, revokes
 * every session, and puts them back here with a password.
 */

import {
  beginTotpSetup,
  checkTotp,
  consumeRate,
  createSession,
  enableTotp,
  errorResponse,
  findAdminById,
  jsonResponse,
  methodNotAllowed,
  publicAdmin,
  readJsonBody,
  readRequestMeta,
  recordLoginSuccess,
  requireProxy,
  serveAdmin,
  totpKey,
  writeAnonymousAudit,
  writeAudit,
} from "../_shared/adminAuth.ts";
import { permissionsFor } from "../_shared/adminRoles.ts";
import { verifyChallenge } from "../_shared/adminCore.ts";

const CODE_PATTERN = /^\d{6}$/;

serveAdmin("admin-setup-totp", async (req) => {
  if (req.method !== "POST") return methodNotAllowed(["POST"]);
  await requireProxy(req);

  const meta = readRequestMeta(req.headers);
  const body = await readJsonBody(req);

  const action = body.action === "confirm" ? "confirm" : body.action === "begin" ? "begin" : null;
  const challengeToken = typeof body.challenge === "string" ? body.challenge : "";
  if (!action || !challengeToken) {
    return errorResponse(400, "bad_request", "That request did not come through properly.");
  }

  const challenge = await verifyChallenge(challengeToken, totpKey());
  if (!challenge) {
    await writeAnonymousAudit(meta, { action: "auth.totp_challenge_invalid", status: "failed" });
    return errorResponse(401, "challenge_expired", "That sign-in attempt has expired. Start again.");
  }

  /* One nonce per action, so `begin` and `confirm` each get exactly one try
     and the pair cannot be replayed. */
  const nonceVerdict = await consumeRate(`challenge:${action}:${challenge.nonce}`, action === "begin" ? "challenge-begin" : "challenge-confirm");
  if (!nonceVerdict.allowed) {
    return errorResponse(401, "challenge_spent", "That sign-in attempt has already been used. Start again.");
  }

  const admin = await findAdminById(challenge.adminId);
  if (!admin || !admin.is_active) {
    return errorResponse(403, "not_allowed", "This admin account cannot sign in.");
  }
  if (admin.totp_enabled) {
    /* Re-enrolment is deliberately not a self-service action. A superadmin
       resets the authenticator from /admin/team, which is audited. */
    return errorResponse(409, "already_enrolled", "This account already has an authenticator. Ask a superadmin to reset it.");
  }

  if (action === "begin") {
    const budget = await consumeRate(admin.id, "totp-setup");
    if (!budget.allowed) {
      return jsonResponse(
        { error: "Too many setup attempts. Wait before trying again.", code: "rate_limited" },
        429,
        { "Retry-After": String(Math.max(1, budget.retryAfterSeconds)) }
      );
    }
    const { secret, otpauthUrl } = await beginTotpSetup(admin);
    await writeAudit(admin, meta, { action: "auth.totp_setup_started", status: "success" });
    return jsonResponse({ secret, otpauth_url: otpauthUrl });
  }

  const code = typeof body.code === "string" ? body.code.replace(/\s+/g, "") : "";
  if (!CODE_PATTERN.test(code)) {
    return errorResponse(400, "bad_request", "Enter the six-digit code from your authenticator.");
  }

  const verdict = await checkTotp(admin, code);
  if (!verdict.ok) {
    await writeAudit(admin, meta, { action: "auth.totp_setup_failed", status: "failed" });
    return errorResponse(401, "invalid_code", "That code is not correct. Check the app and try again.");
  }

  await enableTotp(admin.id, verdict.timeStep);

  /* Enrolment is the second factor, so a confirmed setup signs the admin in.
     They should not have to type the password a third time. */
  const session = await createSession(admin, meta);
  await recordLoginSuccess(admin, meta, verdict.timeStep);
  await writeAudit(admin, meta, {
    action: "auth.totp_enabled",
    status: "success",
    metadata: { session_id: session.sessionId },
  });

  return jsonResponse({
    session_token: session.token,
    expires_at: session.expiresAt,
    admin: publicAdmin(admin, permissionsFor(admin.role, true)),
  });
});
