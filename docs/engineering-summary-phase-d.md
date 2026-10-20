# WHISPER — Phase D: feed search, gallery entitlement, onboarding gate, wallet parity

Branch: `arena/1118ac5b-whisper` · Base: `2c91a32` · Date: 2026-10-20

Ten pieces of work, both clients, one pass. Nothing was rebuilt: the feed
reader, the wallet, the composer, the auth screens and the router keep their
shape. What changed is what they answer, what they refuse, and where the rule
lives.

| # | Item | Client |
| --- | --- | --- |
| 1 | Search has a grammar, and the database applies it | web + native + SQL |
| 2 | Pull-to-refresh re-asks the question it claims to ask | web + native |
| 3 | Multi-photo posts are a verified-badge entitlement again | web + native + SQL |
| 4 | A guest sees all four photos of a gallery | SQL |
| 5 | The reply box is visible while you type | web + native |
| 6 | Gallery uploads survive one phone's uplink | web + native |
| 7 | Country picker, and a profile cache written by both paths | native |
| 8 | Signup cannot leak into the app, and cannot be silently closed | native |
| 9 | Wallet parity: bubble styles, the ledger toolbar, the More sheet | web + native |
| 10 | Timeline photos are 1:1 thumbnails; the viewer keeps the real ratio | web |

---

## 1. Search has a grammar, and the database applies it

**Symptom.** Search matched words and nothing else. "Only photos", "only
verified", "only Ada's posts", "since last Tuesday" had no expression, and the
one workaround that existed — filtering the visible rows — answered *"nothing
found"* whenever the matching posts were on page two.

**What was built.**

- `lib/feedSearchFilters.ts` (and its native twin, byte-identical in behaviour)
  parses `from:handle`, `filter:photos|polls|links|verified`,
  `min_likes:N`, `since:YYYY-MM-DD`, `until:YYYY-MM-DD`, keeps free text
  separate, and reports filter-shaped tokens that did not parse instead of
  searching for them literally. `until:` is inclusive of the day named; the
  bound sent is the next midnight.
- `components/feed/FeedSearchFilters.tsx` + `.feed-filters` CSS render the
  grammar as chips under the field. A chip *rewrites the query string* through
  `toggleFilterToken`, so the text and the chips cannot disagree, and a search
  survives a deep link.
- Migration `202610210002_feed_search_filters.sql` adds `public_feed_search`
  with the full predicate set and turns `public_feed_page` into a one-line
  wrapper that passes nulls — the ranking still has exactly one implementation,
  and every old build keeps calling a function with the signature it knows.
- `lib/feedApi.ts` prefers `public_feed_search`, remembers that the database
  has it, and falls back to `public_feed_page` plus local filtering only when
  the migration is missing — and then says so (`isSearchFilteringServerSide()`).
  Native does the same in `lib/feed.ts` / `lib/feedSearchCore.ts`.
- Native has a real search screen (`app/feed-search.tsx`): 350 ms debounce,
  stale responses dropped by sequence, recent searches validated on read.

**Why a token grammar and not just chip state.** Chip state can only be set by
tapping, it cannot be deep-linked, and it cannot be *typed* — and the two
clients each own their own UI. A string is the only thing that survives all
three. This is recorded at the top of both parser files.

**Not a trust boundary.** These are query hints. The reader still applies
expiry, blocking and report hiding; a malformed token can only match fewer
rows.

**Tests.** `tests/sql/feed-search-filters.check.mjs` (PGlite, 16 assertions:
filters apply, `image_path` is never selected, the migration is re-runnable,
the harness catches a filter that was never wired up), `tests/phase-d-web.test.mjs`,
`whisper-native/tests/phase-d-native.test.mjs`, `whisper-native/tests/feed-search.test.mjs`.

## 2. Pull-to-refresh re-asks the question it claims to ask

**Symptom.** Pull down on *trending*, *discussed* or *for you* and nothing new
appears, even when new whispers exist. The gesture looked broken.

**Cause.** `load({reset:true})` returns the top of the ranking. A whisper posted
a minute ago has no likes, replies or views yet, so it ranks below the page
already on screen. The refresh was answering a different question from the one
the person was asking.

