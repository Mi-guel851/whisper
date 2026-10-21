/** A full calendar month after signup (Postgres: created_at + interval '1 month').
 * Month-end dates clamp to the last day of the next month. This is only UI
 * guidance: the SECURITY DEFINER purchase RPC checks auth.users.created_at. */
export function verificationEligibleAt(createdAt: string | null | undefined): Date | null {
  if (!createdAt) return null;
  const joined = new Date(createdAt);
  if (!Number.isFinite(joined.getTime())) return null;
  const year = joined.getUTCFullYear();
  const month = joined.getUTCMonth();
  const lastDay = new Date(Date.UTC(year, month + 2, 0)).getUTCDate();
  return new Date(Date.UTC(
    year, month + 1, Math.min(joined.getUTCDate(), lastDay),
    joined.getUTCHours(), joined.getUTCMinutes(), joined.getUTCSeconds(), joined.getUTCMilliseconds()
  ));
}
