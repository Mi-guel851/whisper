/**
 * The three primitives the admin console needs that are not in the standard
 * library: a random token, a lookup digest, and AES-256-GCM for the TOTP
 * secret. All of it is Web Crypto, so the same code runs unchanged in the
 * Edge Runtime and in the Node test harness.
 *
 * Nothing here reads the environment. The caller passes the key in, which is
 * what lets tests/admin-console.test.mjs exercise the encryption with a key it
 * controls.
 */

/** Lowercase hex, the shape tokens and digests are stored and compared in. */
export function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

/** `count` cryptographically random bytes as lowercase hex. */
export function randomHex(count: number): string {
  const bytes = new Uint8Array(count);
  crypto.getRandomValues(bytes);
  return toHex(bytes);
}

/** SHA-256 of a string, lowercase hex. */
export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return toHex(new Uint8Array(digest));
}

/**
 * Constant-time comparison of two hex strings of equal length.
 *
 * Used for the TOTP-encryption key check and for comparing digests. bcrypt
 * does its own constant-time compare, so session tokens never come through
 * here.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) {
    diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return diff === 0;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/**
 * The 32-byte AES key, from either 64 hex characters or base64.
 *
 * Returns null for anything else rather than throwing, so the caller can
 * answer "this deployment has no usable TOTP key" with a sentence an operator
 * can act on.
 */
export function decodeAesKey(raw: string | undefined | null): Uint8Array | null {
  if (!raw) return null;
  const trimmed = raw.trim();

  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    const bytes = new Uint8Array(32);
    for (let index = 0; index < 32; index += 1) {
      bytes[index] = Number.parseInt(trimmed.slice(index * 2, index * 2 + 2), 16);
    }
    return bytes;
  }

  try {
    const bytes = fromBase64(trimmed);
    return bytes.length === 32 ? bytes : null;
  } catch {
    return null;
  }
}

async function importAesKey(key: Uint8Array, usage: KeyUsage[]): Promise<CryptoKey> {
  return await crypto.subtle.importKey("raw", key as BufferSource, { name: "AES-GCM" }, false, usage);
}

/** The version tag in front of every ciphertext, so the format can move on. */
const PREFIX = "v1";

/**
 * AES-256-GCM. The stored form is `v1:<base64(iv || ciphertext || tag)>`.
 *
 * A fresh 96-bit IV per call is what makes the same secret encrypt to a
 * different string every time; GCM's authentication tag is what makes a
 * tampered row fail to decrypt instead of decrypting to something wrong.
 */
export async function encryptSecret(plaintext: string, key: Uint8Array): Promise<string> {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const cryptoKey = await importAesKey(key, ["encrypt"]);
  const sealed = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv as BufferSource },
      cryptoKey,
      new TextEncoder().encode(plaintext) as BufferSource
    )
  );
  const packed = new Uint8Array(iv.length + sealed.length);
  packed.set(iv, 0);
  packed.set(sealed, iv.length);
  return `${PREFIX}:${toBase64(packed)}`;
}

/**
 * The inverse. Throws on a wrong key, a truncated value, a flipped bit or an
 * unknown version — every one of which is a reason to refuse the login rather
 * than to carry on with a secret that is not the one that was stored.
 */
export async function decryptSecret(stored: string, key: Uint8Array): Promise<string> {
  const separator = stored.indexOf(":");
  if (separator < 0 || stored.slice(0, separator) !== PREFIX) {
    throw new Error("Unsupported TOTP secret format.");
  }
  const packed = fromBase64(stored.slice(separator + 1));
  if (packed.length <= 12 + 16) throw new Error("Truncated TOTP secret.");

  const iv = packed.slice(0, 12);
  const sealed = packed.slice(12);
  const cryptoKey = await importAesKey(key, ["decrypt"]);
  const opened = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    cryptoKey,
    sealed as BufferSource
  );
  return new TextDecoder().decode(opened);
}

/**
 * The `session_id` claim of a GoTrue access token, or null.
 *
 * The token is only ever decoded here after GoTrue itself has just issued it
 * over TLS, and the value is used to delete that one session — never to
 * authenticate anything. That is why this is a decode and not a verify.
 */
export function sessionIdFromAccessToken(accessToken: string): string | null {
  const parts = accessToken.split(".");
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(fromBase64(parts[1].replace(/-/g, "+").replace(/_/g, "/"))));
    const sessionId = (payload as { session_id?: unknown }).session_id;
    return typeof sessionId === "string" && /^[0-9a-f-]{36}$/i.test(sessionId) ? sessionId : null;
  } catch {
    return null;
  }
}
