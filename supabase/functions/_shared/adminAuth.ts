/**
 * THE ADMIN CONSOLE'S AUTHENTICATION, IN ONE MODULE.
 *
 * Every `admin-*` Edge Function starts with `requireRole` (or one of the login
 * helpers below) and does nothing else until it returns. There is no second
 * implementation of "is this an admin" anywhere in the product: not an email
 * list, not a PIN, not a flag on `profiles`.
 *
 * THE SHAPE OF A REQUEST
 *
 *   browser ──cookie──▶ Next.js proxy ──x-admin-session──▶ Edge Function
 *                       (app/api/admin/console/[fn])        (this module)
 *
 * The session token lives in an httpOnly cookie, so browser JavaScript cannot
 * read it and a cross-site request cannot ride it. The proxy is the only thing
 * that can call these functions: it proves it with the service role key
 * (`isServiceRoleRequest`, the same gate the push senders use) and forwards the
 * browser's address, which is why the audit trail's IP is the admin's and not
 * the proxy's. A caller that is not the proxy gets a 403 before any database
 * work, so the functions cannot be probed from the internet.
 *
 * WHAT A SESSION IS
 *
 *   • 64 random bytes, hex, in the cookie. Never stored.
 *   • `admin_sessions.session_token_hash` — bcrypt, so a database dump does not
 *     hand over live sessions.
 *   • `admin_sessions.token_lookup` — SHA-256, the only way to find the row.
 *   • Eight hours idle, twenty-four hours absolute (admin_touch_session).
 *   • Revocable, one at a time or all at once, from /admin/settings.
 *
 * WHAT THE ROLE IS
 *
 * `admin_users.role`, read fresh on every request. Deactivating an admin or
 * changing their role takes effect on the next call, not at the next login.
 *
 * WHAT IS LOGGED
 *
 * Everything that changes state, every denied attempt, every login. The row is
 * built by `buildAuditRow`, which strips emails, phone numbers, tokens and
 * passwords from anything a caller passes — see adminCore.ts.
 */

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import bcrypt from "npm:bcryptjs@3.0.3";
import { generateSecret, generateURI, verify as verifyTotpCode } from "npm:otplib@13.6.0";

import { isServiceRoleRequest } from "./serviceRole.ts";
import {
  ADMIN_ROLES,
  permissionsFor,
  type AdminRole,
  type Permission,
} from "./adminRoles.ts";
import {
  decodeAesKey,
  decryptSecret,
  encryptSecret,
  sessionIdFromAccessToken,
} from "./adminCrypto.ts";
import {
  RATE_BUDGETS,
  SESSION_BCRYPT_ROUNDS,
  SESSION_IDLE_SECONDS,
  buildAuditRow,
  deviceLabel,
  newSessionToken,
  readRequestMeta,
  sessionLookup,
  sessionRejection,
  shouldTouchSession,
  type AuditInput,
  type RateAction,
  type RequestMeta,
  type SessionRow,
} from "./adminCore.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const TOTP_KEY_RAW = Deno.env.get("ADMIN_TOTP_ENCRYPTION_KEY") ?? "";

/** Issuer shown in the authenticator app. */
export const TOTP_ISSUER = "Whisper Admin";

/* -------------------------------------------------------------------------- */
/* Errors and responses                                                       */
/* -------------------------------------------------------------------------- */

export class ConsoleError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ConsoleError";
    this.status = status;
    this.code = code;
  }
}

const NO_STORE: Record<string, string> = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

export function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...NO_STORE, ...headers } });
}

export function errorResponse(status: number, code: string, message: string): Response {
  return jsonResponse({ error: message, code }, status);
}

export function toErrorResponse(err: unknown, scope: string): Response {
  if (err instanceof ConsoleError) return errorResponse(err.status, err.code, err.message);
  console.error(`[${scope}]`, err);
  return errorResponse(500, "server_error", "Something went wrong. Try again.");
}

/**
 * Wraps a handler with the two things every function needs and none should
 * re-implement: no CORS (the proxy is same-origin, so a browser on another
 * origin has no business here) and a catch-all that never leaks a stack trace.
 */
