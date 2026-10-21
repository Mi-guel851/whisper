# Production stability pass — navigation, identity, copy, calls, reactions, delivery

Date: 2026-10-21 · Branch `arena/6871e4af-whisper` (base `f42b7ff`, PR #182)
Scope: `whisper-native/` only. `git diff --stat -- . ':!whisper-native'` is empty;
no migration, web-app or backend change was made or deployed.

This pass starts from the merged state of PR #182. It re-examines each reported
area against the source, keeps what was already correct, and fixes what was
still wrong. Every claim below is either a command that was run here or a
file-and-line fact. There is no emulator, Android SDK, JDK or live Supabase
credential in this environment, so nothing below should be read as a device
test — see §9.

---

## 1. What this pass changed, in one table

| # | Area | Defect found | Fix | Where |
|---|---|---|---|---|
| 1 | Verification badge | **A private copy of the verified state in every surface**: each screen started at `false` and asked `verified_author_ids` itself. Opening a chat reset the header badge to false and waited for a round trip; the same person could be verified in the inbox and unverified in the chat; a screen with 20 people asked once per screen; nothing was remembered between visits. `ProfileScreen` used a *different* RPC, and `SendWhisperCard` a third call, so "verified" was not one answer. | One module-level store + one coalescing fetch (`lib/verifiedCore.ts`, `lib/verified.ts`). Unknown renders **no badge**, never `false→flicker`. Tri-state, 10-minute TTL with stale-while-revalidate, 200-id chunking at the RPC's own limit, failures record nothing. All call sites migrated. | `lib/verified.ts`, `lib/verifiedCore.ts`, `app/conversation.tsx`, `app/(tabs)/dms.tsx`, `app/(tabs)/discover.tsx`, `app/friends.tsx`, `app/create-whisper.tsx`, `components/feed/WhoToFollowModule.tsx`, `screens/profile/ProfileScreen.tsx`, `components/SendWhisperCard.tsx`, `lib/account.ts` |
| 2 | Composer limits | The composer's own verification was fetched inline, starting at `false`; a verified account briefly saw the unverified body/gallery limits. | Same store, still conservative: `false` until the server confirms. | `app/create-whisper.tsx` |
| 3 | Sign-out | Verification cache survived an account switch on a shared phone. | `resetAccount()` clears the store; only a server-confirmed cached `true` is re-seeded on the next sign-in. | `lib/account.ts` |
| 4 | Dead route | `ProfileScreen` pushed `/guidelines`, which is **not a route** — the "Whisper before you speak" sheet opened the not-found screen. | Points at `/community-guidelines` (the destination Settings already uses). A filesystem-derived route test now fails on any unregistered push. | `screens/profile/ProfileScreen.tsx`, `tests/route-targets.test.mjs` |
| 5 | Dead constant | `ROUTES.TOPIC = '/topic'` names no file (`app/topic/[topic].tsx` is the only topic screen); a push of it would land on not-found. | `'/topic/[topic]'`. | `constants/routes.ts` |
| 6 | Cold deep link | `app/call.tsx` renders `null` and called `router.back()` unconditionally. Reached with nothing on the stack (old notification link, shared link, resumed intent) the reader was left on an empty window with no way out. | `router.canGoBack()` → back, otherwise `returnToTab('feed')` (pops to the dock when present, pushes once when not). | `app/call.tsx` |
| 7 | Grouped reactions | Grouping was already keyed by `(message_id, user_id)`, but `❤️` (U+2764 U+FE0F) and `❤` (U+2764) are different strings and rendered as **two identical chips**. | `emojiKey()` folds variation selectors (ZWJ families untouched); the chip keeps the emoji presentation. Database already has `primary key (message_id, user_id)` + participant RLS. | `lib/reactions.ts` |
| 8 | Reactions performance | `groupReactionsByMessage` called `groupMessageReactions(rows, id)` once **per message**, and each call re-deduped the entire reaction list. O(messages × reactions) on every tap and every realtime event. | One pass over the deduplicated rows; identical output. Measured 1 958 ms → 4.6 ms on 2 000 messages / 6 000 reactions (§7). | `lib/reactions.ts` |
| 9 | Refused sends vanished | `flushOutbox` **dequeued** an entry the server refused. The transcript renders queued rows from that queue, so a blocked/paywalled/RLS-refused message disappeared from the thread — the words were lost. The module's own docstring claimed the row stayed with Retry; it did not. | The refusal is recorded **on the entry**, persisted, and the entry is kept. The flush skips refused entries (no retry loop); the bubble says "Not sent" with a real Retry that clears the refusal and re-queues. | `lib/outbox.ts`, `lib/types.ts`, `app/conversation.tsx` |
| 10 | Copy | Settings carried helper sentences that restated a row or repeated the same Android fact twice; three sheets carried filler subtitles; preview-mode descriptions were longer than the fact they carried. | Trimmed (list in §5). Privacy, permission, payment, irreversible-action and security copy kept, as are accessibility labels. | `app/settings.tsx`, `lib/notificationPolicyCore.ts`, `screens/profile/ProfileScreen.tsx`, `screens/profile/AccountOptionsSheet.tsx` |
| 11 | Route coverage | No durable check that a pushed destination exists. | `tests/route-targets.test.mjs` derives the route table from `app/**` and checks **every** static destination, the `ROUTES` table, template prefixes and the `/guidelines` regression. | `tests/route-targets.test.mjs` |
| 12 | Official seal | The gold official mark was inferred from `username === "whisper"` — a handle an account can hold and edit. That is a privileged-looking identity mark decided by a string. | Read `public_feed_posts.author_role === "whisper_creator"`, which the database only grants to allowlisted, confirmed creator emails and freezes after insert. A creator with no posts on the first page gets the ordinary verified mark instead of an inferred official one. | `screens/profile/ProfileScreen.tsx` |

## 2. Verification — one answer per person

`verified_author_ids` is SECURITY DEFINER, `stable`, checks `is_verified` **and**
`verification_expires_at > now()`, caps its input at 200, and returns only the
verified ids (`supabase/migrations/202609160001_verification_and_moderation.sql:247`).
That contract shapes the store:

* **unknown ≠ unverified.** `read` returns `null` when nobody has asked; every
  badge renders `=== true`, so an unknown person shows nothing. This is what
  removed the flash: nothing resets to `false` any more.
* **a failed request teaches nothing.** The RPC error path skips `apply`, so the
  previous answer stays and the id remains eligible for a retry.
* **200-id chunks.** The RPC silently truncates; a chunked request means the tail
  of a follower list cannot be marked unverified by truncation.
* **stale-while-revalidate.** After 10 minutes the answer is re-asked in the
  background, but the last server answer stays on screen until it is replaced —
  a tick does not disappear mid-conversation (§`readStale`).
* **no optimistic grant.** There is no code path that writes `true` except a
  server response or the account's own reconciled status
  (`my_verification_status`, `verification_latest`). A username, a local flag or
  a client field cannot produce a badge.
* **session-scoped.** Sign-out forgets every id.

Migrated surfaces: feed hero + drawer (account store), chat header, inbox rows,
friend rows, discover rail, who-to-follow, profile header (self and other), the
anonymous-whisper card, and the composer's own limits.

## 3. Navigation

Already correct from the previous pass and re-verified statically: one
`activeTabFor(pathname, navigatorTab)` source for the highlight; a 320 ms
same-destination guard; `lazy` tab screens with `animation: "none"`; a
`RouteErrorBoundary` per pushed scene and per tab; `+not-found` recovery;
`openTab`/`returnToTab` so a pushed screen never stacks a second dock.

New in this pass: the route table is now checked against the filesystem
(`tests/route-targets.test.mjs`), the two dead destinations are fixed, and a
cold `/call` has an exit instead of an empty window. The test also pins that a
call screen never hangs up on back-navigation.

## 4. Calls

Re-verified, not rebuilt:

* one `callSession` singleton above the navigator (`app/_layout.tsx`), so a
  route change cannot end or duplicate a call;
* the compact pill is a sibling of the navigator, **not** inside a `Modal`, so
  it survives navigation and remains tappable;
* mute, speaker and the timer are session state, not screen state — the pill and
  the sheet read the same snapshot, so minimizing and returning preserves them;
* Android foreground service: `START_NOT_STICKY`, `intent == null → stopSelf()`,
  type degrade chain, `IMPORTANCE_LOW`, native chronometer, Mute/End actions,
  `STOP_FOREGROUND_REMOVE` on end;
* **video is not a path in this app.** `lib/calls/callFormat.ts` says it plainly:
  "this app places voice calls only". There is no camera to pause and no video
  surface to degrade, so no code was written for a state that cannot occur; the
  requirement is vacuous here rather than skipped.

## 5. Copy

Removed (redundant, restated the heading/label, or duplicated the sentence
next to it):

* `app/settings.tsx`: the "Turns off all alerts below" row is kept (it explains
  the cascade); removed the second Android-times fact that repeated the battery
  row, the duplicate bubble caveat paragraph, and shortened the lock-screen
  sentence and the footer.
* `lib/notificationPolicyCore.ts`: three preview descriptions and the bubbles
  detail shortened to the fact each states.
* `screens/profile/ProfileScreen.tsx`, `screens/profile/AccountOptionsSheet.tsx`:
  three filler subtitles removed ("Changes save… instantly.", "What you can do
  with this profile.", "Everything the old profile page listed…").

Kept on purpose: privacy/permission explanations (`By country only — never your
location`), the lock-screen consequence, the irreversible-action wording, the
sign-out copy, and every `accessibilityLabel`. `tests/settings-copy.test.mjs`
pins both the removals and the survivors.

## 6. Delivery states

The five states the brief asks for exist, and are now coherent:

| State | Where it lives | What the user sees |
|---|---|---|
| cached | `lib/offlineCache.ts`, `lib/account.ts`, `lib/identity.ts` | last known profile/transcript/verification on the first frame |
| optimistic | `sending-…` rows, reaction preview, feed like/save/vote, friend toggle | the action is visible immediately |
| confirmed | server row replaces the optimistic one by client id | no duplicate, no reorder |
| pending-failed | `send_state: "failed"` (feed post, reply) and now queued messages | "Not sent" (message) / "Couldn't post — Retry" (post); nothing silently dropped |
| offline | `lib/net.ts` + `lib/outbox.ts` | "Queued — it'll send when you're back online" + clock glyph; flush on reconnect/foreground/cold start |

Nothing security-sensitive is optimistic: verification, coin balance, payment
result and entitlements are written only from a server response.

## 7. Performance — the one measured fix

`groupReactionsByMessage` was quadratic. Measured in this sandbox (Node
v22.22.3, synthetic rows, three runs averaged, `lib/reactions.ts` imported
directly):

| Rows | Before | After |
|---|---|---|
| 500 messages × 3 reactions | 86.0 ms | 1.6 ms |
| 2 000 messages × 3 reactions (6 000) | 1 958.4 ms | 4.6 ms |
| 5 000 messages × 3 reactions (15 000) | 17 612.9 ms | 13.1 ms |

The function runs whenever `reactions` changes — every tap and every realtime
event — so this was the difference between a chip that appears under the thumb
and one that appears after a visible pause in a long thread. The rewrite is
output-identical to the per-message definition it replaced
(`tests/reaction-grouping-scale.test.mjs` asserts equality on mixed rows,
duplicates, missing fields and replays, and pins the scaling with a loose
30× bound for 10× the input).

Not claimed: any device frame rate, startup time or memory number. No profiler
or device is available here; the audit of the feed list (recycling budget,
`removeClippedSubviews` reasoning, memoized derivations, stable viewability
callbacks) is source review, not measurement.

## 8. Tests added

| File | What it pins |
|---|---|
| `tests/verified-badge.test.mjs` (5, +1) | the gold seal reads a server-frozen `author_role`, never a username |
| `tests/verified-cache.test.mjs` (10) | unknown ≠ unverified; failed request records nothing; 200-id chunking; staleness re-asks without blanking; emoji-key grouping; replay dedupe |
| `tests/route-targets.test.mjs` (7) | every static destination resolves; `ROUTES` only names real screens; template prefixes; `/guidelines` regression; cold `/call` escape |
| `tests/reaction-grouping-scale.test.mjs` (5) | single-pass output equals the per-message definition; duplicates/malformed rows; realtime replays; scaling bound |
| `tests/outbox-failed-retention.test.mjs` (4) | refusal is recorded, not dequeued; flush skips it; bubble has a real failed state; Retry goes through the queue |

## 9. What actually ran

* `./node_modules/.bin/tsc --noEmit` — **0 errors**.
* `npm test` — **761 / 761 pass** (`node --experimental-strip-types --test tests/*.test.mjs`).
* `npx expo export --platform android` — **success**, one Hermes bundle,
  7 517 854 bytes (`dist/_expo/static/js/android/index-91a1dd65ce8060c6ab13fc21ec6c01cc.hbc`).
* `node` benchmarks in §7 — ran here, on synthetic data.

**Not run, and therefore not claimed:** Kotlin/Gradle compile, APK build,
emulator/device install, multi-device realtime, live RLS verification, live
Supabase migration. This container has no JDK, Android SDK, `adb`, emulator or
credentials. The Kotlin service source is asserted structurally (it is generated
by `plugins/withWhisperCallService.js`), which is not a compile.

## 10. Residual risks and honest limits

1. **No device evidence.** Every claim about smoothness, call audio, background
   behaviour or notification delivery is source-level. OEM battery managers can
   still stop any app; the foreground service is a best effort, not a guarantee.
2. **Stale badges are possible by design.** Up to 10 minutes of a revoked
   verification, or indefinitely while offline, from the last server answer. That
   is the cost of never blanking a badge; the alternative was the flicker this
   pass removed.
3. **Feed card badge vs store.** Feed rows carry `author_verified` computed by
   the feed RPC (same `is_verified` + live expiry), so a card can lag a profile
   until the feed refreshes. Both are server-derived; neither is inferred.
4. **Database limits.** Reaction uniqueness and RLS are enforced by the existing
   migration; the *multi-user* realtime behaviour cannot be exercised without a
   backend.
5. **Placeholder routes** (`/blocked-keywords`, `/pinned-messages`,
   `/picker-test`) are pre-existing "coming soon" surfaces. They open and say
   so; they are not blank and were not removed.
