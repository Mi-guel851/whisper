# The coin page, ported

**Status:** done on `arena/0bdab621-whisper`, 2026-10-20.
**Source of truth:** `app/coins/page.tsx` + `components/wallet/CoinMembership*.tsx` + `app/premium/coins.css` (web; `app/premium/page.tsx` re-exports `../coins/page`).
**Port:** `whisper-native/app/coins.tsx` + `whisper-native/components/coins/*` (`whisper-native/app/premium.tsx` re-exports `./coins`),
`components/TransferCoinsSheet.tsx`, `components/CoinReceiptSheet.tsx`.
**Guards:** `whisper-native/tests/coins-web-parity.test.mjs`,
`whisper-native/tests/coins-minimal-layout.test.mjs`,
`whisper-native/tests/brand-gradient.test.mjs`.

The native app already had a coin store. It was *reference-inspired*: the same
job, drawn from the same design language, but with its own headings, its own
spacing and a handful of affordances the web page does not have. This pass made
it the web page — the same sections in the same order with the same words and
the same measured numbers — and wrote down the four places it still cannot be
the web page, with reasons.

---

## 1. What the page is, top to bottom

| # | Section | Web | Native |
|---|---------|-----|--------|
| 1 | Header | back button, `sr-only` `<h1>Whisper Coins</h1>`, `CoinPill` on the right | back button, `CoinPill` on the right (`accessibilityLabel` carries the page name) |
| 2 | Hero | `.coins-hero` — **the action rail, no figure** | `CoinActionRail` in `styles.heroCard` |
| 3 | Rail | Buy Coins / Send Coins / History / More | same four, same order, same labels |
| 4 | Address | one line: link mark, address, copy, gradient transfer pill | `styles.addressCard` |
| 5 | Membership plans | `CoinMembershipPlans` (`Free` / `Premium` / `Gold` switcher, 9 `32×32`-icon benefit rows, `All features`, manual purchase confirm modal) | `CoinMembershipPlans` |
| 6 | Verified card | `coins-premium` — badge, state, benefits, one CTA | `CoinPremiumCard` |
| 7 | Buy coins | `Get Whisper Coins` / `Via Paystack`, `Enter Coin Amount` | `styles.buySection` |
| 8 | Your membership | `CoinMembershipStatus` (`This cycle` / `Verification` tabs + `Nothing you’ve built gets left behind`) | `CoinMembershipStatus` |
| 9 | Ledger | toolbar (4 filter tabs + Refresh), `Wallet History` heading + count, rows, empty state | `styles.historyToolbar`, `CoinHistoryHeading`, `CoinHistoryRow`, `CoinHistoryEmpty` |
| 10 | Overlays | More modal, verification, transfer, receipt, membership confirm | More `Sheet`, `VerificationSheet`, `TransferCoinsSheet`, `CoinReceiptSheet`, membership confirm `Sheet` |

The balance appears exactly once as a number — in the header pill. That was
already true on the web (2026-10-20) and is now true natively; the store has no
second place to read it.

---

## 2. What changed in this pass

Every line below was a measured difference against `coins.css`, not a taste
call.

### Sections and layout

- **The ledger heading came back.** `Wallet History` plus the
  `4 of 12(+)` count lived inside `components/wallet/TransactionHistory.tsx` on
  the web, so every page with a ledger has it. It was missing natively. Added as
  `CoinHistoryHeading`, rendered by the store and by `app/coin-history.tsx`.
  The count is the web's, exactly: `visible of total` under `All` with a `+`
  when the server holds rows this session has not fetched, and
  `visible of filtered label` under a filter.
- **The toolbar became two rows.** `.coins-filter-tabs { flex: 1 0 100% }` makes
  the four tabs own a line and pushes `Refresh` underneath, right-aligned. The
  native version had squeezed tabs and button onto one row.
- **Refresh is the web's pill.** 30dp minimum height, 12dp side padding, accent
  line, accent wash, accent ink, 11.5/700. It was muted ink on a plain wash.
- **Pull-to-refresh removed from the store.** The web page has a Refresh button
  and no pull gesture; two ways to answer the same question is what the port is
  supposed to end. (`app/coin-history.tsx`, a native-only route, keeps its
  `RefreshControl` — see §4.)