export function serveAdmin(scope: string, handler: (req: Request) => Promise<Response>): void {
  Deno.serve(async (req) => {
    if (req.method === "OPTIONS") return new Response(null, { status: 204 });
    try {
      return await handler(req);
    } catch (err) {
      return toErrorResponse(err, scope);
    }
  });
}

export function methodNotAllowed(allowed: string[]): Response {
  return jsonResponse({ error: `Use ${allowed.join(" or ")}.`, code: "method_not_allowed" }, 405, {
    Allow: allowed.join(", "),
  });
}

/** A JSON body, or a 400. Never a thrown SyntaxError. */
export async function readJsonBody(req: Request): Promise<Record<string, unknown>> {
  try {
    const body = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("not an object");
    return body as Record<string, unknown>;
  } catch {
    throw new ConsoleError(400, "bad_request", "That request did not come through properly.");
  }
}

/* -------------------------------------------------------------------------- */
/* Clients                                                                    */
/* -------------------------------------------------------------------------- */

let serviceClient: SupabaseClient | null = null;

/** The service-role client. Bypasses RLS; never leaves this isolate. */
export function getSupabase(): SupabaseClient {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new ConsoleError(
      503,
      "configuration_error",
      "This function is missing its Supabase environment. Redeploy it from a linked project."
    );
  }
  if (!serviceClient) {
    serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return serviceClient;
}

function anonClient(): SupabaseClient {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    throw new ConsoleError(503, "configuration_error", "This function is missing its Supabase environment.");
  }
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** The AES key for TOTP secrets, or a 503 that says exactly what to set. */
export function totpKey(): Uint8Array {
  const key = decodeAesKey(TOTP_KEY_RAW);
  if (!key) {
    throw new ConsoleError(
      503,
      "configuration_error",
      "ADMIN_TOTP_ENCRYPTION_KEY is not set (or is not 32 bytes). Generate one with `openssl rand -hex 32` and set it as a function secret."
    );
  }
  return key;
}

/* -------------------------------------------------------------------------- */
/* Rate limiting                                                              */
/* -------------------------------------------------------------------------- */

export type RateVerdict = { allowed: boolean; retryAfterSeconds: number };

/**
 * Consumes one attempt from a durable bucket.
 *
 * Credential budgets (`login`, `login-email`, `totp-setup`, `coins`, `ban`,
 * `delete`) fail CLOSED: if the limiter is unreachable, an attacker would
 * otherwise get unlimited password guesses for as long as the outage lasts.
 * Throughput budgets (`api`, `api-ip`, `verify`) fail OPEN: they exist to stop
 * floods, and turning a database hiccup into a locked-out admin would be
 * trading an availability problem for a worse one.
 */
export async function consumeRate(identifier: string, action: RateAction): Promise<RateVerdict> {
  const budget = RATE_BUDGETS[action];
  const failClosed = action !== "api" && action !== "api-ip" && action !== "verify";

  const { data, error } = await getSupabase().rpc("admin_rate_limit_consume", {
    p_identifier: identifier,
    p_action: action,
    p_limit: budget.limit,
    p_window_seconds: budget.windowSeconds,
    p_block_seconds: budget.blockSeconds,
  });

  if (error || !data || typeof data !== "object") {
    console.error(`[admin/rate-limit] ${action} unavailable:`, error?.message ?? "no data");
    if (failClosed) {
      throw new ConsoleError(503, "rate_limiter_unavailable", "Sign-in is temporarily unavailable. Try again shortly.");
    }
    return { allowed: true, retryAfterSeconds: 0 };
  }

  const verdict = data as { allowed?: unknown; retry_after_seconds?: unknown };
  return {
    allowed: verdict.allowed === true,
    retryAfterSeconds: typeof verdict.retry_after_seconds === "number" ? verdict.retry_after_seconds : 60,
  };
}

function rateLimitedResponse(verdict: RateVerdict): Response {
  return jsonResponse(
    { error: "Too many requests. Wait before trying again.", code: "rate_limited" },
    429,
    { "Retry-After": String(Math.max(1, verdict.retryAfterSeconds)) }
  );
}

