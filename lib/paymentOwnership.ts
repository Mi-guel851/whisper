/**
 * Which account a charge belongs to.
 *
 * Only ever pass a transaction returned by Paystack's authenticated
 * verification API (or by a signature-verified webhook). Never trust
 * client-supplied metadata, and never treat the shared billing email as
 * ownership — every charge on this account carries the same masked address, so
 * it identifies the merchant, not the buyer.
 *
 * Two shapes exist in the field:
 *
 *   1. MODERN — `metadata.user_id` names the buyer. Every checkout since the
 *      custom-amount redesign sends it, and the server-created purchase record
 *      (202611200001) is a second, independent statement of the same fact.
 *
 *   2. LEGACY — older checkouts encoded the buyer and the quantity inside the
 *      gateway's immutable reference:
 *
 *          whisper_<uuid>_<coins>_<13-digit timestamp>          (web)
 *          whisper_<uuid>_<coins>_<timestamp>_<6-char suffix>   (native)
 *          whisper-<uuid>-<coins>-<16-hex suffix>               (current)
 *
 *      The native shape was never matched by the original single-pattern regex,
 *      which meant a legacy native charge with no metadata was unredeemable.
 *      All three shapes are parsed here, in ONE place, so the webhook, /verify
 *      and the reconciliation sweep cannot disagree about who owns a reference.
 *
 *      The separator is `[_]` OR `[-]`: the reference is minted today with
 *      hyphens because it is handed to Paystack's transaction API, whose
 *      documented reference charset is "`-`, `.`, `=` and alphanumeric" — an
 *      underscore is not in it, and a reference the gateway refuses is a
 *      checkout that fails before any money moves. References already issued
 *      with underscores are in the wild and must keep redeeming, so both are
 *      accepted on the way back in.
 */

const LEGACY_REFERENCE =
  /^whisper[-_]([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})[-_](\d{1,9})(?:[-_][0-9]{1,20})?(?:[-_][a-z0-9]{1,16})?$/;

export type LegacyReference = { userId: string; coins: number };

/** The owner and quantity encoded in a pre-purchase-record reference, or null. */
export function parseLegacyReference(reference: string): LegacyReference | null {
  const match = LEGACY_REFERENCE.exec(reference);
  if (!match) return null;
  const coins = Number(match[2]);
  if (!Number.isSafeInteger(coins) || coins <= 0) return null;
  return { userId: match[1], coins };
}

export function paymentBelongsToUser(
  tx: { reference?: unknown; metadata?: { user_id?: unknown; coins?: unknown } | null },
  reference: string,
  userId: string
): boolean {
  if (tx.reference !== reference) return false;
  if (tx.metadata?.user_id != null) {
    if (tx.metadata.user_id !== userId) return false;
    /* A reference that encodes a DIFFERENT owner than the metadata names is
       a forged shape, not a legacy checkout: both statements must agree. */
    const encoded = parseLegacyReference(reference);
    if (encoded && encoded.userId !== userId) return false;
    return true;
  }

  // Older checkouts already encode the owner in the gateway's immutable reference.
  // Keep those paid transactions redeemable; arbitrary legacy references fail closed.
  const legacy = parseLegacyReference(reference);
  if (!legacy || legacy.userId !== userId) return false;
  /* Metadata, when present, must agree with the reference — a charge cannot
     claim one quantity and encode another. When it is absent (an older native
     charge, or a charge created before metadata was sent) the reference is the
     only statement of quantity, and `validateAmount` still re-derives the price
     from it, so a forged quantity cannot be bought cheaply. */
  const claimed = Number(tx.metadata?.coins);
  return Number.isFinite(claimed) ? claimed === legacy.coins : true;
}
