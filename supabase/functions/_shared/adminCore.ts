/**
 * The parts of the admin console's authentication that are pure decisions:
 * no database, no Deno globals, no remote imports. Everything here runs
 * unchanged in the Edge Runtime and under Node, which is what lets
 * tests/admin-console.test.mjs execute it rather than re-implement it.
 *
 * `adminAuth.ts` is the module that talks to Postgres and to GoTrue; it calls
 * into this one for every rule worth testing.
 */

import { constantTimeEqual, randomHex, sha256Hex } from "./adminCrypto.ts";
import type { AdminRole, Permission } from "./adminRoles.ts";

/** The cookie the Next.js proxy sets. The Edge Functions never see it. */
export const SESSION_COOKIE = "whisper_admin_session";

/** Idle limit: a session that has not been used for this long is dead. */
export const SESSION_IDLE_SECONDS = 8 * 60 * 60;
/** Hard cap: no session outlives this, however active it is. */
export const SESSION_MAX_SECONDS = 24 * 60 * 60;
/** How stale `last_active_at` may get before a request refreshes it. */
export const SESSION_TOUCH_INTERVAL_SECONDS = 60;
/** How long a password-verified admin has to enter their TOTP code. */
export const CHALLENGE_TTL_SECONDS = 5 * 60;

/** bcrypt work factor for session tokens. Ten is ~80 ms in the Edge Runtime. */
export const SESSION_BCRYPT_ROUNDS = 10;

/**
 * THE BUDGETS. `admin_rate_limit_consume` (202612030004) is the mechanism;
 * this is the policy, and it is the only place the numbers appear.
 *
 * `login` and `login-email` are the two that matter: five attempts per fifteen
 * minutes per address, then a thirty-minute block. An attacker who sprays one
 * password across many accounts is caught by the address bucket; one who
 * rotates addresses is caught by the account bucket.
 *
 * `verify` is high because the middleware calls it on every /admin request and
 * Next.js prefetches links: a human clicking through the console produces a
 * dozen calls a minute, and a budget sized for a human would lock an admin out
 * of their own dashboard.
 */
export const RATE_BUDGETS = {
  login: { limit: 5, windowSeconds: 900, blockSeconds: 1800 },
  "login-email": { limit: 5, windowSeconds: 900, blockSeconds: 1800 },
  api: { limit: 100, windowSeconds: 60, blockSeconds: 0 },
  "api-ip": { limit: 120, windowSeconds: 60, blockSeconds: 0 },
  verify: { limit: 300, windowSeconds: 60, blockSeconds: 0 },
  ban: { limit: 20, windowSeconds: 3600, blockSeconds: 0 },
  delete: { limit: 20, windowSeconds: 3600, blockSeconds: 0 },
  coins: { limit: 10, windowSeconds: 3600, blockSeconds: 0 },
  reset: { limit: 10, windowSeconds: 3600, blockSeconds: 0 },
  "totp-setup": { limit: 10, windowSeconds: 3600, blockSeconds: 0 },
  /* Single-use nonces. A limit of one means the first consume is allowed and
     every later one is not, which is how a login challenge becomes a thing
     that can be spent exactly once without a table of its own. */
  challenge: { limit: 1, windowSeconds: 900, blockSeconds: 0 },
  "challenge-begin": { limit: 1, windowSeconds: 900, blockSeconds: 0 },
  "challenge-confirm": { limit: 1, windowSeconds: 900, blockSeconds: 0 },
} as const;

export type RateAction = keyof typeof RATE_BUDGETS;

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

/** A query-string integer, clamped to a range, with a default for garbage. */
export function clampInt(value: string | null, fallback: number, min: number, max: number): number {
  const parsed = value === null ? Number.NaN : Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}

export function hasPermission(permissions: readonly string[], permission: Permission): boolean {
  return permissions.includes(permission);
}

/* -------------------------------------------------------------------------- */
/* Request metadata                                                           */
/* -------------------------------------------------------------------------- */

export type RequestMeta = {
  ip: string;
  userAgent: string;
  country: string | null;
};

const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const IPV6 = /^[0-9a-f:]{2,45}$/i;

function plausibleIp(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 45) return false;
  if (IPV4.test(trimmed)) return trimmed.split(".").every((part) => Number(part) <= 255);
  return IPV6.test(trimmed) && trimmed.includes(":");
}