**Fix.** Both clients now run the reload *and* a second query — everything
created after the newest instant already on screen (`fetchNewerPosts`,
newest-first regardless of the sort in force) — dedupe by id, put the new rows
on top and toast the count. On the search screen, refresh re-sends the current
query instead of resetting to the unfiltered first page, and toggling a filter
re-runs the search rather than re-filtering a stale window.

## 3. Multi-photo posts are a verified-badge entitlement again

**Symptom.** Four photos per post had drifted into "a web capability" — every
author was offered the gallery. Then the opposite defect appeared: an
*unverified* author could still send multiple paths and the route silently
accepted them.

**Fix.** One rule, stated in both places that can enforce it:

```ts
// components/feed/FeedComposer.tsx
const canGallery = galleriesOffered && verified;
```

```ts
// app/api/coins/feed-post/route.ts
if (imagePaths.length > 1 && !authorVerified) {
  return NextResponse.json({ error: "Multiple photos come with the verified badge." }, { status: 403 });
}
```

`verified` is threaded from the page/screen (`FeedComposerSheet` gained the
prop) and the server checks the live badge, never the client's claim. The
composer's refusal copy distinguishes the two reasons: no badge, or a
deployment that cannot store the files.

## 4. A guest sees all four photos of a gallery

**Symptom.** A public four-photo post opened by a signed-out visitor rendered
one photo. No error, no toast: the gallery quietly became a single image, so
the author had no way to know their audience was seeing a third of the post.

**Cause.** `202610010001` granted the additional-photo previews to
`authenticated` only, while the feed itself is readable by `anon` — and the
feed page renders for a guest by design.

**Fix.** `202610210003_feed_gallery_guest_reads.sql` grants exactly the three
columns the signed-in reader gets — post id, order, blurred preview — to
`anon`, under the same expiry scope and the same policy shape. `image_path` is
never granted: the full file stays behind the protected route. The SQL check
strips `--` and `/* */` comments before its negative assertions, because a
comment mentioning `image_path` is not a grant.

## 5. The reply box is visible while you type

**Symptom.** "I can type but I can't see it." Worse in the deep-link case: tap
Reply on a long whisper and the caret opens below the fold.

**Three causes, three fixes.**

1. `app/whisper-detail.tsx` wrapped the composer in
   `KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"}`.
   `app.json` already sets `softwareKeyboardLayoutMode: "resize"`, so Android had
   resized the window *and* the view shrank it again by the same amount —
   removing the only space the composer needed. Android now gets no `behavior`;
   iOS keeps `padding`.
2. Both the feed's `replyInput` and the detail screen's `input` had `flex: 1`
   inside a content-sized column. That basis is 0, and Android lays a multiline
   `TextInput` out at zero height — focusable, typeable, invisible. Replaced by
   `flexGrow: 1, flexShrink: 1, flexBasis: "auto"` with `minHeight: 40` and
   `textAlignVertical: "top"`.
3. The feed now scrolls the replied-to row to the bottom of the viewport once
   the field has focus, with the existing `onScrollToIndexFailed` handler
   covering unmeasured rows.

## 6. Gallery uploads survive one phone's uplink

**Symptom.** Single photos uploaded fine; four photos produced *"couldn't reach
the image server"* — and the assets that had already landed were stranded.

**Cause.** `Promise.allSettled` over four multi-megabyte bodies on one uplink,
each retrying on its own schedule; the first to give up produced the error, and
the successful URLs were dropped on the floor.