- **The empty state is the chest.** `CoinChestIllustration` was ported path for
  path from `components/profile/CoinChestIllustration.tsx` into
  `whisper-native/components/coins/CoinChestIllustration.tsx`, sized 88dp like
  `.coins-empty-art`, and `Show everything` was added — the filtered empty state
  was a dead end without it.
- **Glass is gone from the verified card.** `.coins-premium` is a flat
  `--wallet-card` with a hairline and one radial bloom in the corner. The native
  card was a strong glass panel inside a gradient shell. It is now the flat card
  plus the same bloom (`react-native-svg` radial gradient), the badge is 40dp
  with a 20dp glyph, the benefits use muted ink and the CTA lost its chevron.
- **Header and hero metrics** now match the stylesheet: header `min-height: 44`,
  8dp below; back button 36dp in `hero-fill` rather than the accent wash; hero
  `6px 4px 4px` with no plate; address row `6px 4px 6px 8px` and 10dp above;
  the transfer pill carries the `0 5px 14px` brand shadow.

### The rail

- 52dp wells (48 on ≤360dp phones), 20dp glyphs (18 on ≤360), `0 6px 18px` brand
  shadow on primary wells and none on the quiet one.
- Labels already matched; the rail's `gap: 10px; margin-top: 22px` and
  `.coins-action { padding: 4px 0 2px }` now do too.

### The buy grid

- **The unselected rim is a hairline, not an accent.** All four cards wore a 29%
  accent border, which made the selected card indistinguishable. Default is now
  `--wallet-card-line` (9%), `is-popular` keeps 26% accent, and the selected card
  gets the 1.5px gradient ring (the web's `0 8px 26px` glow is not reproduced —
  see §4.5).
- `is-selected` no longer changes geometry — only ink and elevation.
- Price ink is `--wallet-ink`, not the accent; `min-height: 20`; status slot 18dp;
  bonus line `margin-top: 2`; card padding 12 (amount 27) on narrow phones.
- The ribbon reads `Popular` and is uppercased by style, like the web.
- `Processing…` is the web's glyph (one ellipsis character, not three dots).
- A purchase in flight locks **every** Buy button, as `disabled={busy !== null ||
  ratesLoading}` does on the web; only the clicked card spins.
- The Buy pill carries the `0 5px 14px` brand shadow.

### Chips, rows, pills

- Unlock chips: `--wallet-card-line` border, `is-free` cost pill on
  `--wallet-hero-fill` / `--wallet-card-line`, heading rate right-aligned at 45%
  max, 12/12.5/10.5 padding-and-type on narrow phones.
- Ledger rows: card-line border (they wore the accent line).
- Filter tabs: `--wallet-card` background.
- Header pill: 34dp, 9dp side padding, 5dp gap, 148dp cap (124/6/3 on ≤360).

### Copy

No sentence was paraphrased. The shop note, the charge note, the transfer
warning, the empty states, the receipt rows, the More rows and the verified
card's three states are the web strings verbatim, and
`tests/coins-web-parity.test.mjs` compares them against `page.tsx`,
`TransactionHistory.tsx`, `TransferCoinsModal.tsx` and `WalletReceiptModal.tsx`
in one list.

---

## 3. The transfer sheet and the receipt

Both were already close; the divergences were the ones a hand-port invents:

- The **balance row** was painted with the app-wide brand gradient and carried a
  `COINS` unit. On the web it is a neutral `--fill-2` well: label left, yellow
  figure right. The only gradient in that modal is the Send pill.
- The recipient echo had grown a bordered `Recipient` chip. The web shows the
  normalized address, mono and green, in the field's own message slot.
- `can&apos;t` was left as an HTML entity in a React Native `Text`; it renders,
  but it is not what the source says.

The receipt sheet already matched row for row (`Transaction type`, `Details`,
`From`, `To`, `Fee` — transfers only, `Date`, `New balance`) and both buttons.

---

## 4. The four exceptions

These are the places where "exactly as it is" is not achievable or not
desirable. Each one is a decision, not an omission, and the parity test fails if
the list grows without this document growing with it.

### 1. `BottomNavigation` — the dock

