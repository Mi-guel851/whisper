/**
 * VERIFIED-ONLY MESSAGES — the shared contract, web and native.
 *
 * A verified account may close its inbox to unverified senders. The database is
 * the rule (`verified_only_dm_refusal` + the two insert guards shipped in
 * `202611180003_verified_only_dms.sql`); this file only names the column, the
 * copy both settings screens show, and the refusal both clients recognise.
 *
 * The switch is only offered while the account is currently verified — a
 * lopsided gate ("only verified people may message me" from an unverified
 * account) is not a preference, it is a bug.
 */

export const VERIFIED_ONLY_DMS_COLUMN = "verified_only_dms";

export const VERIFIED_ONLY_DMS_COPY = {
  label: "Only verified accounts can message me",
  detail: "Unverified people can’t start a chat or whisper you. Existing conversations stay open.",
  lockedDetail: "Verified accounts can turn this on. Get a badge from the verification centre.",
  /**
   * The affordance a *locked* row shows instead of a switch.
   *
   * The row used to render nothing at all for an unverified account, which is
   * why a person who had read about the setting could not find it in either
   * settings screen (report, 2026-11-18). The switch is still a privilege, but
   * the row is now a map to the privilege: this label is the way there.
   */
  verifyCta: "Get verified",
  /** What a refused sender is told. Mirrors the database's own sentence. */
  refusal: "This person only accepts messages from verified accounts.",
} as const;

export function canEnableVerifiedOnlyDms(verified: boolean | null | undefined): boolean {
  return verified === true;
}

/** The server names this refusal `verified_only_messages` (SQLSTATE WH205). */
export function isVerifiedOnlyMessageRefusal(message: string | null | undefined): boolean {
  return /verified_only_messages|only accepts messages from verified/i.test(message ?? "");
}
