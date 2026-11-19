# Coin payment verification review

Both clients send only a payment reference and authenticated session to `/api/paystack/verify`. The server queries Paystack using its secret key. Client success callbacks do not mint coins. The signed `charge.success` webhook uses the same settlement checks without needing an open app.

Settlement requires successful gateway status, matching reference and account owner, NGN charge currency, valid whole coin quantity, recomputed amount, and the configured billing email. Modern purchases have a 100-coin minimum and a 1,000,000-coin technical limit per payment. Within those limits, arbitrary quantities (for example 1,503 coins) credit that exact quantity, not a fixed package. NGN-region pricing is exact. Foreign-converted purchases currently use a live NGN/USD rate with an existing 5% settlement tolerance; an older charge outside that band is rejected for support review. This review does not replace that existing pricing model with a locked server quote.

The deployed `202611010007_payment_credit_guards.sql` migration restricts payment credit to the service role, revokes direct client money writes, serializes each reference with a transaction advisory lock and adds a unique purchase-reference index. Balance and ledger insertion commit together; failure rolls back both. A replay returns the current balance without a second credit.

## Fixes

- Web HTTP 202 responses previously passed `Response.ok` and incorrectly showed purchase success. Shared web/native parsing now requires HTTP 200, explicit success, a valid integer balance and positive integer credited quantity. Pending stays pending. Authentication expiry, throttling, malformed confirmations and server/network outages retain the reference.
- Web recovery now persists separate references per user and checkout in localStorage, with sessionStorage fallback and legacy migration. A new purchase cannot overwrite the previous pending reference. Native stores references durably through the existing MMKV/AsyncStorage adapter before checkout opens.
- Both wallets retry pending references on mount/resume and reconnect, plus a one-minute poll while foregrounded. Three references per pass, minimum 30 seconds between passes, and rotating batches limit gateway traffic. Recovery depends on opening the wallet; the signed server webhook is the app-independent settlement path.
- Native rapid presses share a synchronous checkout lock. Success verification cannot be replaced by a later dismissal/cancel callback. Closing checkout releases its UI without claiming that an already-completed payment was reversed. Retained references and the webhook can still settle a late bank transfer.
- The web binds verification to the original checkout reference, uses random unique references, validates the per-payment cap, and handles checkout setup errors. Both clients time out verification requests.
- SDK 5.1.0 omitted Android modal back cancellation and dropped gateway error callbacks. An idempotent JS postinstall patch adds those handlers and handles WebView load failure. Run native `npm install`/`npm ci` before bundling; changing node_modules manually is not the release process.
- Gateway lookup outages remain retryable; ongoing/processing/queued charges remain pending. The signed webhook already returns 503 on transient settlement failure, allowing Paystack to retry.
- Native displays the server-confirmed balance immediately, then reloads authoritative wallet/history data.

## Validation

Run from the repository root:

```
node tests/payment-client.test.mjs
node tests/payments.test.mjs
node tests/custom-coin-purchase.test.mjs
node whisper-native/tests/payment-checkout.test.mjs
node tests/sql/payment-settlement.check.mjs
node tests/sql/coin-rls.check.mjs
```

Client tests exercise actual browser storage/request helpers and real React checkout hooks with mocked gateway/storage boundaries. SDK tests execute its patched message handler and provider. SQL tests execute the actual payment-credit migration in PGlite, including replay, cross-account replay, caller permissions, invalid amounts, and atomic ledger failure/retry. PGlite uses one session; this is not a production concurrency/load test. Native/web TypeScript and a focused Android Metro bundle are also checked. No real funds were charged and no installed-phone checkout or live deployment was verified.

## Deployment and remaining live checks

1. Merge and deploy the web/API changes. Verify that the matching Supabase project's payment-credit migration is applied through the normal migration workflow. This PR adds no new SQL migration or Edge Function.
2. Set the server's Paystack secret key and Supabase service-role credentials. Web/native public keys must match that Paystack account and test/live mode. Do not put either secret in public/mobile environment variables.
3. Configure Paystack's webhook to `https://<the-API-host>/api/paystack/webhook`, using that account's secret for signature verification. Confirm the native API base points to this deployed host. A webhook configured on a different host/account cannot provide app-independent credits.
4. Install native dependencies so postinstall applies the SDK patch, run `npm run check:ota`, and publish to matching installed 1.3.6 runtimes, or build a new APK. These changes add no native module. Older runtimes require the matching binary.
5. In Paystack test mode, purchase a custom quantity on both web/native, cancel before paying, close after successful payment, interrupt confirmation/reopen the wallet, and retry the same reference. Confirm exactly one purchase ledger row and the expected balance delta. Confirm webhook delivery/retries in Paystack's dashboard. Then verify the live configuration with an explicitly authorized small purchase.

Successful server verification returns only after the database commit; webhook timing, bank settlement, connectivity and deployed configuration determine when that verification can happen. Do not promise an unconditional or fixed-time live credit from source tests alone.
