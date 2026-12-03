/**
 * ONE PLACE THAT TALKS TO FIREBASE.
 *
 * Every push sender needs the same three things and each one used to carry its
 * own copy of them: mint an OAuth token from the service account, POST to the
 * FCM v1 endpoint, and decide whether a rejection means "that token is gone" or
 * "try again in a moment". Five copies of the same RS256 signing code is five
 * places for a key-handling bug to live, and five places to fix on the day the
 * FCM API changes.
 *
 * TOKEN CACHING
 *
 * A Google OAuth token is valid for an hour and minting one is a network round
 * trip through oauth2.googleapis.com. Doing that once per push added latency to
 * every message and wasted a request per device. The token is now cached in the
 * isolate for 55 minutes, so a warm instance mints at most once an hour. The
 * cache is per-isolate, which is what we want: it holds nothing but a
 * short-lived bearer token that the platform would recreate anyway.
 *
 * RETRY
 *
 * A single retry, only for the failures that are the transport's fault (429, any
 * 5xx, a dead network) and after a short jittered pause. A 4xx that names a
 * problem with the message itself is not retried: repeating it would just
 * re-send the same malformed payload.
 *
 * `stale` is the verdict the senders use to prune `device_tokens`. It is true
 * only for the two ways FCM spells "that registration is gone": a 404, or an
 * UNREGISTERED / invalid-registration-token body. Deleting a row over a 500 is
 * how a working phone gets silently muted.
 */

type ServiceAccount = { client_email: string; private_key: string };

let cachedToken: { value: string; expiresAt: number } | null = null;

/**
 * WHAT IS WRONG WITH THE FIREBASE CONFIG, AS A MACHINE-READABLE LABEL.
 *
 * The production 500 of 2026-10-28 was `JSON.parse` dying on a secret whose
 * value was the single character `{` — a multi-line `.env` file truncated to
 * its first line by a line-based `secrets set`. The raw SyntaxError named a
 * position but not the setting, so the log read like a code bug while the
 * fault sat in deployment config. Every failure mode here therefore gets a
 * stable label (`FCM_CONFIG_*`) that handlers return verbatim, and the
 * accompanying message names the setting and the STORED LENGTH — never the
 * value, which is a private key.
 */
export function fcmConfigIssue(): string | null {
  const raw = envValue("FCM_SERVICE_ACCOUNT_JSON");
  if (!raw) return "FCM_CONFIG_MISSING";
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return "FCM_CONFIG_MALFORMED_JSON";
  }
  const account = (parsed ?? {}) as Partial<ServiceAccount>;
  if (!account.client_email || !account.private_key) return "FCM_CONFIG_INCOMPLETE";
  return null;
}

function serviceAccount(): ServiceAccount {
  const raw = envValue("FCM_SERVICE_ACCOUNT_JSON");
  const issue = fcmConfigIssue();
  if (issue === "FCM_CONFIG_MISSING") {
    throw new Error("FCM_CONFIG_MISSING: FCM_SERVICE_ACCOUNT_JSON is not configured");
  }
  if (issue === "FCM_CONFIG_MALFORMED_JSON") {
    throw new Error(
      `FCM_CONFIG_MALFORMED_JSON: FCM_SERVICE_ACCOUNT_JSON is not valid JSON ` +
      `(stored length ${raw?.length ?? 0} — a multi-line .env truncates to its first line; ` +
      `re-set the secret as ONE line of Admin-SDK JSON, see docs/push-delivery-runbook.md)`
    );
  }
  if (issue === "FCM_CONFIG_INCOMPLETE") {
    throw new Error(
      "FCM_CONFIG_INCOMPLETE: FCM_SERVICE_ACCOUNT_JSON lacks client_email or private_key — " +
      "google-services.json is the Android client config, not a credential; " +
      "download the Admin-SDK service-account key instead"
    );
  }
  const parsed = JSON.parse(raw as string) as ServiceAccount;
  return { client_email: parsed.client_email, private_key: parsed.private_key };
}

function projectId(): string {
  const value = envValue("FCM_PROJECT_ID");
  if (!value) throw new Error("FCM_PROJECT_ID is not configured");
  return value;
}

function base64Url(value: Uint8Array | string): string {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const base64 = pem
    .replace("-----BEGIN PRIVATE KEY-----", "")
    .replace("-----END PRIVATE KEY-----", "")
    .replace(/\s/g, "");
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

/** An access token for the FCM v1 API, cached until shortly before it expires. */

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

export async function fcmAccessToken(): Promise<string> {
  const now = Date.now();
  if (cachedToken && cachedToken.expiresAt > now) return cachedToken.value;

  const account = serviceAccount();
  const issuedAt = Math.floor(now / 1000);
  const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64Url(
    JSON.stringify({
      iss: account.client_email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      exp: issuedAt + 3600,
      iat: issuedAt,
    })
  );
  const unsigned = `${header}.${claims}`;

  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(account.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(unsigned)
  );
  const assertion = `${unsigned}.${base64Url(new Uint8Array(signature))}`;

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${assertion}`,
  });
  const payload = (await response.json().catch(() => ({}))) as { access_token?: string };
  if (!payload.access_token) throw new Error("FCM authorization failed");

  cachedToken = { value: payload.access_token, expiresAt: now + 55 * 60 * 1000 };
  return payload.access_token;
}

export type FcmOutcome = {
  ok: boolean;
  /** The registration is permanently gone; the caller should delete its row. */
  stale: boolean;
  status: number;
  error: string;
};

/** One `messages:send` call with a single retry for transport failures. */
export async function sendFcm(accessToken: string, message: unknown): Promise<FcmOutcome> {
  const endpoint = `https://fcm.googleapis.com/v1/projects/${projectId()}/messages:send`;
  const post = () =>
    fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ message }),
    }).catch(() => null);

  let response = await post();
  if (!response || response.status === 429 || response.status >= 500) {
    await new Promise((resolve) => setTimeout(resolve, 400 + Math.floor(Math.random() * 400)));
    response = await post();
    if (!response) return { ok: false, stale: false, status: 0, error: "network" };
  }
  if (response.ok) return { ok: true, stale: false, status: response.status, error: "" };

  const body = (await response.text().catch(() => "")).slice(0, 300);
  const stale =
    response.status === 404 || /UNREGISTERED|INVALID_ARGUMENT.*registration token/i.test(body);
  return { ok: false, stale, status: response.status, error: body };
}

/** Removes the tokens FCM reported as gone. Service-role client required. */
type TokenPruneClient = {
  from(table: "device_tokens"): {
    delete(): {
      in(column: "fcm_token", tokens: string[]): PromiseLike<unknown>;
    };
  };
};

export async function pruneTokens(
  client: TokenPruneClient,
  tokens: Array<{ fcm_token: string }>,
  outcomes: FcmOutcome[]
): Promise<number> {
  const dead = tokens.filter((_, index) => outcomes[index]?.stale).map((token) => token.fcm_token);
  if (dead.length === 0) return 0;
  try {
    /* A prune failure is not a send failure: the push already went out (or did
       not), the row is stale either way, and the next send prunes it again. It
       must never turn a delivered notification into a 500. */
    await client.from("device_tokens").delete().in("fcm_token", dead);
  } catch (error) {
    console.warn("[push] stale token cleanup failed:", String(error));
    return 0;
  }
  return dead.length;
}
