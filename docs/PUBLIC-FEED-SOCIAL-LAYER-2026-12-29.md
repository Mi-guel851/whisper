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
| **Reactions beyond a like** | **No** | — |
| Threads (a chained multi-post whisper) | No | not in this pass, see §5 |
| Video / live | No | out of scope for an anonymous text feed |
| Stories, groups, events, marketplace | No | not in this pass, see §5 |

So the gap was not breadth. It was the smallest and most human of the engagement
verbs: on a feed made of confessions, vents and jokes, **the only answer available
was one private red heart**, and "this made me cry" and "this made me laugh"
arrived at the author as the same number.

---

## 2. What was built: five reactions, on both clients

A reaction is **the like row with one more column**, not a second system:

* `public_feed_likes.reaction` — `like | funny | wow | sad | fire`, `not null
  default 'like'`. One row per person per post, exactly as before.
* An old client that knows nothing about reactions keeps writing valid rows (the
  default makes them likes), and an old reader that selects `post_id, user_id`
  keeps working. Nothing to coordinate at deploy time.
* `public_feed_reaction_summary(uuid[])` returns `(post_id, reaction, count)` —
  **aggregate only**. The function reads no column that identifies a person and
  returns none; the test asserts that, so a future change cannot quietly add one.

### Why five, and why not "angry"

Heart, laugh, surprise, sad, fire — each is a *distinct reason a whisper lands*,
and none is a synonym for the heart. Facebook's angry face is its most abused
reaction; on a feed where the author has no name to defend, it would be a
one-tap way to hurt a stranger. It is deliberately absent.

### The gesture

The tap keeps its old meaning (the like; the double-tap still bursts hearts). The
new vocabulary is a **380 ms hold** — the same duration on web and native — and
on desktop a right-click, which is where "more options" already lives. The tray
is a real menu on web (`role="menu"`, arrows, Escape) and a real radio group on
native, so a screen-reader user picks a reaction by name.

Pressing the reaction you already gave takes it back; pressing a different one
replaces it. Both clients compute that with the same shared function, so the two
platforms cannot disagree about what a second press means.

### The social proof strip

Facebook's "❤️ 12 😂 4 😢 2" appears under the whisper — but only when it says
something the heart counter cannot: a second kind in play, or a single kind that
is not the heart. Twelve hearts alone still read as just the heart count.

### Anonymity, stated plainly

* A reaction is keyed `(post_id, user_id)` — the exact privacy surface a like
  already had. No history, no per-user time series, no "who reacted" list.
* Nothing in the migration writes to `feed_interaction_events`, so a reaction
  confers **no affinity**. The recommendation engine's rule stands unchanged:
  follows and affinity never apply to `is_anonymous` posts.
* A reaction authorises nothing: it is not a follow, a friend request, a hint or
  a coin, and it cannot be converted into an identity later.

### Degrading without lying

Three states per client, on web and native alike:

| state | what happens |
| --- | --- |
| unknown | asked on the first page; nothing extra drawn until answered |
| available | tray + strip + your own emoji on the row |
| missing (migration not applied) | the plain heart the feed always had; the press is still stored as a like rather than lost |

A **transient** failure (timeout, dead network) leaves the state unknown, so the
next page tries again — only a *schema* error turns the feature off for the
session. A refused write restores the kind, the bucket and the total in one frame
rather than leaving a reaction on screen the database does not have.

---

## 3. Files

**Added** — `shared/feedReactions.ts` (vocabulary, tally maths, tray order, both
platforms), `supabase/migrations/202612290001_feed_reactions.sql`,
`lib/feedReactions.ts` (web I/O), `components/feed/FeedReactionPicker.tsx`,
`components/feed/FeedReactionSummary.tsx`, `whisper-native/lib/feedReactions.ts`,
`whisper-native/components/feed/FeedReactionTray.tsx`,
`tests/feed-reactions.test.mjs`, `whisper-native/tests/feed-reactions.test.mjs`,
plus the two scripted-gateway stubs the tests drive.

**Changed** — `components/feed/FeedActionBar.tsx` (hold, tray, own-kind glyph),
`components/feed/FeedPostCard.tsx` (strip), `components/feed/types.ts`
(controller fields), `app/public-feed/FeedClient.tsx` (state, optimistic write,
per-page seeding, heart/reaction kept in one row), `app/globals.css` (tray and
strip), `whisper-native/components/feed/FeedCard.tsx`,
`whisper-native/lib/useFeedEngagement.ts`, `whisper-native/screens/feed/PublicFeedScreen.tsx`.

---

## 4. Verification

| Check | Command | Result |
| --- | --- | --- |
| Vocabulary, tally order, strip rule, second-press semantics | `node tests/feed-reactions.test.mjs` | **pass** |
| The migration's check constraint matches the shared vocabulary | same file, §3 | **pass** |
| The tally function returns no user id and writes nothing | same file, §3 | **pass** |
| Real `FeedActionBar` renders the own-kind glyph, `aria-haspopup`, and no dead control without the migration | same file, §5 | **pass** |
| Write path: kind written on the like row; delete on second press; downgrade to a heart when the column is missing; a timeout does **not** disable the feature | same file, §4 | **pass** |
| Native I/O behaves identically, and imports the shared vocabulary rather than copying it | `node whisper-native/tests/feed-reactions.test.mjs` | **pass (5)** |
| Web suite | `npm test` | pass except `tests/animated-emoji-benchmark.test.mjs` (pre-existing machine-noise budget; fails identically at pristine `HEAD`) |
| Native suite | `whisper-native/npm test` | **1868 pass / 0 fail** |
| Types | `tsc --noEmit` on both apps | clean |
| Design-system guards the tray had to satisfy | `native-flat-controls`, `theme-live-updates`, `native-migration-invariants` | **pass** (Reanimated, `useStyles`, no control shadow) |

---

## 5. What is deliberately **not** in this pass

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
* **Multi-reaction stickers/animations.** Animated-emoji playback exists for
  chat; wiring it into the feed is a performance question (one animation per
  visible row) and would be measured before it ships, not after.
