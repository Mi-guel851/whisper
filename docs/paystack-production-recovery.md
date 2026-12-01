# Paystack production recovery — successful payments that never credited coins

Status: **implementation complete, awaiting deployment and Paystack dashboard
configuration.** No production change has been deployed and no historical
purchase has been credited by this work.

---

## 1. What was wrong

Buyers paid real money. Paystack recorded the charges as `success`. Whisper
credited nothing.

Two independent facts produce exactly that outcome:

1. **The Paystack webhook was never configured** (confirmed by the account
   owner: the Live Webhook URL field in Settings → API Keys & Webhooks has never
   been filled in). Paystack therefore never called Whisper, so the only credit
   path was the browser callback: `PaystackPop` → `POST /api/paystack/verify`.
   That path only runs while the page that started the checkout is still alive
   to finish the request. Anything that ends the page first — the buyer closing
   the app on the success screen, an Android WebView being backgrounded
   mid-verify, a card 3-D Secure hand-off that lands in a new tab, a bank
   transfer or USSD charge still `pending` when the single verify attempt runs —
   leaves a paid charge with **no server-side event at all**.

2. **Nothing on Whisper's side recorded a purchase before checkout opened.**
   The only statements of "who bought how many coins" were the gateway's
   `metadata` and a `localStorage` entry in the buyer's browser. So when the
   browser path did not complete, there was no row to match the payment
   against, no quantity to credit, and no way to enumerate what was owed. The
   purchases could only be found by hand in the Paystack dashboard, and the only
   remedy was a blind admin grant that guessed at the quantity.

### How a successful payment was rejected even when the callback *did* run

The settlement chain (`app/api/paystack/credit.ts`, before this change) refused
a charge — after the money had moved — in three situations that a legitimate
buyer could hit:

| Condition | Old behaviour | Why a real buyer hits it |
|---|---|---|
| `customer.email !== whisper.anonymous.app@gmail.com` | `Email mismatch` (400), no credit | Any checkout that did not use the masked address (an older app build, a Paystack payment-link/page payment, an edited email field) |
| Foreign price recomputed from **today's** NGN/USD rate at settlement, ±5% | `Amount mismatch` (400), no credit | The amount was computed on the client at checkout from its own rate; NGN/USD moves, and the two computations differ by more than 5% |
| Modern metadata quantity below `MIN_COIN_PURCHASE` | refused | The minimum was raised by product decision; already-paid smaller charges stopped redeeming |

Every one of those is a *paid* charge being refused by policy after the money
left the buyer's card. The redesign removes all three for any purchase the
server itself recorded (see §3), because ownership, quantity and price are
decided **before** the buyer sees a payment sheet.

### What the code could not have saved

With `PAYSTACK_SECRET_KEY` unset (or the `202611010007_payment_credit_guards.sql`
migration unapplied) both routes fail closed: the webhook answers 503 and
`/verify` answers 500, and no coins are ever credited. Those are configuration
failures, not logic ones. **They must be checked on the deployment** — see §6.2
and §10.

---

## 2. The required architecture, and where each piece now lives

```
buyer types a quantity
        │
        ▼
POST /api/paystack/initialize          authenticated, rate-limited
        │  server prices it from lib/coins.ts (never from the client)
        │  writes public.coin_purchases  status=pending
        ▼
{ reference, amountKobo, currency, email }        ← the client is told the price
        │
        ▼
Paystack checkout (web inline SDK / native WebView)
        │
        ├──────────────► POST /api/paystack/webhook   (Paystack → Whisper)
        │                   x-paystack-signature verified (HMAC-SHA512)
        │                   charge.success → settle the recorded purchase
        │                   charge.failed/reversed → close the record
        │
        └──────────────► POST /api/paystack/verify    (the buyer's app)
                            session verified, purchase ownership checked
                            transaction re-read from Paystack with the secret key
                            → settle the recorded purchase
        │
        ▼
fulfill_coin_purchase(reference, provider amount, currency)
        │  advisory lock on the reference
        │  amount/currency must equal the row's frozen values
        │  coin_credit_once: wallet update + ledger insert, replay-guarded
        │  row → status=credited, credited_at, provider transaction id
        ▼
wallet balance + one auditable coin_transactions row, committed together
```

