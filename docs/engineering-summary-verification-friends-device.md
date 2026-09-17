# WHISPER — Verification Apply Fix, Friend Affordance, Live Device: Engineering Summary

Branch: `arena/01a0adb7-whisper` · Base: `a006b9f` · Date: 2026-09-17

Four defects, one of them fatal to a paid feature. Nothing was rebuilt: the
existing call engine, chat, coins, feed and admin surfaces are untouched
except where a fix required them.

---

## 1. Verification applications never worked (fixed)

**Symptom.** "Apply & Pay 40 Coins" always failed with *"Your application could
not be submitted. You have not been charged."* The review queue could never
contain anything, so no badge could ever be approved.

**Cause.** `purchase_verification_application` (202609160001) declared its
parameter as `user_id` and then referenced it **unqualified** beside columns of
the same name:

```sql
update public.coins
   set balance = balance - 40, updated_at = now()
 where user_id = user_id and balance >= 40   -- parameter or column?
```

PL/pgSQL's default `variable_conflict = error` makes that a hard error:

```
ERROR:  column reference "user_id" is ambiguous   (SQLSTATE 42702)
```

The whole transaction aborts — before the debit, the application row, the
ledger row and the notification — and the route's blanket `catch` turned the
42702 into the generic 500 copy. The same latent ambiguity sat in the
`verification_applications`, `coin_transactions` and `notifications` inserts,
which all used the bare parameter in a `VALUES` list.

**Reproduced** against a real Postgres engine (PGlite) with the shipped function
body, before the fix: `CALL FAILED: column reference "user_id" is ambiguous`,
balance untouched at 100, zero application rows.

**Fix** (`supabase/migrations/202609170002_verification_apply_ambiguous_column_fix.sql`):

- the parameter is renamed to `target_user` — the convention
  `ensure_coin_wallet(target_user)` already uses — so no name can collide;
- every statement is aliased (`p`, `c`, `a`), so no reference is ever bare;
- the old signature is **dropped** first: `create or replace` cannot rename an
  argument, and leaving two identical-arity overloads would make PostgREST
  refuse to choose (PGRST203);
- grants are re-declared after the drop (`authenticated, service_role`;
  `public, anon` revoked);
- `app/api/verification/apply/route.ts` sends `target_user` — PostgREST
  resolves an RPC by argument **name**, so a stale key is a 404, not a type
  error;
- 202609160001 is corrected in place as well, so a fresh replay never
  recreates the broken variant.

**Verified after the fix**, on the real engine: `{"status":"pending",
"balance":60,"success":true}` · one application row · one ledger row · the
notification written · a second call answers `already_pending` without
charging again · another user's id answers `unauthorized` · a 10-coin wallet
answers `insufficient_coins` with the balance untouched.

## 2. The verification dialog was invisible in light theme (fixed)

The panel hard-coded `rgba(255,255,255,…)` for its borders, fills and type. On
the dark glass that reads correctly; on the light theme's near-white glass the
same values are white-on-white — the dialog went unreadable the moment the
theme flipped.

Every colour in `VerificationModal` and its CSS now comes from theme tokens
(`--bridge-text`, `--bridge-text-secondary`, `--fill-*`, `--hairline`,
`--theme-accent-*`, `--theme-warning/error/success`), which invert with the
theme. A guard asserts the component contains no literal white at all.

`Modal`'s `glass` treatment was already theme-aware and is unchanged.

## 3. The success confirmation could never be read (fixed)

`apply()` flipped to `submitted` and then called `refresh()`, whose
`phaseFromStatus()` maps a pending application straight back to `pending` — so
the confirmation existed for one round trip and was overwritten by the status
screen. Nobody ever saw it.

- `refresh({ keepPhase: true })` updates the data under the confirmation
  without touching the phase; the confirmation stays until the user answers it
  ("Done" / "View status").
- The submitted state is now a proper receipt: a gradient seal with one
  expanding ring, **"Thanks for applying"**, the sentence that the application
  is submitted and under review by **Whisper Officials**, and a three-line
  receipt (status · coins paid · submitted at).
- A success toast fires as well
  (*"Application submitted — Whisper Officials are reviewing it."*).

**"Whisper Officials" replaces "moderator" in every string a user reads** —
the modal, the perks list, the verified badge's default label, the `/u/`
badge title, the profile status line, the post-report toast and the
submission notification. The word survives only where it means the internal
role: admin-panel copy, code comments, and the moderation engine's docs. A
guard greps the user-facing files (comments stripped) and fails on any
remaining literal.

