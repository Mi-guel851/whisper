# Payments: gateway errors and "I paid, my coins never arrived"

2026-12-29 · audit + fix. Every claim below is either a line of code you can
open or a command whose output is in the verification table.

Two symptoms were reported:

1. **"Payments gateway errors."** Checkout refused, in both clients, with a
   message that named no cause.
2. **"I paid with Paystack and the coins were not credited."** Money left the
   buyer's card; the wallet did not move.

They are different failures with a shared cause: the payment system trusted a
thin set of paths, and every failure along those paths was reported as one
generic sentence.

---

## 1. What the money path looked like

A purchase is: `POST /api/paystack/initialize` (server prices it, freezes the
owner/quantity/amount on a `coin_purchases` row, returns a reference) → the
buyer pays at Paystack → **something** settles the charge through one shared
chain (`app/api/paystack/credit.ts` → `fulfill_coin_purchase` →
`coin_credit_once`).

Before this work there were three ways "something" could happen, and all three
were **push** paths:

| Path | Requires |
| --- | --- |
| `/api/paystack/verify` (browser callback) | the app/tab still alive, online, and back from the browser — when the buyer returns |
| `/api/paystack/webhook` (IPN) | a webhook URL registered in the Paystack dashboard, `PAYSTACK_SECRET_KEY` on the deployment, and a delivery that arrives |
| `/api/admin/payments/reconciliation` (POST) | an administrator noticing, by hand |

Missing from that list: anything the *provider* drives, and anything that runs
when the buyer never comes back.

### The gap that produced "paid but not credited"

The native app pays on Paystack's **hosted** checkout (`Linking.openURL`). When
the charge completes, Paystack redirects the system browser to
`https://whi-sper.me/api/paystack/return`. That route was a **signpost**: one
sentence of HTML and a `whisper://coins` deep link. It settled nothing.

So a native buyer's credit depended on the app being resumed, finding the
reference in `lib/pendingCoinPayments.ts`, passing the reconcile gates (online,
`AppState === "active"`, 30 s throttle, ≤ 3 references per pass) … or on the
webhook, whose dashboard registration cannot be verified from the code.
**Kill the app from the recents screen in the browser, or pay while the
reconcile throttle is closed, and the purchase row stayed `pending` forever.**
That is the reported bug, and it is a hole in the design, not a flaky API call.

---

## 2. Root causes and what was changed

### 2a. The hosted-checkout return now settles (`app/api/paystack/return/route.ts`)

The redirect itself runs the settlement chain:

```
?reference=… (or ?trxref=…)
  → verifyPaystackTransaction(reference)      // the gateway's verdict, authenticated
  → settleGatewayPayment(tx, reference, owner) // ownership, currency, frozen amount
  → coin_credit_once                            // exactly once, idempotent
```

The reference in the URL is a **lookup key, never proof**. Money cannot move
because a URL said so; only Paystack's authenticated verify answer can. The page
reports a state word (confirmed / already confirmed / being confirmed / did not
complete / still checking) and **never** a balance, a coin quantity or the
reference echoed back — the URL is public.

Reload is harmless: the second visit reports "already confirmed" and credits
nothing. A charge the gateway cannot confirm credits nothing. A still-settling
charge (bank transfer, USSD) credits nothing and stays pending for the webhook
or the sweep. A gateway outage is reported as *unconfirmed*, never as a failed
payment — treating an outage as failure is how a paid reference gets discarded.

This closes the native loop **with no client, no app process and no webhook**.

### 2b. The reference we mint is now legal for Paystack

Paystack documents the `reference` charset on `/transaction/initialize` as
**`-`, `.`, `=` and alphanumeric characters**. We were minting
`whisper_<uuid>_<coins>_<uuid>` — underscores, which are not in that set. A
gateway that enforces its own documentation refuses the call, and the buyer sees
a checkout that never opens: a "gateway error" with no payment behind it.

* `newPaymentReference` now mints `whisper-<uuid>-<coins>-<12 hex>`
  (`lib/paystack/purchase.ts`).
