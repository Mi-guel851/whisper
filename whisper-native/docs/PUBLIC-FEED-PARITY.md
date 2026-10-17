# The public feed — X parity inventory

What X (Twitter) has, what Whisper has, and what is still open. Written against
the native app's public feed (`screens/feed/PublicFeedScreen.tsx`, reached from
the Home tab and from `/public-feed`); the web feed is a separate surface that
already carries its own component set and is listed here only where it is ahead.

**Legend** — `[x]` present · `[~]` present but narrower than X · `[ ]` missing.

## 1. Reading the timeline

| X | Whisper | Where |
| --- | --- | --- |
| For you / Following columns | `[x]` **For you** (ranker) + **Friends** (the people you follow, this app's "following") | `PublicFeedScreen` tab strip |
| Topics / interests | `[x]` topic chips (Love, Money, Health, …) | `FEED_TOPICS` in `lib/feed.ts` |
| Trending | `[x]` `trending` sort | `FEED_SORTS` |
| Newest / most discussed | `[x]` `new`, `discussed` sorts | same |
| 24-hour expiry (Stories-like) | `[x]` by design — the feed only holds the last 24 h | `202608080001` |
| Pull to refresh, infinite scroll, windowed list | `[x]` | `PublicFeedScreen` |
| Post detail / thread with ancestors and replies | `[x]` `/whisper-detail` | `app/whisper-detail.tsx` |
| Quoted post card | `[x]` | `FeedQuoteCard` |
| Photo viewer / gallery | `[x]` | `FeedPhotoViewer` |
| Polls | `[x]` | `components/feed/Poll.tsx` |
| Search — posts, in place | `[x]` in-place field + `/feed-search` | `SearchField`, `app/feed-search.tsx` |
| Search — posts, people, topics in tabs | `[x]` `/feed-search`: **Top / People / Topics** | `app/feed-search.tsx` |
| Topic / hashtag page | `[x]` `/topic/[topic]` — Top and Latest, paginated, 24-hour window | `app/topic/[topic].tsx` |

## 2. Acting on a post

| X | Whisper | Where |
| --- | --- | --- |
| Reply / reply composer | `[x]` | `ReplyComposer`, `whisper-detail` |
| Like | `[x]` optimistic, with a refused-like rollback | `useFeedEngagement` |
| Repost / undo repost | `[x]` with its own sheet | `FeedPostMenuSheet`, `202609170003` |
| Quote post | `[x]` | `FeedCard` → quote composer |
| Bookmark | `[x]` + `/saved-posts` page | `202608240002` |
| Share / copy link | `[x]` | `Share`, `whisperLink` |
| View count → analytics | `[x]` the count doubles as the analytics button | `FeedAnalyticsSheet` |
| Report | `[x]` | `FeedReportSheet` |
| Edit own post inside the window | `[x]` with a live countdown in the copy | `formatEditWindow` |
| Delete / mute / block | `[x]` | `FeedPostMenuSheet` |
| Pin one post to the top of a profile | `[x]` Pin / Unpin in all three menus, "Pinned" on the card | `202610170001_profile_pin.sql`, `lib/pinCore.ts` |
| Tip the author in coins | `[x]` Whisper-only | `CoinTipSheet` |
| Double-tap to like | `[x]` on the photo, with the heart burst | `PhotoWhisper` + `lib/doubleTapCore.ts` |
| Undo send (outbox) | `[x]` Whisper-only | `lib/outbox.ts` |

## 3. Pages and routes X has

| X page | Whisper route | State |
| --- | --- | --- |
| Home timeline | `/(tabs)/feed` + `/public-feed` | `[x]` |
| Post page (thread) | `/whisper-detail` | `[x]` |
| Compose | `/create-whisper` | `[x]` |
| Profile | `/u/[username]` | `[x]` |
| Followers / Following lists | `/u/[username]/followers`, `/following` | `[x]` |
| Bookmarks | `/saved-posts` | `[x]` |
| Notifications | `/(tabs)/notifications` | `[x]` |
| Messages | `/(tabs)/dms` | `[x]` |
| Explore / Trends | `/(tabs)/discover` | `[x]` "Hot right now" rail, ranked from the live window, each row its own page |
| Search | `/feed-search` — Top, People, Topics | `[x]` |
| Topic (hashtag) page | `/topic/[topic]` | `[x]` |
| Post analytics | `/analytics` | `[x]` |
| Settings / privacy | `/settings`, `/privacy` | `[x]` |
| Lists | — | `[ ]` out of scope (decided) |
| Communities | — | `[ ]` out of scope (decided) |
| Spaces (audio rooms) | — | `[ ]` out of scope (decided) |
| Video posts | — | `[ ]` not doing (user's instruction, 2026-10-17) — photo/voice only |
| Grok / AI | `/whisper-ai` panel (`components/WhispersAi.tsx`) | `[x]` |
| Ads / monetization | — | `[ ]` not a product goal |

## 4. Slices

1. **Slice 1 — done** — the **Friends** column (X's "Following"), fetched from
   the same `friends` source the inbox uses, filtered after the ranker so
   pagination is untouched; empty-state copy that explains *why* it is empty;
   the dead duplicated branch in the like row removed.
2. **Slice 2 — done** — **double-tap to like** on a post's photo, with the heart
   burst, and a page for every topic (`/topic/[topic]`, Top/Latest, paginated)
   that the post's topic label now links to. The window and the "never un-like"
   rule live in `lib/doubleTapCore.ts` and are unit-tested.
   *Deliberate limit:* the double tap is on the **photo**, not the body text.
   The body's single tap opens the post, and delaying that by the double-tap
   window would put ~300 ms in front of every open — the exact lag this app has
   been worked on to remove. X pays that cost; we do not, and the like button is
   a tap away. On a view-once photo the window also buys something: a quick
   double tap likes *without spending the viewer's single look*.
3. **Slice 3 — done** — the in-timeline **"Who to follow"** module (a few posts
   down, X's slot), which subtracts friends, pending requests in either
   direction, blocks, people already asked and people waved away — the last two
   from the client's own memory, since the server cannot know them — and an
   **Explore trends rail** ("Hot right now") ranked by counting the live trending
   window, each row linking to its topic page. The ranks are counted, not
   asserted: this schema has no `trending_topics` RPC, so the rail says which
   sample it counted rather than printing a total it cannot back.
   Dismissal persists per viewer, and the module renders nothing at all when
   there is nobody to suggest.
4. **Slice 4 — done** — **one search with three tabs** (`/feed-search`): *Top*
   is the whisper-text search that already existed, *People* matches the name a
   person is actually known by here (their stable anon name, over the same
   bounded Discover window, read once per viewer and filtered locally — no
   request per keystroke), with a pasted shared-link handle resolving to a single
   account, and *Topics* matches the eight topics by label or slug and opens each
   topic's page. **No result row may print a username**: a handle is a
   shared-link secret (`/u/<username>` and `publicLinkIdentity`), so it only ever
   resolves to an id, and the row shows the anon name like the rest of the app.
5. **Slice 5 — done** — the **pinned whisper**: one post opens a profile, chosen
   by the account, with "Pinned" on its card and *Pin to profile / Unpin from
   profile* in all three menus (profile long-press, the feed's ⋯ sheet, the
   thread's post options).
   - **One per account is a primary key** (`profile_pins.user_id`), so a second
     pin replaces the first through the client's upsert — two cannot coexist,
     even if two devices race.
   - **Ownership is checked against the post, not just the pin.** `auth.uid() =
     user_id` alone would let a signed-in client draft *anyone's* whisper into its
     own profile as its opening statement; the `exists (… p.author_id =
     auth.uid())` clause is what stops that, and it is the reason the SQL check
     exists — `tests/sql/profile-pin.check.mjs` runs the migration against a real
     Postgres and *proves* both that the clause holds and that removing it opens
     the hole.
   - **A pin cannot outlive its whisper.** The row cascades on delete; the expiry
     is copied from the post by a trigger (never chosen by the caller); and
     Whisper's 24-hour window means a pinned whisper is gone when the whisper is.
     X's pins are permanent — this feed's are not, and the menu row says so
     ("First on your profile, for as long as the whisper lasts") rather than
     implying otherwise.
   - The pin is fetched by id when it is older than the loaded forty, so "pinned"
     does not quietly mean "pinned if recent". A pinned reply keeps its "Reply
     to @" line under the marker, as X does.
6. **Next** — nothing from X's public-feed surface is outstanding. Video posts
   were declined by the user on 2026-10-17. A "Photos" search tab would need a
   server-side media index that does not exist yet.

## 5. Not verified here

No Android device or emulator exists in this environment. Everything above is
source-level — `tsc`, the native unit suites, static pins — with one exception:
the pin migration is **executed** against a real Postgres (PGlite) by
`tests/sql/profile-pin.check.mjs`, including a falsification that removes the
ownership clause and watches the hole open. That file is part of `npm run
test:sql` and skips cleanly on a runner without PGlite (`npm i --no-save
--no-package-lock @electric-sql/pglite`). Frame timings, gesture feel, and "does
a tap feel instant" have **not** been measured on hardware, and no claim about
them is made from this document.