/**
 * Who the request came from.
 *
 * The Edge Functions are only ever called by the Next.js proxy, which
 * authenticates itself with the service role key and forwards the browser's
 * address in `x-admin-client-ip`. That is the header this reads — not
 * `x-forwarded-for`, which a direct caller could set to anything. See
 * `requireProxy` in adminAuth.ts for why the proxy is the only caller.
 */
export function readRequestMeta(headers: Headers): RequestMeta {
  const forwarded = (headers.get("x-admin-client-ip") ?? "").split(",")[0] ?? "";
  const ip = plausibleIp(forwarded) ? forwarded.trim() : "0.0.0.0";
  const userAgent = (headers.get("x-admin-client-agent") ?? "").slice(0, 512);
  const country = (headers.get("x-admin-client-country") ?? "").trim().toUpperCase();
  return { ip, userAgent, country: /^[A-Z]{2}$/.test(country) ? country : null };
}

/* -------------------------------------------------------------------------- */
/* Sessions                                                                   */
/* -------------------------------------------------------------------------- */

export type SessionRow = {
  id: string;
  admin_user_id: string;
  session_token_hash: string;
  token_lookup: string;
  ip_address: string | null;
  user_agent: string | null;
  country: string | null;
  created_at: string;
  last_active_at: string;
  expires_at: string;
  revoked: boolean;
};

/** A new session token: 64 random bytes as hex. Never stored in this form. */
export function newSessionToken(): string {
  return randomHex(64);
}

export function sessionLookup(token: string): Promise<string> {
  return sha256Hex(token);
}

/**
 * Why a session cannot be used, or null when it can.
 *
 * Ordered so the most informative reason wins: a revoked session says
 * "revoked" even if its expiry has also passed.
 */
export function sessionRejection(session: SessionRow | null, now: number = Date.now()): string | null {
  if (!session) return "no_session";
  if (session.revoked) return "revoked";
  if (new Date(session.expires_at).getTime() <= now) return "expired";
  return null;
}

/** True when this request should push the idle window forward. */
export function shouldTouchSession(lastActiveAt: string, now: number = Date.now()): boolean {
  const last = new Date(lastActiveAt).getTime();
  if (!Number.isFinite(last)) return true;
  return now - last >= SESSION_TOUCH_INTERVAL_SECONDS * 1000;
}

/**
 * A user agent reduced to the two tokens that identify a browser.
 *
 * Stored next to the session so "which device is this" is answerable without
 * storing a fingerprint. Not used to bind the session — see docs/ADMIN-SECURITY.md
 * for why a user agent is not a credential.
 */
export function deviceLabel(userAgent: string): string {
  const browser = /edg\//i.test(userAgent)
    ? "Edge"
    : /opr\//i.test(userAgent)
      ? "Opera"
      : /firefox\//i.test(userAgent)
        ? "Firefox"
        : /chrome\//i.test(userAgent)
          ? "Chrome"
          : /safari\//i.test(userAgent)
            ? "Safari"
            : "Browser";
  const os = /windows/i.test(userAgent)
    ? "Windows"
    : /android/i.test(userAgent)
      ? "Android"
      : /iphone|ipad|ios/i.test(userAgent)
        ? "iOS"
        : /mac os x/i.test(userAgent)
          ? "macOS"
          : /linux/i.test(userAgent)
            ? "Linux"
            : "Unknown OS";
  return `${browser} on ${os}`;
}

/* -------------------------------------------------------------------------- */
/* The login challenge                                                        */
/* -------------------------------------------------------------------------- */

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/**
 * The HMAC key for challenges, derived from the TOTP encryption key.
 *
 * One secret, two uses, separated by a label: a challenge signature must not
 * be interchangeable with an encrypted TOTP secret even though both come from
 * the same 32 bytes. The key is high-entropy random material, so deriving
 * rather than configuring a second secret costs nothing and removes a
 * deployment step that could be skipped.
 */
