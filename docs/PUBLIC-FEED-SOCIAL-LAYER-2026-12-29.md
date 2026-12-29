# The public feed, audited against X and Facebook — and the one thing it was missing

2026-12-29. The request: make the public feed feel like a social network while
staying anonymous, adding the major features X and Facebook have.

The honest finding first: **Whisper's public feed is not feature-poor.** Most of
what people mean by "feels like social media" was already there and already
premium. One thing genuinely was not, and it was the one that decides whether a
whisper feels *received* or merely *read*.

---

## 1. The audit (read from the code, not from memory)

| X / Facebook feature | Whisper before this change | Where |
| --- | --- | --- |
| Text + images + voice, per-post topic | **Yes** | `components/feed/FeedComposer.tsx`, `PublicFeedScreen` |
| Polls (multi-choice, live counts) | **Yes** | `FeedPoll.tsx`, `public_feed_poll_votes` |
| Replies and threaded conversations, paginated | **Yes** | `FeedReplyComposer`, `public_conversation_pages` |
| Quote posts (repost with your own words) | **Yes** | `FeedQuoteCard`, `public_feed_reposts` |
| Reposts, saves, shares, view counts | **Yes** | `FeedActionBar`, `public_feed_saves`, view RPCs |
| Post analytics (views over time, guest views) | **Yes** | `FeedAnalyticsSheet`, `public_feed_impression_events` |
| Edit a post, delete a post | **Yes** | `202609280001_feed_photo_mode_and_edit.sql` |
| Hashtags, @mentions, translation | **Yes** | `shared/hashtags.ts`, `lib/feedTranslate.ts` |
| Per-post privacy modes (photo view-once) | **Yes** | `lib/feedPhotoMode.ts` |
| "For you" ranking with time decay, diversity, seen-post demotion | **Yes, and unusually serious** | `202611040002_for_you_recommendation_engine.sql` |
| Sort tabs (For You / Trending / New / Discussed) + topic chips | **Yes** | `FeedTabs.tsx` |
| Search with filters (author, media, poll, likes, dates) | **Yes** | `feed_search_filters.sql`, `FeedSearchFilters` |
| Report, block, mute keywords | **Yes** | `FeedReportSheet`, `blocked-keywords` |
| Recommendation-side follow boost (non-anonymous authors only) | **Yes** | `follows`, same migration |
| Pinned posts on a profile (up to three) | **Yes** | `202610270002_profile_pins_up_to_three.sql` |
| **Reactions beyond a like** | **No** → now yes, with a hold-to-react tray and **no** public tally (see §2) | — |
| Threads (a chained multi-post whisper) | No | not in this pass, see §5 |
| Video / live | No | out of scope for an anonymous text feed |
| Stories, groups, events, marketplace | No | not in this pass, see §5 |

So the gap was not breadth. It was the smallest and most human of the engagement
verbs: on a feed made of confessions, vents and jokes, **the only answer available
was one private red heart**, and "this made me cry" and "this made me laugh"
arrived at the author as the same number.

*(Revised the same day, at product direction: the tray stayed, the public tally
strip did not. §2 records the final shape and §5 records what was removed.)*

---

## 2. What shipped: five reactions in a tray, one number on the row

A reaction is **the like row with one more column**, not a second system:

* `public_feed_likes.reaction` — `like | funny | wow | sad | fire`, `not null
  default 'like'`. One row per person per post, exactly as before.
* An old client that knows nothing about reactions keeps writing valid rows (the
  default makes them likes), and an old reader that selects `post_id, user_id`
  keeps working. Nothing to coordinate at deploy time.

### What is on screen — and what deliberately is not

**On screen:** hold the heart for 380 ms (right-click on desktop) and the tray
opens — the same five kinds in the same fixed order every time, the way
Facebook's picker reads. Pressing a new one replaces your reaction, pressing your
own takes it back, and the row wears **your** emoji in place of the heart glyph.
The count beside it is the count the row always had: how many people reacted.