Everything converges on **one** wallet-credit primitive
(`public.coin_credit_once`, `supabase/migrations/202611200001_coin_purchase_records.sql`
§3). `credit_verified_payment` — the entry point installed app builds still call
— is now a thin wrapper over it, so the webhook, the fallback verifier, the
admin recovery tool and legacy references cannot drift apart.

---

## 3. What changed, file by file

### New

| File | Purpose |
|---|---|
| `supabase/migrations/202611200001_coin_purchase_records.sql` | `coin_purchases` table + RLS, `begin_coin_purchase`, `get_coin_purchase`, `fulfill_coin_purchase`, `mark_coin_purchase_failed`, `coin_payment_reconciliation`, and the shared `coin_credit_once` primitive |
| `app/api/paystack/initialize/route.ts` | authenticated, rate-limited purchase opener; server-side pricing; returns reference + amount |
| `lib/paystack/purchase.ts` | server-side purchase record API (create/read/fulfil/fail/reconcile) |
| `lib/paystack/server.ts` | Paystack server client: verify by reference, list transactions, timeouts, no redirects |
| `lib/paystack/reconciliation.ts` | pure classifier: credited / legacy-credited / recoverable / ambiguous |
| `app/api/admin/payments/reconciliation/route.ts` | admin-only `GET` report, admin-only `POST` recovery (explicit, named references only) |
| `app/admin/payments/page.tsx` | the report and the approve-and-credit flow in the admin panel |
| `tests/payment-recovery.test.mjs` | end-to-end routes + stub database |
| `tests/sql/coin-purchase-records.check.mjs` | the migration executed against real Postgres (PGlite) |

### Changed

| File | Change |
|---|---|
| `app/api/paystack/credit.ts` | `settleGatewayPayment` (recorded purchases) + `settleVerifiedPayment` (legacy), both converging on the same idempotent write. No email-equality check and no FX re-derivation for recorded purchases. |
| `app/api/paystack/webhook/route.ts` | settles recorded purchases; closes `charge.failed`/`charge.reversed`; 503 on transient failure; documents the exact URL |
| `app/api/paystack/verify/route.ts` | binds the purchase owner *before* calling Paystack; propagates pending/failed/outage correctly |
| `app/coins/page.tsx` | opens the purchase on the server and charges the server's amount; the locally-computed amount is display-only |
| `whisper-native/lib/paystack.ts` | same server-first flow, with the previous local flow as a fallback for older deployments |
| `lib/coins.ts`, `whisper-native/lib/coins.ts` | `MIN_COIN_PURCHASE` is now **1,000** (was 100) |
| `lib/paymentOwnership.ts` | one legacy-reference parser that also accepts the native reference shape (`whisper_<uuid>_<coins>_<ts>_<suffix>`) |
| `lib/admin/auth.ts` | `AdminAuthError`/`RateLimited` fields declared explicitly (no behaviour change) so the module loads under Node's type-stripping test runner |
| `components/admin/AdminShell.tsx` | "Payments" section |
| `package.json` | `test:payments` / `test:sql` run the new suites |

### Product rules

* Custom quantities, any whole number ≥ **1,000** coins, no bundles.
* Price is always the server's: ₦10 per coin for the NGN region; $0.01 per coin
  for the USD region, converted to an NGN charge at the server's live rate.
* The hard ceiling is 1,000,000 coins per single payment (a Paystack and
  database-integer limit, not a product maximum); larger totals are split.
* A charge that was **already paid** below the current minimum still settles at
  its original quantity. The minimum is a checkout rule; keeping paid money is
  not an option.

---

## 4. Database

Applied by the normal Supabase migration workflow. **Apply it before deploying
the code** — the routes fail closed (503, retryable) while `coin_purchases` is
missing, rather than silently falling back to the weaker legacy chain.

`public.coin_purchases` (service-role write only; a signed-in user may `select`
their own rows through RLS):