async function challengeKey(encryptionKey: Uint8Array): Promise<CryptoKey> {
  const label = new TextEncoder().encode(":whisper-admin-challenge:v1");
  const material = new Uint8Array(encryptionKey.length + label.length);
  material.set(encryptionKey, 0);
  material.set(label, encryptionKey.length);
  const digest = await crypto.subtle.digest("SHA-256", material as BufferSource);
  return await crypto.subtle.importKey("raw", digest, { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}

export type Challenge = {
  /** admin_users.id */
  adminId: string;
  /** auth user id, so the GoTrue session can be dropped for the right person. */
  userId: string;
  /** Expiry, seconds since the epoch. */
  expiresAt: number;
  /** Single-use nonce. */
  nonce: string;
};

export async function signChallenge(
  challenge: Omit<Challenge, "expiresAt" | "nonce">,
  encryptionKey: Uint8Array,
  now: number = Date.now()
): Promise<string> {
  const payload: Challenge = {
    ...challenge,
    expiresAt: Math.floor(now / 1000) + CHALLENGE_TTL_SECONDS,
    nonce: randomHex(16),
  };
  const body = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign(
    "HMAC",
    await challengeKey(encryptionKey),
    new TextEncoder().encode(body) as BufferSource
  );
  return `${body}.${toBase64Url(new Uint8Array(signature))}`;
}

/**
 * A challenge is valid only if the signature verifies AND it has not expired.
 *
 * The nonce is not checked here — that is a database question (single use), and
 * `adminAuth.ts` consumes it with `admin_rate_limit_consume`. This function
 * answers "did we issue this, recently"; the database answers "has it been
 * spent".
 */
export async function verifyChallenge(
  token: string,
  encryptionKey: Uint8Array,
  now: number = Date.now()
): Promise<Challenge | null> {
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;

  const expected = new Uint8Array(
    await crypto.subtle.sign("HMAC", await challengeKey(encryptionKey), new TextEncoder().encode(parts[0]) as BufferSource)
  );
  let presented: Uint8Array;
  try {
    presented = fromBase64Url(parts[1]);
  } catch {
    return null;
  }
  if (!constantTimeEqual(toBase64Url(expected), toBase64Url(presented))) return null;

  let payload: Challenge;
  try {
    payload = JSON.parse(new TextDecoder().decode(fromBase64Url(parts[0]))) as Challenge;
  } catch {
    return null;
  }
  if (!isUuid(payload.adminId) || !isUuid(payload.userId) || typeof payload.nonce !== "string") return null;
  if (!Number.isFinite(payload.expiresAt) || payload.expiresAt * 1000 <= now) return null;
  return payload;
}

/* -------------------------------------------------------------------------- */
/* The audit trail                                                            */
/* -------------------------------------------------------------------------- */

export type AuditStatus = "success" | "failed" | "blocked";

export type AuditInput = {
  /** admin_users.id — who acted, in the console's own table. */
  adminUserId: string;
  /** auth.users.id — the same person as the product knows them. */
  userId: string;
  role: AdminRole | null;
  action: string;
  status?: AuditStatus;
  targetUserId?: string | null;
  targetTable?: string | null;
  targetId?: string | null;
  oldValue?: unknown;
  newValue?: unknown;
  metadata?: Record<string, unknown>;
  meta: RequestMeta;
};

/** Keys whose values never reach the audit trail, whatever the caller passes. */
const REDACTED_KEYS = new Set([
  "password",
  "temp_password",
  "newpassword",
  "token",
  "session_token",
  "access_token",
  "refresh_token",
  "totp_secret",
  "secret",
  "authorization",
  "pin",
  "email",
  "phone",
  "phone_number",
]);

/**
 * Copies a value for the audit trail, dropping anything that identifies a
 * person or authenticates one.
 *
 * The trail is read by every superadmin and is kept for years. An email address
 * or a phone number in `old_value` would turn it into a second copy of the user
 * base with none of the access controls — which is why the ban route has always
 * said "ids, amounts, statuses and reasons only" and this enforces it instead
 * of trusting the caller.
 */
export function sanitizeForAudit(value: unknown, depth = 0): unknown {
  if (depth > 4) return null;
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value.length > 500 ? `${value.slice(0, 500)}…` : value;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => sanitizeForAudit(item, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (REDACTED_KEYS.has(key.toLowerCase())) continue;
      out[key] = sanitizeForAudit(item, depth + 1);
    }
    return out;
  }
  return null;
}

/** The `admin_actions` row for one console action. */
export function buildAuditRow(input: AuditInput) {
  return {
    admin_id: input.userId,
    admin_user_id: input.adminUserId,
    role: input.role,
    action_type: input.action,
    status: input.status ?? "success",
    target_user_id: input.targetUserId ?? null,
    target_table: input.targetTable ?? null,
    target_id: input.targetId ?? null,
    old_value: input.oldValue === undefined ? null : sanitizeForAudit(input.oldValue),
    new_value: input.newValue === undefined ? null : sanitizeForAudit(input.newValue),
    metadata: sanitizeForAudit(input.metadata ?? {}) as Record<string, unknown>,
    ip_address: input.meta.ip,
    user_agent: input.meta.userAgent,
  };
}