/* -------------------------------------------------------------------------- */
/* The proxy gate                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Refuses any caller that is not the Next.js proxy.
 *
 * The proxy holds the service role key and sends it as its bearer token. This
 * is the same check `_shared/serviceRole.ts` makes for the push senders, and
 * it is what makes `x-admin-client-ip` trustworthy: only the proxy can set it.
 * With this in place the functions have exactly one entry point, which is also
 * the one place the same-origin and CSRF rules live.
 */
export async function requireProxy(req: Request): Promise<void> {
  if (!(await isServiceRoleRequest(req))) {
    throw new ConsoleError(403, "forbidden_caller", "The admin functions are called through the app only.");
  }
}

/* -------------------------------------------------------------------------- */
/* Admin rows                                                                 */
/* -------------------------------------------------------------------------- */

export type AdminRow = {
  id: string;
  user_id: string;
  email: string | null;
  role: AdminRole;
  is_active: boolean;
  totp_secret: string | null;
  totp_enabled: boolean;
  failed_login_attempts: number;
  locked_until: string | null;
  last_totp_step: number | null;
  last_login_at: string | null;
  last_login_ip: string | null;
  last_login_country: string | null;
  notes: string | null;
  created_at: string;
};

const ADMIN_COLUMNS =
  "id, user_id, email, role, is_active, totp_secret, totp_enabled, failed_login_attempts, locked_until, last_totp_step, last_login_at, last_login_ip, last_login_country, notes, created_at";

export async function findAdminByUserId(userId: string): Promise<AdminRow | null> {
  const { data, error } = await getSupabase()
    .from("admin_users")
    .select(ADMIN_COLUMNS)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    console.error("[admin] admin_users lookup failed:", error.message);
    throw new ConsoleError(503, "admin_table_unavailable", "The admin console is not set up on this project yet.");
  }
  return (data as AdminRow | null) ?? null;
}

export async function findAdminById(adminId: string): Promise<AdminRow | null> {
  const { data, error } = await getSupabase()
    .from("admin_users")
    .select(ADMIN_COLUMNS)
    .eq("id", adminId)
    .maybeSingle();
  if (error) {
    console.error("[admin] admin_users lookup failed:", error.message);
    throw new ConsoleError(503, "admin_table_unavailable", "The admin console is not set up on this project yet.");
  }
  return (data as AdminRow | null) ?? null;
}

/** The shape the browser is allowed to see. No secret, no lockout internals. */
export function publicAdmin(admin: AdminRow, permissions: Permission[]) {
  return {
    id: admin.id,
    /* The auth user id, because the product's own audit RPCs key on it. Not
       sensitive: it is the admin's own id, and they already know it. */
    user_id: admin.user_id,
    email: admin.email,
    role: admin.role,
    totp_enabled: admin.totp_enabled,
    permissions,
  };
}

function lockoutRejection(admin: AdminRow, now: number): string | null {
  if (!admin.is_active) return "inactive";
  if (admin.locked_until && new Date(admin.locked_until).getTime() > now) return "locked";
  if (!(ADMIN_ROLES as readonly string[]).includes(admin.role)) return "invalid_role";
  return null;
}

/* -------------------------------------------------------------------------- */
/* Sessions                                                                   */
/* -------------------------------------------------------------------------- */

export async function createSession(
  admin: AdminRow,
  meta: RequestMeta
): Promise<{ token: string; sessionId: string; expiresAt: string }> {
  const token = newSessionToken();
  const hash = await bcrypt.hash(token, SESSION_BCRYPT_ROUNDS);
  const lookup = await sessionLookup(token);
  const expiresAt = new Date(Date.now() + SESSION_IDLE_SECONDS * 1000).toISOString();

  const { data, error } = await getSupabase()
    .from("admin_sessions")
    .insert({
      admin_user_id: admin.id,
      session_token_hash: hash,
      token_lookup: lookup,
      ip_address: meta.ip,
      user_agent: meta.userAgent,
      country: meta.country,
      expires_at: expiresAt,
    })
    .select("id")
    .single();

  if (error || !data) {
    console.error("[admin] session insert failed:", error?.message);
    throw new ConsoleError(500, "session_failed", "Could not start a session. Try again.");
  }
  return { token, sessionId: (data as { id: string }).id, expiresAt };
}

