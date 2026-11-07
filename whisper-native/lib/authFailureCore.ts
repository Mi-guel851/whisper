/** Only an explicit server verdict may invalidate an offline session mirror. */
export function isDefinitiveAuthFailure(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const value = error as { code?: unknown; status?: unknown; message?: unknown };
  const status = Number(value.status);
  if (![400, 401, 403].includes(status)) return false;
  if (["refresh_token_not_found", "refresh_token_already_used", "session_not_found", "session_expired", "user_not_found", "user_banned"].includes(String(value.code))) return true;
  // Older GoTrue versions returned these exact refresh-token verdicts without a code.
  return /^(Invalid Refresh Token: (Refresh Token Not Found|Already Used)|Refresh Token Not Found)$/i.test(String(value.message));
}
