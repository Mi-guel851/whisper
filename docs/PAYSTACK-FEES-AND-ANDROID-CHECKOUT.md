# Fee-inclusive transfers and Android checkout recovery

This change has not deployed or credited a live transaction. A receipt alone is
not verification. The code reproduces the reported ₦1,015.23 payment shape for a
100-coin, ₦1,000 purchase; the provider's actual verification response must still
prove the amount, fee, successful state, currency and purchase reference.

## What changes

- Settlement accepts the saved price exactly, or the saved price plus an exact
  Paystack-reported processing fee. It never estimates a fee from a percentage,
  trusts a client fee field or treats the full fee-inclusive amount as extra coins.
- The fee-aware service-only RPC retains the original purchase quantity and
  atomic reference lock. It records the provider gross amount and fee separately.
  Normal transactions can keep using the existing fulfillment RPC.
- Native checkout must first obtain a saved purchase and an HTTPS authorization
  URL initialized using the server's Paystack key. There is no fallback to an
  unrecorded checkout when initialization fails.
- Android opens Paystack's hosted page in the system browser, where its copy
  controls and banking-app handoffs have a normal HTTPS environment. The app
  verifies on return; neither returning nor pressing “I've sent the money” proves
  success. Paystack controls when its transfer screen detects/acknowledges funds.
- Recent uncredited purchases can be recovered from the signed-in user's own
  purchase history, including references an older app removed locally. Known
  terminal failures are suppressed during a wallet session and reconsidered on
  foregrounding; checks are bounded and rate-limited.
- Gateway authentication, unknown-reference and rate-limit errors remain retryable.
  They are not interpreted as failed charges. Credited purchases can return their
  durable receipt without depending on another gateway API request.

## Deploy in this order

1. Confirm the original payment migrations, especially
   `202611200001_coin_purchase_records.sql`, are installed.
2. Apply `202611230001_payment_provider_fees.sql` in Supabase. It adds a column,
   a service-only fee-aware fulfillment RPC and a settlement-readiness check.
   It does not grant coins or alter existing balances by itself.
3. Deploy the web/server changes with `PAYSTACK_SECRET_KEY` set to the correct
   Live secret key for the business that received the payment,
   `SUPABASE_SERVICE_ROLE_KEY` for the correct database, and an HTTPS
   `NEXT_PUBLIC_SITE_URL` for this deployment. Never put secret keys in
   `EXPO_PUBLIC_*` variables or in the app.
4. In Paystack Live Settings → API Keys & Webhooks, set the direct public webhook
   endpoint to `https://whi-sper.me/api/paystack/webhook` (the canonical public
   origin — see `docs/DOMAIN-MIGRATION.md`; the legacy Vercel hostname still
   answers the same path during the transition). It must
   accept Paystack POST requests without a browser login/challenge. The route
   authenticates the raw body with Paystack's signature.
5. Release the native JS update. This checkout change introduces no native
   dependency and can use OTA on a compatible runtime; retain 1.3.7 for the
   separate native changes already in main.

The updated native checkout intentionally stays unavailable until the new
settlement migration and server initialization can prepare a verifiable payment.
The browser return page only links back to the wallet; it never credits anything.

## Recover an existing paid purchase

After deployment and the app update, reopen the wallet while signed into the
account that started the purchase. Its recent uncredited reference is re-verified
and the exact saved coin quantity is credited once if Paystack confirms it.
If necessary, use the existing admin payments reconciliation screen: inspect the
provider-verified record first, then recover that named reference. A fee-inclusive
payment matching the saved principal is classified as recoverable. Do not use a
manual, unaudited coin grant or ask the buyer to pay a second time.

## Validation and limits

`npm run test:payments` includes provider-fee and hosted-checkout route tests,
web/native client tests, signed webhook and ownership checks, historical recovery,
and real PostgreSQL (PGlite) checks for privileges, exact quantities, replay and
atomic rollback/retry. Native/web type checks and a focused Android bundle check
are separate checks. PGlite is single-session; these tests do not prove real
bank timing, the production configuration, browser clipboard behavior on a phone
or a live payment. Confirm those on the deployed service and a device before
claiming this particular payment has settled.