export type VerifiedSession = {
  admin: AdminRow;
  session: SessionRow;
  permissions: Permission[];
  expiresAt: string;
  ipChanged: boolean;
  countryChanged: boolean;
};

/**
 * Resolves a session token to an admin, or throws.
 *
 * `budget` is the rate-limit bucket this call belongs to. The middleware's
 * `verify` budget is separate from `api` so a flood of page loads cannot
 * exhaust an admin's action budget.
 */
export async function verifySession(
  token: string,
  meta: RequestMeta,
  budget: RateAction = "verify"
): Promise<VerifiedSession> {
  if (!/^[0-9a-f]{128}$/.test(token)) {
    throw new ConsoleError(401, "invalid_session", "Sign in to the admin console.");
  }

  const verdict = await consumeRate(token.slice(0, 32), budget);
  if (!verdict.allowed) throw new RateLimited(verdict);

  const lookup = await sessionLookup(token);
  const { data, error } = await getSupabase()
    .from("admin_sessions")
    .select(
      "id, admin_user_id, session_token_hash, token_lookup, ip_address, user_agent, country, created_at, last_active_at, expires_at, revoked"
    )
    .eq("token_lookup", lookup)
    .maybeSingle();

  if (error) {
    console.error("[admin] session lookup failed:", error.message);
    throw new ConsoleError(503, "session_unavailable", "The admin console is temporarily unavailable.");
  }

  const session = (data as SessionRow | null) ?? null;
  const rejection = sessionRejection(session);
  if (rejection || !session) {
    throw new ConsoleError(401, "invalid_session", "Your session has expired. Sign in again.");
  }

  /* The hash is compared even when the row is already known to be expired or
     revoked — it is not, because those checks come first, and they are cheap.
     What matters is that a token is never accepted without the bcrypt compare. */
  const matches = await bcrypt.compare(token, session.session_token_hash);
  if (!matches) {
    throw new ConsoleError(401, "invalid_session", "Your session has expired. Sign in again.");
  }

  const admin = await findAdminById(session.admin_user_id);
  if (!admin) throw new ConsoleError(401, "invalid_session", "Your session has expired. Sign in again.");
  const locked = lockoutRejection(admin, Date.now());
  if (locked) throw new ConsoleError(403, `admin_${locked}`, "This admin account cannot be used. Contact a superadmin.");

  let expiresAt = session.expires_at;
  if (shouldTouchSession(session.last_active_at)) {
    const { data: touched, error: touchError } = await getSupabase().rpc("admin_touch_session", {
      p_session_id: session.id,
    });
    if (!touchError && typeof touched === "string") expiresAt = touched;
  }

  /* A changed address is recorded, never enforced. Mobile networks hand out new
     addresses mid-session; refusing them would sign admins out for nothing. The
     country change is the one worth a flag, because it is the shape of a stolen
     cookie being used from somewhere else. */
  const ipChanged = Boolean(session.ip_address && session.ip_address !== meta.ip);
  const countryChanged = Boolean(session.country && meta.country && session.country !== meta.country);

  return {
    admin,
    session,
    permissions: permissionsFor(admin.role, admin.totp_enabled),
    expiresAt,
    ipChanged,
    countryChanged,
  };
}

export class RateLimited extends ConsoleError {
  readonly retryAfterSeconds: number;

  constructor(verdict: RateVerdict) {
    super(429, "rate_limited", "Too many requests. Wait before trying again.");
    this.name = "RateLimited";
    this.retryAfterSeconds = verdict.retryAfterSeconds;
  }
}

export async function revokeSession(sessionId: string, reason: string): Promise<void> {
  const { error } = await getSupabase()
    .from("admin_sessions")
    .update({ revoked: true, revoked_at: new Date().toISOString(), revoked_reason: reason })
    .eq("id", sessionId)
    .eq("revoked", false);
  if (error) console.error("[admin] session revoke failed:", error.message);
}

