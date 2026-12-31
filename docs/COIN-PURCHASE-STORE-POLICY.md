# Coin purchases: store policy verdict, gating, and operator steps

Whisper Coins are a virtual currency bought with money and spent on in-app
features (chat unlocks, hints, membership, verification, transfers). That
makes every distribution channel's billing rules apply to how coins are
sold. This document is the verdict from the 2026-12-31 coin/Paystack
security audit and the operating instructions for the gate that audit
shipped.

## Verdict by channel

| Channel | External (Paystack) checkout | Why |
| --- | --- | --- |
| Web browser (whi-sper.me) | **Allowed** | No store rule applies to a website. |
| Direct Android APK (own download / sideload) | **Allowed** | Not distributed through Google Play, so Play's Payments policy does not bind it. |
| Google Play build | **Not allowed** as shipped before this audit | Play Payments policy: virtual currencies must use Google Play Billing, and apps must not lead users to another payment method. Narrow exceptions (alternative billing / billing choice in specific regions) require program enrollment and offering Play Billing alongside. |
| App Store build (iOS) | **Not allowed** | Apple Guideline 3.1.1: in-game currencies and feature unlocks must use In-App Purchase. There is no sideload channel on iOS. |
| Capacitor shell | **Treated as an app** | It is the web build inside a native shell; if that shell is store-distributed, the store rules apply to it. |

Policy references (checked 2026-12-31):

- Google Play Payments policy:
  https://support.google.com/googleplay/android-developer/answer/9858738?hl=en-GB
- Google Play billing-choice program (regional, enrollment required):
  https://support.google.com/googleplay/android-developer/answer/17161464
- Apple App Review Guideline 3.1.1 (In-App Purchase) — see Apple's App
  Review Guidelines; credits bought in-app also must not expire.
- Paystack refunds (events and payload shape):
  https://paystack.com/docs/payments/refunds/

Residual risk to decide before a store launch: membership/verification
bought **with coins** inside a store build. Spending a balance earned or
bought elsewhere is the multiplatform pattern both stores describe, but a
reviewer can still read coin-priced membership as a feature unlock sold
outside store billing. The safe store launch is IAP coin packs (Play
Billing + StoreKit) credited through the same server ledger, with the
external gate below left closed for store builds. Coins already owned,
transfers, history and spending keep working in every build — only
*buying* is gated, and a gated build shows no prices and no link or
steering toward buying elsewhere.

## How the gate works (defence in depth)

1. **UI** — `shared/coinPurchasePolicy.ts` decides what may be shown.
   Native: external checkout only when the build declares
   `EXPO_PUBLIC_WHISPER_DISTRIBUTION=direct` **and** the platform is
   Android. Web: always allowed in a browser; inside the Capacitor shell
   only when the deployment declares `NEXT_PUBLIC_WHISPER_DISTRIBUTION=direct`.
   Undeclared builds default to store rules (fail closed). A gated build
   shows one neutral sentence — no amount field, no price, no button, no
   web link.
2. **Build profiles** — `whisper-native/eas.json`: `preview`,
   `production` and `production-apk` (the direct APKs) declare
   `EXPO_PUBLIC_WHISPER_DISTRIBUTION=direct`; the `play` profile declares
   `store`. Never publish an OTA bundle built with the direct flag to a
   store binary's channel.
3. **Server** — `POST /api/paystack/initialize` classifies the channel:
   hosted checkout must declare `distribution: "direct"` (direct-native),
   the Capacitor user agent is its own channel, everything else is web.
   `WHISPER_EXTERNAL_COIN_PAYMENTS` (comma list) says which channels may
   open external checkout; the default is `web,direct-native` — Capacitor
   is off unless the operator turns it on for a direct shell.

## Operator steps

### Now (direct APK + web, current distribution)

- Apply migration `202612310009_coin_purchase_reversals.sql` after
  `202612310008` (see below). Nothing else changes: web and the direct
  APK keep selling coins exactly as before.
- Confirm the Paystack webhook points at
  `https://whi-sper.me/api/paystack/webhook` with `charge.success`,
  `charge.failed`, `charge.reversed` and `refund.processed` enabled —
  refunds now claw coins back, and a missed refund webhook has no sweep
  backstop yet, so reconcile refunds in the Paystack dashboard against
  `coin_purchase_refunds` until one exists.
- `GET /api/paystack/health` (cron secret) reports the key mode, any
  key-mode problem, and the enabled external channels. Test keys are
  refused on Vercel production unless `PAYSTACK_ALLOW_TEST_KEYS=1` is set
  deliberately for a test deployment.

### Migration 202612310009

Idempotent and fallback-safe: checkout never blocks on it
(`payment_settlement_ready` deliberately does not require the reversal
function). Until it is applied, refund webhooks answer 503 and Paystack
retries them; purchases settle as before. Apply it in order after
`202612310008`, then run `node tests/sql/payment-reversal.check.mjs`
against a scratch database (it uses PGlite, not production).

### Store launch checklist (Play and/or App Store)

1. Set `WHISPER_EXTERNAL_COIN_PAYMENTS=web` on the server **before** the
   store build is submitted. This cuts external checkout for every
   already-installed native build, whatever its UI shows.
2. Build the store binary from the `play` profile (declares `store`) —
   never reuse a direct-APK build or its OTA channel for the store.
3. Ship IAP coin packs (Play Billing / StoreKit) credited through the
   same `coin_credit_once` ledger before expecting store users to buy;
   until then the gated UI is the compliant behaviour.
4. Decide the membership-for-coins question above with the reviewer
   notes; do not add any in-app copy steering users to buy on the web.
5. Device-check the gated build in both themes (dark coloured and
   black-and-white mono): no prices, no checkout, balance/history/
   transfers/spending intact, nothing invisible against its background.

## What else the audit fixed (2026-12-31)

- **Price-list arbitrage (high):** the pricing region came from the
  request body / legacy metadata, and the NGN list is the cheaper one —
  a USD-region buyer could claim it for ~35% off. The region now comes
  from the account's profile country, server-side, everywhere.
- **Refunds kept the coins (high):** `refund.processed` was ignored and
  `charge.reversed` only closed pending rows. Refunds now claw back the
  proportional share idempotently (partial refunds cumulatively), a
  refund before the credit tombstones the reference so the late credit
  nets to zero, spent coins become a bounded negative-balance debt, and
  a redelivered `charge.success` after a refund cannot re-credit.
- **Metadata veto (medium):** session-less settlement trusted
  client-set metadata for the owner; a tampered `user_id` could block a
  legitimate recorded purchase. The purchase record is now the authority.
- **Key mode (medium):** test/live mismatches and test keys in production
  now fail closed instead of crediting real coins for test-card charges.
- **Hardening (low):** webhook/verify body caps, strict amount parsing
  (no `Number()`/`parseInt` coercions), metadata/reference agreement,
  FX-rate sanity band, 64-bit reference suffix, constant-time cron
  secret comparison, admin grant amount/note strictness.

Known limits, stated plainly: profile country is self-declared, so
regional pricing is honor-system (a product rule, not a payment hole —
the charged price always matches the list the server chose); a missed
refund webhook needs dashboard reconciliation (above); balances are
32-bit integers, so a single account cannot hold more than ~2.1B coins.