```
reference (unique)  user_id  coins  amount_minor_units  currency  region
status (pending|credited|failed|abandoned)  credited_at  credited_transaction_id
provider_transaction_id (unique when present)  provider_channel  provider_paid_at
provider_amount_minor_units  provider_currency  customer_email  failure_reason
created_at  updated_at
```

Check constraints reject a non-positive quantity, an amount that is not
positive, a non-ISO currency, an unknown region, and any `credited` row without
a credit timestamp (the completion is stated twice so a half-written row is
impossible).

Functions, all `security definer`, `search_path=public`, EXECUTE-revoked from
`public`/`anon`/`authenticated` and granted to `service_role` only:

| Function | Guarantee |
|---|---|
| `coin_credit_once` | one wallet credit per reference, ever; serialized with `pg_advisory_xact_lock`; wallet + ledger commit together |
| `credit_verified_payment` | legacy-compatible wrapper (integer return preserved) |
| `begin_coin_purchase` | pending row per server-generated reference; never re-owned; 20 open purchases per account per day |
| `get_coin_purchase` | read by reference (NULL for a legacy reference) |
| `fulfill_coin_purchase` | provider amount/currency must equal the frozen row; credits once; completes the row in the same transaction |
| `mark_coin_purchase_failed` | closes a pending row; never touches a credited one |
| `coin_payment_reconciliation` | purchases ⟕ credits, so a paid purchase with no credit is visible |

Rollback: drop the functions and the table. The coin ledger and wallet balances
are untouched by this migration.

---

## 5. Environment (server only — never `NEXT_PUBLIC_*`)

| Variable | Used by | Notes |
|---|---|---|
| `PAYSTACK_SECRET_KEY` | webhook HMAC, transaction verify, transaction list | Paystack → Settings → API Keys. The **live** key (`sk_live_…`) in production. Also the webhook signing key. |
| `SUPABASE_SERVICE_ROLE_KEY` | purchase records, wallet credit | service role; server only |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | session verification | public |
| `NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY` | the checkout (web bundle) | `pk_live_…`; a public key can only open a sheet, never credit |
| `EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY` | the native checkout | must be the same Paystack account **and mode** as the secret key |
| `ADMIN_GRANT_PIN`, `ADMIN_EMAILS` | admin panel (recovery) | already required by the panel |

If the public key is test-mode and the secret key is live (or vice versa),
Paystack accepts the sheet and the server can never verify it. Check the pair.

---

## 6. Deployment runbook

Order matters.

### 6.1 Database

```bash
# through your normal workflow (supabase db push / SQL editor), in this order:
#   …existing migrations…
#   supabase/migrations/202611200001_coin_purchase_records.sql
```

Verify, as `authenticated` (should be permission denied) and as `service_role`
(should succeed):

```sql
select * from public.begin_coin_purchase(gen_random_uuid(),'probe_ref_1000',1000,1000000,'NGN','ngn',null);
select public.fulfill_coin_purchase('probe_ref_1000',1000000,'NGN');
select * from public.coin_payment_reconciliation(now()-interval '1 day', now());
```

Then delete the probe purchase row (it is not a real payment).

### 6.2 Environment

Confirm on the deployment (Vercel → Settings → Environment Variables):
`PAYSTACK_SECRET_KEY` (live), `SUPABASE_SERVICE_ROLE_KEY`,
`NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY` (live), and that the two Paystack keys are the
same account and mode. Redeploy after changing them — server routes read env at
runtime, but the build also inlines the public key.

### 6.3 Deploy the app

Merge to `main` / deploy as usual. Backend-only changes; **no Expo APK rebuild is
required.** The native client's server-first flow activates on the next OTA
update, and older builds keep working through the legacy reference path.

### 6.4 Paystack dashboard

See §7.

### 6.5 Prove it

See §10.

---

## 7. The exact Paystack URLs

Canonical public host, taken from the repository's own deployment configuration
(`shared/publicOrigins.ts`, `lib/siteUrl.ts`, `whisper-native/lib/publicUrls.ts`,
`capacitor.config.ts` → `server.url`):
**`https://whi-sper.me`**