/** Every session for an admin, optionally sparing the one making the request. */
export async function revokeAllSessions(
  adminUserId: string,
  exceptSessionId: string | null,
  reason: string
): Promise<number> {
  const query = getSupabase()
    .from("admin_sessions")
    .update({ revoked: true, revoked_at: new Date().toISOString(), revoked_reason: reason })
    .eq("admin_user_id", adminUserId)
    .eq("revoked", false);
  const { data, error } = await (exceptSessionId ? query.neq("id", exceptSessionId) : query).select("id");
  if (error) {
    console.error("[admin] revoke-all failed:", error.message);
    return 0;
  }
  return Array.isArray(data) ? data.length : 0;
}

/* -------------------------------------------------------------------------- */
/* The gate every data function starts with                                   */
/* -------------------------------------------------------------------------- */

export type AdminContext = {
  supabase: SupabaseClient;
  admin: {
    id: string;
    userId: string;
    email: string | null;
    role: AdminRole;
    totpEnabled: boolean;
    permissions: Permission[];
  };
  session: { id: string; expiresAt: string; ipChanged: boolean; countryChanged: boolean };
  meta: RequestMeta;
  /** Writes one audit row. Never throws: the action has already happened. */
  audit: (input: Omit<AuditInput, "adminUserId" | "userId" | "role" | "meta">) => Promise<void>;
};

export type AuthResult = { ok: true; ctx: AdminContext } | { ok: false; response: Response };

export function readSessionToken(req: Request): string {
  return (req.headers.get("x-admin-session") ?? "").trim();
}

/* Re-exported so the login functions read the same request metadata as the
   gate does, rather than each parsing headers its own way. */
export { readRequestMeta };
export type { RequestMeta, SessionRow };

export async function writeAudit(
  admin: AdminRow,
  meta: RequestMeta,
  input: Omit<AuditInput, "adminUserId" | "userId" | "role" | "meta">
): Promise<void> {
  const { error } = await getSupabase()
    .from("admin_actions")
    .insert(buildAuditRow({ ...input, adminUserId: admin.id, userId: admin.user_id, role: admin.role, meta }));
  if (error) console.error(`[admin] audit write failed (${input.action}):`, error.message);
}

/**
 * The gate. Returns a context or a finished response — never both — so a
 * caller cannot proceed by forgetting to check.
 *
 *   const auth = await requireRole(req, "users.ban", { action: "ban" });
 *   if (!auth.ok) return auth.response;
 *   const { supabase, admin } = auth.ctx;
 *
 * A denied attempt is written to the audit trail before the 403 is returned:
 * "who tried to do what they were not allowed to" is the question an audit log
 * exists to answer, and a permission check that fails silently is how an
 * insider finds the edge of their role.
 */
export async function requireSession(req: Request, budget: RateAction = "api"): Promise<AuthResult> {
  try {
    await requireProxy(req);
    const meta = readRequestMeta(req.headers);

    const ipVerdict = await consumeRate(meta.ip, "api-ip");
    if (!ipVerdict.allowed) return { ok: false, response: rateLimitedResponse(ipVerdict) };

    const token = readSessionToken(req);
    if (!token) {
      return { ok: false, response: errorResponse(401, "no_session", "Sign in to the admin console.") };
    }

    const verified = await verifySession(token, meta, budget);
    const { admin, session } = verified;
    return {
      ok: true,
      ctx: {
        supabase: getSupabase(),
        admin: {
          id: admin.id,
          userId: admin.user_id,
          email: admin.email,
          role: admin.role,
          totpEnabled: admin.totp_enabled,
          permissions: verified.permissions,
        },
        session: {
          id: session.id,
          expiresAt: verified.expiresAt,
          ipChanged: verified.ipChanged,
          countryChanged: verified.countryChanged,
        },
        meta,
        audit: (input) => writeAudit(admin, meta, input),
      },
    };
  } catch (err) {
    if (err instanceof RateLimited) {
      return { ok: false, response: rateLimitedResponse({ allowed: false, retryAfterSeconds: err.retryAfterSeconds }) };
    }
    if (err instanceof ConsoleError) return { ok: false, response: errorResponse(err.status, err.code, err.message) };
    console.error("[admin/requireSession]", err);
    return { ok: false, response: errorResponse(500, "server_error", "Something went wrong. Try again.") };
  }
}