**Fix.** `uploadManyToCloudinary` (web) and `uploadManyImages` (native), both
at **two uploads in flight** — two bodies, not four, is what a phone uplink
carries without one stalled socket starving the rest. A single retry 700 ms
apart, only for transport failures (`CloudinaryUploadError` matching "reach the
image server"); a rejected file is a decision and is never retried. Both fail
as a whole — a gallery post must not publish three of four photos, since the
missing one cannot be added afterwards — and both give the caller the index
that failed, so the screen can say *which* photo to try again. The web page and
the native composer discard what already landed in their `catch`.

## 7. Country picker, and a profile cache written by both paths

- `whisper-native/components/ui/CountryPickerSheet.tsx`: a searchable,
  opaque, full-height sheet using the same 200-country list as the profile form
  and the same dial codes. It is registered in `tests/popup-opacity.test.mjs`'s
  audit list, because a pop-up that is not on that list is a pop-up that can
  go transparent.
- `lib/profile.ts` gained `rememberProfileComplete(userId, complete)`. Two
  writers needed the local answer and only one wrote it: `completeProfile`
  cached `true`, while `app/complete-profile.tsx` — the screen a native Google
  or email signup actually finishes on — wrote the database flag and no cache.
  A genuinely finished account therefore had no offline evidence of it, and the
  next cold launch depended on one round trip inside a launch timer. Both paths
  write now, and `false` is written too.

## 8. Signup cannot leak into the app, and cannot be silently closed

Two opposite failures, one gate.

**Leak.** `app/index.tsx` routed anything that was not `incomplete` to the
dock, so the frame that rendered while the check was still in flight already
pointed at the feed. Force-closing on the country picker and reopening was the
easiest way to see a half-finished signup sitting in the app.

- `/index` now routes nothing while `profileCheck === "checking"` (the root
  layout's launch surface is still covering that frame), and treats `unknown`
  as **not complete**.
- `/complete-profile` is the recoverable half: it verifies on mount and hands a
  genuinely completed account straight back to the app.
- `app/_layout.tsx` adds the rule where the routes are: anything outside
  `PRE_APP_SEGMENTS` (`(auth)`, `complete-profile`, `onboarding`, `legal`,
  `banned`) is refused for an unfinished account, whatever route was asked
  for and however it was reached. Local answer first, server second, `null`
  leaves the reader where they are.

**Silent close.** The native signup screen read `EXPO_PUBLIC_SIGNUPS_OPEN`
(documented inversely as `EXPO_PUBLIC_SIGNUPS_CLOSED`). A release build without
the variable refused every new account on a screen that looked like a normal
signup form.

- `lib/googleAuth.ts` now exports `SIGNUPS_OPEN = true` and `SIGNUPS_CLOSED =
  false` as constants, with the reasoning in the file: the failure mode of a
  flag is exactly what happened.
- `.env.example` says the variables are gone and that a leftover `.env`
  setting changes nothing.
- The web keeps its own gate (`lib/signupGate.ts`, `NEXT_PUBLIC_SIGNUPS_OPEN`).
  The asymmetry is a product decision, written down rather than implied.

## 9. Wallet parity

- `components/coins/BubbleStyleShelf.tsx` — the web store's chat-bubble styles,
  on the coins screen, before the ledger. Server-authoritative: owned and
  active style come from the database, the purchase goes through the same RPC
  as the web, and the shelf reports the new balance upward. Preview is a real
  `LinearGradient` built from the style's own `colors` (not the app-wide ramp),
  inset on `GLASS.border`.
- The ledger head is the web's toolbar: filter tabs left, one Refresh right —
  replacing a title, a count and a "View all" that pushed a second screen the
  web does not have.
- `More` opens a sheet (copy address / refresh balance / verified badge)
  instead of navigating; `/coin-history` stays reachable as a deep link.
- The charge note is the web's sentence, word for word.
- `lib/walletTheme.ts`: the retired hero-plate trio is kept, marked
  `@deprecated`, because the web stylesheet still declares the `--wallet-*`
  tokens and a one-sided deletion would leave the mirror looking complete.
  Seven dead styles from the old ledger head were deleted.

## 10. Timeline photos are 1:1 thumbnails; the viewer keeps the real ratio

**Symptom.** The feed's photo grid was a column of different-shaped holes: each
tile was sized by the file's own height (capped at `min(70vh, 560px)`), so a
portrait, a square and a landscape post each pushed the timeline a different
amount — and a four-photo gallery produced a ragged block.

**Fix.** `.feed-photo-image` is `aspect-ratio: 1 / 1; object-fit: cover;
object-position: center`. Tapping opens `FeedPhotoViewer`, which renders the
same URL **without** the thumbnail class (`feed-photo-full`), so "full size on
click" is true rather than approximate: the timeline crops, the viewer does
not. The test asserts both halves, including that the old `max-height` rule is
gone — a leftover would silently re-introduce the ragged grid.

## The checks, and what they changed

The pass ended with the suites as part of the deliverable, not after it. Eight
suites were failing when it started; all eight now pass, and two of them were
asserting the wrong thing rather than finding a bug:

| Suite | What it was | What was done |
| --- | --- | --- |
| `feed-search` (native) | **Real regression**: `lib/feedSearchCore.ts` imported `./feedSearchFilters` with no extension, which `--experimental-strip-types` cannot resolve | Import fixed; the fallback applies the text filter first, then the operator tokens |
| `error-gate` (native) | An upload toast showed `error.message` raw | Routed through `safeErrorMessage`, with a written fallback |
| `native-rpc-contract` | A spread (`...searchRpcArgs(filters)`) hid the new `public_feed_search` arguments from the source reader | Arguments written out key by key, so the one thing the test exists to catch is checked exactly where the newest parameters are |
| `offline-cold-start` | Asserted the *old* fork rule ("unknown goes home") | Rebased on the new rule, plus an assertion that `/complete-profile` hands a finished account back |
| `popup-opacity` | `CountryPickerSheet` mounts a Modal and was not audited | Registered, with its reason |
| `glass-coverage` | Stale generated doc | `npm run glass:coverage` — 71 routes |
| `brand-gradient` | Asserted a hero plate (`WalletHeroBackground`, 224 dp) that both clients removed on the same day | Rebased: pins the *retirement* (`.coins-hero { background: none }`, no plate constant on native, tokens marked deprecated) and the labels the screen renders today |
| `coins-minimal-layout` ×4 | A `vm` harness that read past the factory into a TypeScript helper, plus the same retired geometry | Harness cut at the factory's closing brace; geometry rebased on the rail-only hero and the pill's balance rule |

Also fixed: `tests/feed-gallery-gating.test.mjs` (item 3 + item 4, verified-only
gallery, guest grant), `tests/call-two-users.test.mjs` (the label is
direction-prefixed), `tests/feed-drawer-native.test.mjs` (tab-group routes
normalised), and a pre-existing `elevation` that the flat-controls suite pins.

### Gates

| Gate | Result |
| --- | --- |
| web `./node_modules/.bin/tsc --noEmit` | 0 errors |
| web `npm test` | exit 0 — every suite, including `tests/phase-d-web.test.mjs` (7/7) |
| web `npm run test:sql` | exit 0 — `SQL CHECK PASSED`, 16 assertions in `feed-search-filters.check.mjs` |
| native `./node_modules/.bin/tsc --noEmit` | 0 errors |
| native `npm test` | **650 pass / 0 fail** |
| native `npm run glass:coverage` | current, 71 routes |

`npx tsc` is *not* used anywhere in this pass: it resolves the unrelated
`tsc@2.0.4` package from the registry. The local binary is the type-checker.

## Deliberate deviations

1. **`public_feed_page` is a wrapper, not a wider signature.** Adding arguments
   in place would leave two overloads and let PostgREST guess which one a call
   means.
2. **`SIGNUPS_OPEN` is a constant on native.** There is no environment variable
   that closes signup on the phone, on purpose.
3. **The gallery entitlement is enforced twice.** The composer hides the
   picker; the route returns 403. The client check is a courtesy.
4. **The fallback search filters a loaded window and says so.** Pretending a
   window is a full answer is the bug this pass removed.
5. **The retired hero tokens were kept and deprecated.** The web still declares
   them; deleting one side of a mirrored palette makes the mirror lie.

## Not verified

- **No device run.** There is no Android SDK, JDK, `adb` or emulator here, so
  the keyboard fix, the country sheet, the search screen and the bubble shelf
  have not been exercised on hardware. `whisper-native/docs/CALL-NOTES.md`
  records the device checklist that must be walked before a release.
- **The migrations were applied to PGlite, not to the project database.**
  `202610210002` and `202610210003` are re-runnable and covered by the SQL
  check, but they still have to be pushed to production by hand.
- **Cloudinary concurrency was reasoned, not measured.** Two in flight (four
  allowed by the option, never used) is the cap; the real ceiling of a given
  uplink is a field measurement.