**Not on screen:** a public tally. The first cut drew a "❤️ 12 😂 4 😢 2" strip
under every whisper; it was removed on 2026-12-29 because it competed with the
whisper itself (and because it made Whisper look like a different product). With
the strip gone, the aggregate reader went too: **`public_feed_reaction_summary`
is not created by the migration**, the client has no function for it, and the
kinds are stored but never published. That is the cheapest possible privacy
posture — there is no endpoint to leak a distribution, and no second request per
page.

### Why five, and why not "angry"

Heart, laugh, surprise, sad, fire — each is a *distinct reason a whisper lands*,
and none is a synonym for the heart. Facebook's angry face is its most abused
reaction; on a feed where the author has no name to defend, it would be a
one-tap way to hurt a stranger. It is deliberately absent.

### Anonymity, stated plainly

* A reaction is keyed `(post_id, user_id)` — the exact privacy surface a like
  already had. No history, no per-user time series, nothing that lists who
  reacted, and nothing that lists how many chose each kind.
* Nothing in the migration writes to `feed_interaction_events`, so a reaction
  confers **no affinity**. The recommendation engine's rule stands unchanged:
  follows and affinity never apply to `is_anonymous` posts.
* A reaction authorises nothing: it is not a follow, a friend request, a hint or
  a coin, and it cannot be converted into an identity later.

### Degrading without lying

Three states per client, on web and native alike:

| state | what happens |
| --- | --- |
| unknown | the viewer's own reaction is read on the first page; no tray until answered |
| available | tray + own-kind glyph |
| missing (migration not applied) | the plain heart the feed always had; the press is still stored as a like rather than lost |

A **transient** failure (timeout, dead network) leaves the state unknown, so the
next page tries again — only a *schema* error turns the feature off for the
session. A refused write restores the kind and the total in one frame rather than
leaving a reaction on screen the database does not have, and a failing read can
never break the timeline.

## 2b. The reply card (added the same day)

Tapping the reply icon used to **leave the feed**: on the timeline it routed to
`/post/<id>`, which is X's model and expensive for a reader who wants to answer
one whisper. Facebook's comment sheet is cheaper and, on a phone, kinder — the
whisper you are answering, its replies, and a box to type in, floating over the
timeline you were reading.

**What it is.** `components/feed/FeedReplySheet.tsx` on web (built on the house
`Modal`: portal, focus trap, scroll lock, Escape, spring) and
`whisper-native/components/feed/FeedReplySheet.tsx` on native (built on the app's
own `Sheet`: handle, keyboard lift, spring). Both show the quoted whisper, its
replies as compact rows, and a composer carrying the identity toggle.

**What it deliberately is not.** No nested `FeedPostCard`s: a card owns a
controller, an action bar, impressions and an analytics surface, and forty of
them inside a dialog is how a comment view becomes heavier than the page it
covers. Tapping a row opens its conversation, and "Open full conversation" keeps
the old destination one tap away.

**One composer, one send path.** The sheet does not get its own draft or its own
send: it uses `replyDraft` / `replyTextMap`, `replyIsAnonymous` and `sendReply` /
`requestSend` — the same state the inline box uses, so a reply written in the
sheet and a reply written inline cannot drift, and the account gate in one place
covers both. On web the sheet is rendered at the page root, not inside a row: a
dialog nested in a virtualised list would unmount the moment its row scrolled
out.

**Where the card is not shown.** On a permalink (`conversationMode`) the
conversation is already on the page, so the reply control keeps the inline
behaviour rather than opening a second copy of the page. `onOpenReplies` is
optional on the controller for exactly that reason.

## 3. Files

**Added (reply card)** — `components/feed/FeedReplySheet.tsx`,
`whisper-native/components/feed/FeedReplySheet.tsx`, `tests/feed-reply-sheet.test.mjs`,
`whisper-native/tests/feed-reply-sheet.test.mjs`, plus the stubs the web test drives.

**Added (reactions)** — `shared/feedReactions.ts` (vocabulary and second-press semantics for
both platforms), `supabase/migrations/202612290001_feed_reactions.sql`,
`lib/feedReactions.ts` (web I/O), `components/feed/FeedReactionPicker.tsx`,
`whisper-native/lib/feedReactions.ts`,
`whisper-native/components/feed/FeedReactionTray.tsx`,
`tests/feed-reactions.test.mjs`, `whisper-native/tests/feed-reactions.test.mjs`,
plus the two scripted-gateway stubs the tests drive.