The legacy Vercel hostname keeps answering the same paths while older APKs and
existing Paystack registrations are still in the field — browser navigation on
it permanently redirects, but `/api/*` is served as before. See
`docs/DOMAIN-MIGRATION.md`.

### Webhook (required)

```
https://whi-sper.me/api/paystack/webhook
```

* Method: `POST`. Events: `charge.success` (required), `charge.failed`
  (recommended — it closes the purchase record), `charge.pending` (optional, acked).
* Authenticated by `x-paystack-signature` = HMAC-SHA512 of the raw body using
  `PAYSTACK_SECRET_KEY`. Invalid or missing signatures are rejected with 401
  before the body is parsed.
* No login, cookie or session is required — it is a public HTTPS endpoint that
  authenticates its caller cryptographically.
* Returns 200 only after the credit has committed (or after a deliberate policy
  rejection). Returns 503 on a transient failure so Paystack retries.

### Callback URL (optional, and not used by this integration)

The web flows use Paystack **Inline** with an in-page `callback` function, and the
native flows use the Paystack React Native WebView — neither uses a redirect
callback. There is therefore **no Callback URL to configure**, and setting one
does not credit coins. If you use a Paystack Payment Page or Payment Link
anywhere, set its callback to `https://whi-sper.me/coins`; the
coins will be credited by the webhook, not by the redirect.

---

## 8. Recovering the payments that were already taken

**Nothing is credited automatically.** The report is a read; the credit is a
separate, named, audited action.

1. Admin panel → **Payments** (`/admin/payments`), or
   `GET /api/admin/payments/reconciliation?from=…&to=…&pages=3` with the admin
   session token and PIN.
   It reads Paystack's successful transactions for the window (default: last 90
   days), joins them against `coin_purchases` and `coin_transactions`, and
   classifies each one:
   * **credited** — purchase record and coin ledger agree. Do nothing.
   * **legacy credited** — a coin credit exists without a purchase record
     (pre-20261120 payment). Do nothing.
   * **recoverable** — paid, no credit, and owner + quantity + amount all
     resolve. These are the candidates.
   * **ambiguous** — paid and uncredited, but the owner, the quantity, the
     currency or the amount cannot be established (or a purchase record and the
     gateway disagree). **Manual review only; never guessed.**
2. Review the recoverable rows. Select the ones you have checked.
3. Press **Credit N verified payment(s)**. This posts the named references with
   `confirm: "credit-verified-payments"`. Each reference is re-verified with
   Paystack at that moment, ownership and quantity are re-established, and the
   credit goes through the same idempotent settlement as the webhook. The result
   is written to `admin_audit_logs` as `coin.payment_recovered` (reference,
   coins, balance after, reason, admin id).
4. Already-credited references come back as `replayed` and move nothing. Running
   the recovery twice is safe.

### What the report cannot resolve

* Transactions with no `metadata.user_id` and a reference that is not a Whisper
  reference → **no owner**. Paystack does not tell us who these belong to; the
  buyer has to be identified from the payment itself (customer email / support
  conversation) before a manual grant. Do not guess.
* Transactions whose amount does not equal the price of the coin quantity
  claimed → ambiguous. Either the charge was tampered with or the price rule at
  the time differed; a human decides.
* Charges older than the reconciliation window: widen `from`/`to` (max 366
  days per request) and re-run.

---

## 9. Security properties

* `PAYSTACK_SECRET_KEY` and `SUPABASE_SERVICE_ROLE_KEY` exist only in server
  environment variables; no client bundle reads them (checked by
  `whisper-native/scripts/verify-apk.mjs` for the mobile build).
* Webhook: signature verified before parsing; constant-time compare; fail closed
  when the secret is unset.
* `/verify`: session validated against GoTrue; purchase ownership checked
  **before** the Paystack call, so a reference cannot be probed; rate-limited
  per user and per IP.
* `/initialize`: authenticated, rate-limited, bounded body, quantity validated
  server-side; price never taken from the request.