* `parseLegacyReference` accepts `-` **or** `_` separators
  (`lib/paymentOwnership.ts`), so every reference already in the wild — the web's
  `whisper_<uuid>_<coins>_<timestamp>`, the native's `…_<suffix>` — still
  redeems.
* The provider's own refusal message is no longer discarded: it is logged
  verbatim by `/api/paystack/initialize` ("hosted checkout refused: …").

### 2c. A refusal says why it was refused

Native (`whisper-native/lib/paystack.ts`) collapsed **every** start-up failure
into one sentence: *"Checkout is temporarily unavailable. Any earlier payments
are still being checked."* — an expired session, a rate limit, "you already have
several payments open", a deployment with no Paystack key, a timeout, all
identical, none actionable.

`beginServerPurchase` now returns a discriminated result (server status +
the server's curated message) and `describeStartFailure` maps it:

| Status | What the buyer is told |
| --- | --- |
| 401 / 403 | "Your session has expired. Sign in again to buy coins." |
| 429 | the server's message ("You already have several payments open…") or a busy notice |
| 400 / 409 / 422 | the server's message (minimum, hard cap, amount) |
| 5xx | the server's message when it sent one, else the standard outage line |
| transport | "We couldn't reach Whisper to start your payment. Check your connection…" |

Web (`app/coins/page.tsx`) now separates a **missing public key** (deployment
misconfiguration) from the **inline script still loading or blocked** ("The
payment window didn't load. Check your connection (and any content blocker)…").

### 2d. A backstop that does not depend on delivery (`lib/paystack/settleSweep.ts`)

New pull path: list the account's recent successful charges with the secret key
(the same authority the webhook's HMAC derives from), read the purchase ledger
**once** to learn which references are already credited
(`coin_payment_reconciliation`), verify each remaining candidate, and settle it
through the shared chain. It
cannot mint coins — a reference the gateway does not confirm never reaches the
wallet, and an already-credited reference is a replay.

It runs three ways:

* `GET|POST /api/paystack/sweep` — `Authorization: Bearer $CRON_SECRET`, for any
  scheduler. `?days=` (≤30), `?pages=`, `?limit=` (≤100). GET is supported
  because Vercel Cron issues GET.
* **opportunistically** — the first `/api/paystack/verify` after a 10-minute
  interval runs one bounded pass inside `after()` (deferred past the response,
  so a buyer's confirmation is never delayed). The deployment is on Vercel's
  free tier and `vercel.json` is deliberately cron-free
  (`tests/security-hardening.test.mjs` asserts it), so a schedule-only backstop
  would never run; this rides the payment system's own traffic.
* `PAYSTACK_SWEEP=off` disables the background pass without touching the routes.

### 2e. "Why is nothing crediting?" is now one request

`GET /api/paystack/health` (`Authorization: Bearer $CRON_SECRET`) reports, as
booleans and counts only: secret present, settlement functions applied
(`payment_settlement_ready()`), cron secret present, whether the key can list
transactions, the uncredited-purchase backlog in 14 days, and the exact
`webhook_url` / `return_url` to register. It reports **presence**, never values.

---

## 3. What is still yours to do (it cannot be done from the code)

1. **Register the webhook** — Paystack dashboard → Settings → API Keys &
   Webhooks → Live Webhook URL: `https://whi-sper.me/api/paystack/webhook`.
   Without it, the IPN path credits nothing; the return route and the sweep still
   do. Confirm deliveries are arriving in the dashboard's webhook log.
2. **Recover the charges already lost** — after deploying, run the sweep over a
   wider window until it stops finding candidates:

   ```bash
   curl -sS -X POST "https://whi-sper.me/api/paystack/sweep?days=30&limit=100" \
     -H "Authorization: Bearer $CRON_SECRET" | jq '{credited,replays,rejected,unavailable}'
   ```

   Repeat while `credited > 0` (the limit bounds each run). Every credit is the
   same idempotent write as any other path, so a reference that was already
   credited by the webhook is a replay, not a second payment. Charges older than
   the window, or refused by a policy check, are listed by the admin report
   (`/admin/payments`) for the explicit recovery POST.
3. **Set the environment**: `PAYSTACK_SECRET_KEY`,
   `NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY`, `CRON_SECRET` (needed for
   `/health` and `/sweep`). Check the wiring with `GET /api/paystack/health`.

---

## 4. Invariants (unchanged, and re-verified)

* Coins are credited only from a **gateway-verified** settlement: verify route,
  webhook, return route, sweep, or the admin recovery POST. No client callback
  credits anything.
* Price and quantity are **server-owed**: the client sends `{coins, region}` and
  the server freezes amount/currency/owner on the purchase row; settlement
  compares the gateway's numbers against that row.
* **Exactly once**, whichever paths arrive and in whatever order
  (`coin_credit_once`, `pg_advisory_xact_lock`, the `credited_at` transition).
* A paid reference is **never discarded**: pending/outage is retryable and keeps
  the reference; a definitive failure is the only thing that closes it.
* Both clients show the same outcome vocabulary for the same code.

---

## 5. Verification

| Check | Command | Result |
| --- | --- | --- |
| Return URL settles, replay-safe, refuses unconfirmed/tampered charges, does not leak | `node tests/payment-sweep-and-return.test.mjs` | **pass** (51 assertions) |
| Sweep credits an uncredited charge, skips credited ones, refuses tampered ones, aborts on a dead ledger | same file, section 4 | **pass** |
| Sweep endpoint: 401 without/with wrong token, 501 without `CRON_SECRET`, GET and POST equivalent, idempotent | same file, section 5 | **pass** |
| Background pass runs once per interval and honours `PAYSTACK_SWEEP=off` | same file, section 6 | **pass** |
| Reference is Paystack-legal, still parses (both spellings) | same file, section 1 | **pass** |
| Existing settlement suite (webhook, verify, shared chain, ownership) | `node tests/payments.test.mjs` | **pass** |
| Purchase → price lock → exactly-once fulfilment against **real Postgres** | `node tests/sql/coin-purchase-records.check.mjs` | **pass** |
| Initialize/pricing contract | `node tests/payment-recovery.test.mjs` | **pass** |
| Inline checkout client contract | `node tests/payment-client.test.mjs`, `tests/payment-fees-hosted.test.mjs` | **pass** |
| Native checkout: SDK error/cancel handlers, refusals say why, no unrecorded checkout opens | `cd whisper-native && node --experimental-strip-types --test tests/payment-checkout.test.mjs` | **12/12 pass** |
| Native suite | `cd whisper-native && npm test` | **1863 pass / 0 fail** |
| Web suite | `npm test` | all pass except `tests/animated-emoji-benchmark.test.mjs`, which fails identically on pristine `HEAD` (machine noise; proof: run it in a `git archive HEAD` checkout) |
| Types | `./node_modules/.bin/tsc --noEmit` | **clean** |

---

## 6. Files

**Added** — `app/api/paystack/return/route.ts` (rewritten: settles),
`app/api/paystack/sweep/route.ts`, `app/api/paystack/health/route.ts`,
`lib/paystack/settleSweep.ts`, `tests/payment-sweep-and-return.test.mjs`.

**Changed** — `lib/paystack/purchase.ts` (gateway-legal reference),
`lib/paymentOwnership.ts` (`-` or `_` parser), `lib/paystack/server.ts` (provider
refusal message kept), `app/api/paystack/initialize/route.ts` (log the refusal;
no behaviour change to the price lock), `app/api/paystack/verify/route.ts`
(deferred sweep), `app/coins/page.tsx` (script-vs-config message; both reference
spellings in the pending-payment shim), `whisper-native/lib/paystack.ts`
(cause-specific refusals), `tests/payment/stubs/next-server.mjs` (`after`),
`tests/payments.test.mjs` (sweep off in that file), `tests/payment-recovery.test.mjs`
(hyphenated reference), `whisper-native/tests/payment-checkout.test.mjs`
(refusal messages), `package.json` (new test in the chain).