## 4. The friend affordance (rebuilt)

- **Add friend** is now a drawn mark — a head with a plus at its side — rather
  than a stock `UserPlus` whose plus is a separate stroked cross floating in a
  24-unit grid. At 16px the stock glyph reads as two icons; this one reads as
  one.
- It sits on a **pink** plate (`--theme-accent-pink`), because that is the
  brand's affirmative colour and the tick it replaced was borrowed from a
  different vocabulary entirely. Hover, active and focus-visible states
  included.
- **Once two people are friends the control disappears**, and the word
  **"friends"** is written under the author's name in small, quiet type
  (`.feed-friends-note`) — a fact about the relationship rendered under the
  person it belongs to, not a second badge competing with the verification
  mark.
- Pending keeps the amber clock; an incoming request gets the filled pink
  plate.

Verified by rendering the real component and asserting the markup
(`tests/feed-replies.test.mjs`).

## 5. The live phone preview is now a real phone (rebuilt)

The old mockup drew the hardware in CSS: 330 × 500, a **0.66** ratio where
every iPhone since the X is **0.46**; loose status-bar characters, no island,
no buttons, and a chat UI with no receipts, no day divider and no scroll model.

It is now two layers, aligned to the pixel:

1. **`public/assets/phone-frame.png`** (740 × 1500, the hardware's own 0.4933
   ratio) — a photographic plate: titanium rails with antenna lines, action /
   volume / power / Camera-Control buttons, the Dynamic Island and its lens,
   and the glass bezel, with a **transparent screen aperture**.
2. **A live DOM interface** clipped to that aperture and painted
   *underneath* the plate, so the bezel and island sit over the interface the
   way they sit over a real screen.

The aperture's position inside the plate is **measured from the source image**,
not guessed — `SCREEN = { left: 4.955%, top: 2%, width: 90.09%, height: 95.889% }`.

The interface scales with the device, not the viewport: the aperture is a
`container-type: size` box and `.phone-app` sets `font-size: 4.44cqw`, with the
whole screen expressed in `em`. One number sizes the entire interface at any
width — no breakpoint, no duplicated sizes, and Lucide icons scale with the
type via `.phone-app svg.lucide { width: 1.4em }`.

What the screen does, all of it the real product's vocabulary: a drawn iOS
status bar, the chat header (back, ghost avatar, presence, call, overflow), a
day divider, corner-tightened bubbles with in-bubble timestamps **and delivery
ticks**, a delivery line under the last outgoing message, four message kinds
(text, reaction, photo, voice note) and the composer with its control set and
the home indicator. Messages stack from the composer upward and older ones
dissolve under the header, so the loop reads as a conversation in progress.

The hero's width is capped by the viewport height
(`lg:w-[min(27vw,300px,calc(49.33vh-142px))]`) because the hero is `lg:sticky`
and a pinned block taller than the viewport leaves its bottom permanently
below the fold.

`public/assets/phone-hero.png` (the previous 3D-tilted render) was unreferenced
and is removed.

## 6. New guards

| File | Guards |
|---|---|
| `tests/verification-moderation.test.mjs` | the exact `where user_id = user_id` shape cannot return (comments stripped); the parameter is `target_user`; every statement is aliased; the old signature is dropped; grants survive; the route sends the renamed argument; the confirmation survives its own refresh (`keepPhase`); no user-facing "moderator" copy; the panel contains no literal white |
| `tests/landing-layout.test.mjs` | the plate's real IHDR dimensions equal the CSS `aspect-ratio`; the interface is sized in `cqw`; the aperture is a size container; the plate is painted over the screen; the measured inset is unchanged; no second CSS-drawn phone; the hero's height-derived width cap |
| `tests/feed-replies.test.mjs` | the head-with-plus mark exists in the rendered markup; "friends" is written rather than marked; no control renders in the friends state; the plate is pink |

## 7. Verification performed

- `npm test` — every suite green, including the two-user call flow (12
  scenarios), payments, and the new guards.
- `npx tsc --noEmit` — clean. `npx eslint` on every changed file — clean.
- `npm run build` — compiles, 89 static pages.
- The apply fix was executed against a real Postgres engine (PGlite), not only
  inspected: the failure reproduced before, and the debit / application /
  ledger / notification / duplicate-guard / authorization paths all verified
  after.