* Fulfilment: service-role-only RPC; amount and currency must equal the frozen
  purchase row; one credit per reference enforced by a ledger replay guard plus
  a unique index; advisory lock serializes concurrent deliveries.
* Clients cannot write `coins`, `coin_transactions` or `coin_purchases`
  (grants revoked, RLS on, no write policies). Balances move only through
  `SECURITY DEFINER` functions.
* Reconciliation is admin-only for reads *and* writes; recovery requires an
  explicit literal, a named reference list, and writes an audit row.
* Logs never contain the secret key, and never echo raw provider responses.

---

## 10. Final test checklist (on the deployment, Paystack **test mode** first)

1. **Successful payment, web, app open.** Buy 1,000 coins. Expect: success
   toast, balance +1,000, one `coin_transactions` row (`transaction_type =
   purchase`), `coin_purchases.status = credited`.
2. **Successful payment, app closed immediately.** Open checkout, pay, kill the
   tab/app on the success screen. Within seconds the webhook credits; reopening
   the wallet shows the new balance. Confirm in Paystack → Webhooks that the
   delivery returned 200.
3. **Delayed / pending charge** (bank transfer). The client shows "being
   confirmed"; nothing is credited until Paystack flips it to success, then the
   webhook credits exactly once.
4. **Duplicate delivery.** In Paystack, resend the same event (or replay the body
   with a valid signature). Expect 200 with `replay: true`; balance unchanged;
   still one ledger row.
5. **Invalid signature.** `POST /api/paystack/webhook` with a wrong
   `x-paystack-signature` → 401, nothing credited.
6. **Manipulated amount.** Verify a reference whose amount does not equal the
   purchase record → 400 `Amount mismatch` (verify) / acked-not-credited
   (webhook); balance unchanged.
7. **Incorrect currency.** A charge recorded in a non-NGN currency → refused.
8. **Wrong user.** Sign in as a second account and verify another account's
   reference → 403 without a Paystack call.
9. **Invalid reference.** Malformed reference → 400; unknown but well-formed →
   gateway "no such charge" → 400, nothing credited.
10. **Abandoned checkout.** Open checkout, close without paying. The purchase row
    stays `pending`; the reconciliation report lists it; no credit.
11. **Failed payment.** Use Paystack's test decline card. `charge.failed` closes
    the purchase row; no credit; the client says the payment failed.
12. **Wallet sync.** After a credit, the balance matches on web and native, and
    survives an app restart. Balances are read from `coins`, never summed
    client-side.
13. **Reconciliation dry run.** Open `/admin/payments` on test data: the report
    loads, nothing is credited, and a recoverable row credits exactly once when
    approved.
14. **Mode check.** A test-mode public key with a live secret key opens a sheet
    the server cannot verify. Confirm both keys are the same mode before going
    live.
15. **Then one small live purchase**, explicitly authorised, with the same
    expectations.

---

## 11. What was and was not verified here

Verified in this repository (commands in `package.json`):

```
npm run test:payments     # client helpers, routes, native hook, both SQL suites
npm run test:sql          # every SQL suite, including the new migration
npx tsc --noEmit
```

* `tests/payment-recovery.test.mjs` — 40+ assertions across `/initialize`,
  the webhook, `/verify`, the classifier and the admin recovery route, including
  duplicate and concurrent deliveries, forged/missing signatures, tampered
  amounts, wrong currency, wrong account, pending charges, gateway outages,
  transient database failure and replay.
* `tests/sql/coin-purchase-records.check.mjs` — the real migration in Postgres:
  price lock, exact-once fulfilment across both entry points, delayed success,
  atomic rollback, service-role-only access, RLS scoping and the reconciliation
  view.
* `whisper-native/tests/payment-checkout.test.mjs` — the native hook, including
  the new server-first flow and its offline fallback.

**Not verified (and not claimed):** no live Paystack charge was made, no webhook
was actually delivered by Paystack to this deployment, no production database
migration was applied, and no historical purchase was credited. Those require the
steps in §6, §7 and §10, which need the account owner's approval.