export async function requireRole(
  req: Request,
  permission: Permission,
  options: { action?: RateAction } = {}
): Promise<AuthResult> {
  const auth = await requireSession(req);
  if (!auth.ok) return auth;

  const { ctx } = auth;
  if (!ctx.admin.permissions.includes(permission)) {
    await ctx.audit({
      action: `denied.${permission}`,
      status: "blocked",
      metadata: { permission, path: new URL(req.url).pathname },
    });
    return { ok: false, response: errorResponse(403, "forbidden", "Your role does not allow that.") };
  }

  if (options.action) {
    const verdict = await consumeRate(ctx.admin.id, options.action);
    if (!verdict.allowed) {
      await ctx.audit({ action: `rate_limited.${options.action}`, status: "blocked", metadata: { permission } });
      return { ok: false, response: rateLimitedResponse(verdict) };
    }
  }

  return auth;
}

/**
 * An audit row for an attempt that belongs to nobody yet: a wrong password
 * against an address that is not an admin, a TOTP code for a challenge that has
 * expired. The address is recorded as a truncated SHA-256 so repeated attempts
 * against one account are visible without the trail holding the address itself.
 */
export async function writeAnonymousAudit(
  meta: RequestMeta,
  input: { action: string; status: "failed" | "blocked"; subject?: string; metadata?: Record<string, unknown> }
): Promise<void> {
  const subject = input.subject
    ? (await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input.subject.toLowerCase())) as ArrayBuffer)
    : null;
  const subjectHash = subject
    ? Array.from(new Uint8Array(subject))
        .slice(0, 8)
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("")
    : null;

  const { error } = await getSupabase()
    .from("admin_actions")
    .insert({
      action_type: input.action,
      status: input.status,
      metadata: { ...(input.metadata ?? {}), ...(subjectHash ? { subject_hash: subjectHash } : {}) },
      ip_address: meta.ip,
      user_agent: meta.userAgent,
    });
  if (error) console.error(`[admin] audit write failed (${input.action}):`, error.message);
}

/** Superadmin-only actions are `team.manage`, which only superadmin holds. */
export function requireSuperadmin(req: Request): Promise<AuthResult> {
  return requireRole(req, "team.manage");
}

/* -------------------------------------------------------------------------- */
/* Login helpers                                                              */
/* -------------------------------------------------------------------------- */

export type PasswordCheck =
  | { ok: true; userId: string; email: string }
  | { ok: false; reason: "invalid_credentials" | "unavailable" };

/**
 * Checks an email and password against GoTrue.
 *
 * There is no other way to verify a Supabase password, and the call has a side
 * effect: it creates a real user session. That session is deleted immediately
 * afterwards with `admin_drop_auth_session`, so a console login never leaves a
 * refresh token behind and never touches the admin's own app sessions.
 */
export async function verifyPassword(email: string, password: string): Promise<PasswordCheck> {
  const { data, error } = await anonClient().auth.signInWithPassword({ email, password });
  if (error || !data?.user || !data.session) {
    if (error && /fetch|network|timeout/i.test(error.message)) {
      console.error("[admin/login] GoTrue unreachable:", error.message);
      return { ok: false, reason: "unavailable" };
    }
    return { ok: false, reason: "invalid_credentials" };
  }

  const sessionId = sessionIdFromAccessToken(data.session.access_token);
  if (sessionId) {
    const { error: dropError } = await getSupabase().rpc("admin_drop_auth_session", {
      p_session_id: sessionId,
      p_user: data.user.id,
    });
    if (dropError) console.warn("[admin/login] could not drop the GoTrue session:", dropError.message);
  } else {
    console.warn("[admin/login] GoTrue issued a token with no session_id; nothing to drop.");
  }

  return { ok: true, userId: data.user.id, email: data.user.email ?? email };
}

/** Counts a failed TOTP attempt and locks the account at the threshold. */
export async function recordTotpFailure(admin: AdminRow): Promise<void> {
  const attempts = (admin.failed_login_attempts ?? 0) + 1;
  const lockedUntil = attempts >= 5 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
  const { error } = await getSupabase()
    .from("admin_users")
    .update({ failed_login_attempts: attempts, ...(lockedUntil ? { locked_until: lockedUntil } : {}) })
    .eq("id", admin.id);
  if (error) console.error("[admin/login] could not record a failed attempt:", error.message);
}