**Changed** — `components/feed/FeedActionBar.tsx` (hold, tray, own-kind glyph),
`components/feed/FeedPostCard.tsx`, `components/feed/types.ts` (controller
fields), `app/public-feed/FeedClient.tsx` (state, optimistic write, per-page
seeding, heart/reaction kept in one row), `app/globals.css` (tray),
`whisper-native/components/feed/FeedCard.tsx`,
`whisper-native/lib/useFeedEngagement.ts`, `whisper-native/screens/feed/PublicFeedScreen.tsx`.

**Removed with the strip** — `components/feed/FeedReactionSummary.tsx`, the
native summary block and its styles, `summariseReactions` / `reactionTotal` /
`reactionVariety` / `shouldShowReactionSummary` / `pickerOrder` from the shared
module, and `fetchReactionSummaries` from both clients.

---

## 4. Verification

| Check | Command | Result |
| --- | --- | --- |
| Vocabulary, fixed tray order, second-press semantics | `node tests/feed-reactions.test.mjs` | **pass** |
| The strip is **gone**, not hidden: no component, no card block, no CSS, no aggregate reader on either client | same file, §2–§3 | **pass** |
| The migration's check constraint matches the shared vocabulary, and it creates **no** aggregate reader | same file, §3 | **pass** |
| Real `FeedActionBar` renders the own-kind glyph, shows **no one else's** kind, `aria-haspopup` present, and no dead control without the migration | same file, §5 | **pass** |
| Write path: kind written on the like row; delete on second press; downgrade to a heart when the column is missing; a timeout does **not** disable the feature | same file, §4 | **pass** |
| Native I/O behaves identically, imports the shared vocabulary rather than copying it, and draws no strip | `node whisper-native/tests/feed-reactions.test.mjs` | **pass (5)** |
| Web suite | `npm test` | pass except `tests/animated-emoji-benchmark.test.mjs` (pre-existing machine-noise budget; fails identically at pristine `HEAD`) |
| Native suite | `whisper-native/npm test` | **1868 pass / 0 fail** |
| Reply card: quoted whisper, replies with the right name rule, composer with the identity toggle, empty/loading/paged/closed states | `node tests/feed-reply-sheet.test.mjs` | **pass** |
| Reply card: the icon opens the card first and the permalink second; one composer state; one send path — asserted on both platforms | same file, §3–§4 and `whisper-native/tests/feed-reply-sheet.test.mjs` | **pass** |
| Types | `tsc --noEmit` on both apps | clean |
| Design-system guards the tray had to satisfy | `native-flat-controls`, `theme-live-updates`, `native-migration-invariants` | **pass** (Reanimated, `useStyles`, no control shadow) |

---

## 5. What is deliberately **not** in this pass

**Removed at product direction (2026-12-29):** the public reaction tally strip,
its component, its CSS, its client function and the `public_feed_reaction_summary`
RPC. The tray remains. Recorded here rather than silently dropped because the
next person to propose a Facebook-style tally should know it was tried, shipped
to the branch, and taken back out.

Naming these is part of the answer, because "add everything X has" produces a
different product, not a better one:

* **Threads (chained multi-post whispers).** Real, and the next largest gap. It is
  a schema change (`thread_id`, `thread_position`), a composer that composes,
  a renderer that connects cards, and a native gesture to add a post to the chain
  — a whole pass of its own, not a component.
* **An explicit "Following" tab.** The data exists (`follows`, and the
  recommendation engine already boosts followed non-anonymous authors), but the
  product's own rule is that follows never apply to anonymous whispers — so a
  Following tab today would be a mostly empty screen. It becomes worth building
  when enough posts are attributed rather than anonymous.
* **Video, live, stories, groups.** Each one either breaks the text-first density
  the feed is built around or needs infrastructure this deployment does not have.
* **A public reaction tally.** See above: it was built and removed. A tally makes
  the feed read like Facebook and made the whisper compete with its own footnote.
* **Multi-reaction stickers/animations.** Animated-emoji playback exists for
  chat; wiring it into the feed is a performance question (one animation per
  visible row) and would be measured before it ships, not after.
