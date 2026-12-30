/**
 * Pure rules for the iOS PushKit (VoIP) token upload.
 *
 * No imports: tested directly (tests/voip-push-token-core.test.mjs), the
 * same pattern as lib/notificationActionCore.ts.
 *
 * A PushKit token is hex. Apple does not guarantee a fixed length (32 bytes
 * today), so validation is shape + bounds, matching the CHECK constraint in
 * supabase/migrations/202612310003_voip_push_tokens.sql. Anything else is
 * refused before a network call — a malformed value here is a native-bridge
 * bug, and uploading it would store a token APNs can never use.
 */

const VOIP_TOKEN_SHAPE = /^[0-9a-f]{32,255}$/;

/** Normalised (lowercase, trimmed) token, or null when it cannot be one. */
export function normalizeVoipToken(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const token = raw.trim().toLowerCase();
  return VOIP_TOKEN_SHAPE.test(token) ? token : null;
}

export type VoipEnvironment = "sandbox" | "production";

/**
 * Which APNs environment minted the token. Only an explicit "sandbox" from
 * the native bridge counts; everything else is production, mirroring the
 * RPC's degrade-to-default validation so client and server never disagree.
 */
export function normalizeVoipEnvironment(raw: unknown): VoipEnvironment {
  return raw === "sandbox" ? "sandbox" : "production";
}

/** PostgREST/Postgres codes meaning "the migration is not applied yet". */
export function isMissingVoipRpc(error: { code?: string | null } | null | undefined): boolean {
  return error?.code === "PGRST202" || error?.code === "42883";
}