/** The successful-login bookkeeping: counters, address, country, last step. */
export async function recordLoginSuccess(
  admin: AdminRow,
  meta: RequestMeta,
  timeStep: number | null
): Promise<void> {
  const { error } = await getSupabase()
    .from("admin_users")
    .update({
      failed_login_attempts: 0,
      locked_until: null,
      last_login_at: new Date().toISOString(),
      last_login_ip: meta.ip,
      last_login_country: meta.country,
      ...(timeStep !== null ? { last_totp_step: timeStep } : {}),
    })
    .eq("id", admin.id);
  if (error) console.error("[admin/login] could not record the login:", error.message);
}

/* -------------------------------------------------------------------------- */
/* TOTP                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Creates a secret and stores it encrypted, but does not enable it.
 *
 * `totp_enabled` stays false until a code generated from this secret verifies.
 * A secret that is stored but never confirmed would otherwise lock an admin
 * out of their own account on the next login.
 */
export async function beginTotpSetup(
  admin: AdminRow
): Promise<{ secret: string; otpauthUrl: string }> {
  const secret = generateSecret();
  const encrypted = await encryptSecret(secret, totpKey());
  const { error } = await getSupabase()
    .from("admin_users")
    .update({ totp_secret: encrypted, totp_enabled: false })
    .eq("id", admin.id);
  if (error) {
    console.error("[admin/totp] could not store the secret:", error.message);
    throw new ConsoleError(500, "totp_setup_failed", "Could not start authenticator setup. Try again.");
  }
  return {
    secret,
    otpauthUrl: generateURI({ issuer: TOTP_ISSUER, label: admin.email ?? admin.user_id, secret }),
  };
}

/**
 * Checks a code against the stored secret, refusing any step that has already
 * been used. Returns the matched step so the caller can record it.
 */
export async function checkTotp(
  admin: AdminRow,
  code: string
): Promise<{ ok: true; timeStep: number } | { ok: false }> {
  if (!admin.totp_secret) return { ok: false };
  let secret: string;
  try {
    secret = await decryptSecret(admin.totp_secret, totpKey());
  } catch (err) {
    /* A secret that will not decrypt means the key changed or the row was
       edited. Neither is something to retry around: refuse, and let a
       superadmin reset the authenticator. */
    console.error("[admin/totp] secret could not be decrypted:", err);
    return { ok: false };
  }

  /* otplib's functional `verify` is typed as the union of its TOTP and HOTP
     results, and only the TOTP one carries `timeStep`. This call is always
     TOTP — it passes `epochTolerance` and `afterTimeStep`, which HOTP has no
     use for — so the narrowed shape is the accurate one. */
  const result = (await verifyTotpCode({
    secret,
    token: code,
    epochTolerance: 30,
    ...(typeof admin.last_totp_step === "number" ? { afterTimeStep: admin.last_totp_step } : {}),
  })) as { valid: boolean; timeStep?: number };

  if (!result?.valid || typeof result.timeStep !== "number") return { ok: false };
  return { ok: true, timeStep: result.timeStep };
}

/** Turns a confirmed secret on. Called only after a code verified. */
export async function enableTotp(adminId: string, timeStep: number): Promise<void> {
  const { error } = await getSupabase()
    .from("admin_users")
    .update({ totp_enabled: true, last_totp_step: timeStep, failed_login_attempts: 0, locked_until: null })
    .eq("id", adminId);
  if (error) {
    console.error("[admin/totp] could not enable the authenticator:", error.message);
    throw new ConsoleError(500, "totp_setup_failed", "Could not finish authenticator setup. Try again.");
  }
}

/** What the session list shows: the row, minus the credential columns. */
export function publicSession(session: SessionRow, current: boolean) {
  return {
    id: session.id,
    current,
    device: deviceLabel(session.user_agent ?? ""),
    ip_address: session.ip_address,
    country: session.country,
    created_at: session.created_at,
    last_active_at: session.last_active_at,
    expires_at: session.expires_at,
    revoked: session.revoked,
  };
}
