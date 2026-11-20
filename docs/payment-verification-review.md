# Coin payment verification review

> **This document describes the design introduced on 2026-11-02.** The
> purchase-record architecture added on 2026-11-20 (server-created purchase
> rows, the reconciliation report and the admin recovery tool) is documented in
> [`paystack-production-recovery.md`](./paystack-production-recovery.md). Read
> that first if you are dealing with a payment that did not credit.

Both clients open a purchase on the server (`POST /api/paystack/initialize`),
which prices the quantity from the central rate, writes a `coin_purchases` row
and returns the reference and amount the checkout must use. Clients never send a
price or a coin quantity the server has not validated.

Settlement happens in two places, both converging on the same database write:
`POST /api/paystack/webhook` (signature-verified `charge.success`, no browser
required) and `POST /api/paystack/verify` (the signed-in buyer's own callback,
which re-reads the transaction from Paystack with the secret key). A recorded
purchase settles only when the gateway's reference, status, amount and currency
match the row the server wrote; ownership comes from that row (or, for a legacy
reference, from `metadata.user_id` / the reference itself). Legacy references
keep redeeming at their original quantities, and a charge that was already paid
below the current 1,000-coin minimum still settles.

Idempotence and atomicity are the database's: `coin_credit_once` serializes on
an advisory lock per reference, refuses a second credit for a reference that
already has a purchase ledger row, and commits the wallet update, the ledger row
and the purchase completion in one transaction. A replay — a retried webhook, a
second verify, an admin running a recovery twice — returns the current balance
and writes nothing.

## Fixes carried forward

- Web HTTP 202 responses previously passed `Response.ok` and incorrectly showed
  purchase success. Shared web/native parsing now requires HTTP 200, explicit
  success, a valid integer balance and positive integer credited quantity.
  Pending stays pending. Authentication expiry, throttling, malformed
  confirmations and server/network outages retain the reference.
- Web recovery persists separate references per user and checkout in
  localStorage, with sessionStorage fallback and legacy migration. Native stores
  references durably through the existing MMKV/AsyncStorage adapter before
  checkout opens.
- Both wallets retry pending references on mount/resume and reconnect, plus a
  one-minute poll while foregrounded. Three references per pass, minimum 30
  seconds between passes, and rotating batches limit gateway traffic.
- Native rapid presses share a synchronous checkout lock. Success verification
  cannot be replaced by a later dismissal/cancel callback.
- SDK 5.1.0 omitted Android modal back cancellation and dropped gateway error
  callbacks. An idempotent JS postinstall patch adds those handlers.
- Gateway lookup outages remain retryable; ongoing/processing/queued charges
  remain pending. The signed webhook returns 503 on transient settlement
  failure, allowing Paystack to retry.

## Validation

Run from the repository root:

```
npm run test:payments
node tests/sql/coin-purchase-records.check.mjs
npx tsc --noEmit
```

Client tests exercise the real browser storage/request helpers and the real
React checkout hook with mocked gateway/storage boundaries. The SQL suites
execute the actual migrations in PGlite: exact quantity, replay, cross-account
replay, caller permissions, invalid amounts, atomic rollback/retry, the price
lock, delayed success and the reconciliation view. PGlite is single-session;
these are not production concurrency or load tests.

## Deployment and remaining live checks

1. Apply `supabase/migrations/202611200001_coin_purchase_records.sql`, then
   deploy the web/API changes. (The routes fail closed — 503 — until the
   migration exists.)
2. Set `PAYSTACK_SECRET_KEY` and the Supabase service-role key on the server.
   Web/native public keys must match that Paystack account and its test/live mode.
3. Configure Paystack's webhook to
   `https://whisper-anonymous.vercel.app/api/paystack/webhook`, using that
   account's secret for signature verification.
4. In Paystack test mode, run the checklist in
   [`paystack-production-recovery.md`](./paystack-production-recovery.md) §10,
   then review the reconciliation report before recovering any historical
   purchases.
