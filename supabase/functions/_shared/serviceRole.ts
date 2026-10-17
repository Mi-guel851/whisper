/**
 * THE CALLER GATE FOR EVERY PUSH SENDER.
 *
 * WHY THIS EXISTS
 *
 * Supabase's `verify_jwt` on a deployed function accepts ANY valid JWT — an
 * ordinary signed-in user's token is one of them. These functions trust the
 * `record` (or the recipient list) in the request body to decide WHO gets
 * notified, so an ungated endpoint lets any signed-in user forge pushes:
 * attacker-chosen title and body, delivered to any recipient, at any rate,
 * under Whisper's own branding. That is a phishing channel wearing our name,
 * and it burns the FCM quota while it runs.
 *
 * The only legitimate caller is the database: the pg_net trigger
 * (`public.post_to_edge_function`) or a database webhook, and both authenticate
 * with the service role key. So the gate requires exactly that key, compared on
 * SHA-256 digests so the comparison does not leak the key byte by byte through
 * timing.
 *
 * FAIL CLOSED
 *
 * A deployment where neither service key is configured gets `false` and a 401,
 * never an open endpoint. The functions that use it already need the key to talk
 * to the database as the service role, so a missing key is a misconfigured
 * deployment, not a normal state.
 *
 * WHAT IT IS NOT
 *
 * It is not authorization for the message itself. It says "the database asked
 * for this", nothing more; the sender still reads the recipient, their
 * preferences and their tokens under the service role, and every id it touches
 * comes from that read rather than from the request body.
 */


/**
 * One environment read, behind a function.
 *
 * `Deno.env` is the only source in production. It is reached through
 * `globalThis` so the rule can be exercised by the Node test suite (which
 * installs a stub) — the gate is the security keystone of every sender and a
 * rule that cannot be run is a rule that cannot be trusted. In Deno the stub
 * does not exist and this is a straight `Deno.env.get`.
 */
function envValue(name: string): string | undefined {
  const deno = (globalThis as { Deno?: { env?: { get?: (key: string) => string | undefined } } }).Deno;
  if (!deno?.env?.get) return undefined;
  const value = deno.env.get(name);
  return typeof value === "string" ? value : undefined;
}

/** Every environment name the project may hold the service role key under. */
export function serviceRoleKeys(): string[] {
  const keys = [
    envValue("SERVICE_ROLE_KEY"),
    envValue("SUPABASE_SERVICE_ROLE_KEY"),
  ];
  return keys.filter((key): key is string => typeof key === "string" && key.length > 0);
}

async function digest(value: string): Promise<Uint8Array> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return new Uint8Array(bytes);
}

/** Constant-time equality for two digests of the same length. */
export function digestsMatch(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) diff |= a[index] ^ b[index];
  return diff === 0;
}

/**
 * True only when the request carries the service role key as its bearer token.
 *
 * The scheme is required. A bare key would also be a correct secret, but a
 * sender that accepts whatever shape arrives is a sender whose behaviour
 * depends on the caller — and the one legitimate caller is `post_to_edge_function`,
 * which always sends `Bearer`. Anything else is a 401.
 */
export async function isServiceRoleRequest(req: Request): Promise<boolean> {
  const header = (req.headers.get("Authorization") ?? "").trim();
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) return false;
  const token = match[1].trim();
  if (!token) return false;
  const keys = serviceRoleKeys();
  if (keys.length === 0) return false;
  const presented = await digest(token);
  let matched = false;
  for (const key of keys) {
    // Every candidate is compared, so a match on the second key takes the same
    // time as a miss on both.
    if (digestsMatch(presented, await digest(key))) matched = true;
  }
  return matched;
}

export function unauthorizedResponse(): Response {
  return new Response(JSON.stringify({ error: "unauthorized" }), {
    status: 401,
    headers: { "Content-Type": "application/json" },
  });
}