The web renders a `<BottomNavigation />` on every page. In the native app the
dock **is** the tab layout (`app/(tabs)/_layout.tsx`); it is not a page
component. `/coins` is a root-stack route pushed from the profile, so it sits
above the tabs with a back button and no dock — the same shape as every other
pushed screen. Mounting a second dock inside the route would give the app two
navigation systems that disagree about the current tab.

### 2. `Grant Coins` — the admin card

The web shows an admin-only card (`isAdminEmail(..., "client")`) between the
address row and the unlock grid. **The native client has no admin surface at
all**: no `app/admin/`, no role helper, no admin RPC path. Building the card
would mean inventing a client-side admin test — a gate that only hides pixels
and grants nothing — on top of a permission model that lives in the database.
When the native app grows an admin section, this card comes with it.

### 3. Bubble styles — one gradient per style, not two colours

The catalogue is the same six keys (`aurora, midnight, violet, ember, mint,
glass`) at the same prices, owned by the server, with the same three badge
states and the same disabled rules. The *data model* differs:

- Web: `BubbleStyle = { dark: { bg, border }, light: { bg, border } }`, painted
  through `data-bubble-style` CSS variables.
- Native: `colors: [string, string]`, fed to a `LinearGradient`, because a chat
  bubble on RN is a gradient surface and a two-colour CSS pair has no RN
  equivalent for translucent styles.

The native catalogue is the real one for RN. Consequence worth knowing: the
`glass` style's translucency cannot be reproduced by a gradient, so on native it
reads as a softer two-stop gradient instead of a blurred pane.

### 4. `FlyingCoins` — one flourish the web does not have

A short coin spray fires when a purchase succeeds. It is decoration on a state
that both clients already report identically (the balance comes from the server
and the toast says the same thing), so it cannot make the two disagree. Removing
it was not worth deleting a native-only delight; it is listed here so nobody
finds it later and calls it drift.

### 5. The web's box-shadows are not reproduced

`.coins-gradient` and `.coins-action-well` carry glows on the web. This app
bans view shadows on controls — an iOS view shadow can silhouette its own
contents — and enforces it in `tests/native-flat-controls.test.mjs` plus
`scrubGlow` in `lib/theme.ts`. So the port carries the *shape* of each state
(the gradient circle on the rail, the gradient CTA on the amount card) and
drops the blur. (The 1.5px selection ring the old bundle cards wore went away
with the bundles on 2026-11-02; the buy section is a single amount card with
no selected state.)

Also native-only, and outside this page: `app/coin-history.tsx`, a full-height
ledger route the web does not need because its page is the whole canvas. It
reuses the same rows, filters, receipts and empty state, and keeps a
`RefreshControl` because a full-height list on a phone expects one.

---

## 5. Guards added or rebased

- **New:** `whisper-native/tests/coins-web-parity.test.mjs`
  1. forty-six user-visible strings must exist in *both* clients;
  2. the sections must appear in the web page's order, anchored at each render
     root, with one native beat per web beat;
  3. twelve measured numbers are compared as CSS-rule-to-native-style pairs
     (amount card/input 20px, card line, pill 34/9/5/148, rail 52/10/22, unlock
     152/14/32, ledger 58/10/12, count 11, chest 28/20);
  4. the four exceptions above are documented, there is no `<BottomNavigation`
     and no `isAdminEmail` on the store, and `app/admin/page.tsx` still does not
     exist.
- **Rebased, not relaxed:** `coins-minimal-layout.test.mjs` pinned the old hero
  box at 130dp and the old pill at 32dp. The hero now asserts the web's own
  arithmetic — 82dp action cell + 22 margin + 6/4 padding = 114 — and the pill
  asserts all five of the web's compact metrics instead of only the height.
  `brand-gradient.test.mjs` now asserts the pull gesture is *gone* and the
  Refresh button is present, and the shell/hero/address metrics are the
  stylesheet's.

---

## 6. Verification

| Gate | Result |
|------|--------|
| web `tsc --noEmit` | 0 errors |
| web `npm test` | exit 0 |
| web `npm run test:sql` | `SQL CHECK PASSED` |
| native `tsc --noEmit` | 0 errors |
| native `npm test` | all pass (includes the new parity suite) |
| native `npm run glass:coverage` | regenerated; `docs/GLASS-COVERAGE.md` current |
