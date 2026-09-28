# The Public Feed's photo mode

A photo on the feed is an **ordinary photo** by default — public, permanent,
drawn as a picture — and a **view-once whisper** when the author says so. This
document covers that feature for both clients: what was added, how it turns
itself on, and what the server guarantees. The two clients ask the server the
same question in the same way, so a deployment cannot end up with the choice on
one and missing on the other.

Companion documents:

* `supabase/migrations/202609280001_feed_photo_mode_and_edit.sql` — the schema,
  the readers and `edit_own_feed_post()`.
* `whisper-native/docs/FEED-PHOTO-MODE-AND-EDIT.md` — the same feature as the
  native app ships it.

## Turn it on

Apply the migration. That is the whole switch:

```
supabase/migrations/202609280001_feed_photo_mode_and_edit.sql
```

The web composer asks the server whether it can store a photo's mode
(`feedPhotoModeSupported()` in `lib/feedPhotoMode.ts` probes `public_feed_page`
for the `photo_view_once` column) and offers **Normal / View once** once the
answer is yes. A deployment that has not run the migration is answered "no" — by
the probe, not by a flag somebody has to remember to set — and there the composer
shows no choice, sends no `isViewOnce`, and every photo keeps behaving exactly as
it does today.

The **native app** is the same story, with the same probe: `photoModeSupported()`
in `whisper-native/lib/feedCapabilities.ts` asks `public_feed_page` for
`photo_view_once`, the composer offers the chips once the answer is yes, and
neither client needs a rebuild when the migration lands.

Two environment variables override the question for a deployment that wants to
decide for itself — `NEXT_PUBLIC_FEED_PHOTO_MODE` on the web,
`EXPO_PUBLIC_FEED_PHOTO_MODE` (same two values) in the native build:

```
NEXT_PUBLIC_FEED_PHOTO_MODE=1   # offer the choice without probing
NEXT_PUBLIC_FEED_PHOTO_MODE=0   # never offer it
```

**If an earlier revision of the migration was applied:** re-run the file. Its
readers negated `is_view_once`, which made every ordinary photo read as a whisper
and every whisper read as an ordinary photo. Every statement in it is idempotent
(`add column if not exists`, `drop function if exists` before each create,
`create or replace`), so re-running it repairs the three readers in place.
`tests/feed-photo-mode.test.mjs` pins the direction, and the same file's
`edit_own_feed_post` was repaired too: its `returns table (id, body, edited_at)`
OUT parameters shadow the table's columns, so an unqualified `where id = post_id`
raised `column reference "id" is ambiguous` and every edit failed at runtime.
Both were found by running the migration — see below.

### Running the SQL instead of reading it

Every other test in this repository reads source text, and these two defects were
invisible to that. `tests/sql/feed-photo-mode.check.mjs` executes the migration
against a real Postgres (PGlite — Postgres in WebAssembly) on the stub schema
beside it, asserts what all three readers return for an ordinary photo, a whisper
and a reply, and drives `edit_own_feed_post` through its window and its
authorship check. It ends by putting the old negation back and requiring the
wrong answers, because a check that cannot fail is not a check.

```
npm i --no-save @electric-sql/pglite   # deliberately not an app dependency, and
                                       # --no-save without --no-package-lock, so the
                                       # lockfile still pins everything else
npm run test:sql
```

Without PGlite installed the script prints `SKIP` and exits 0, so it is safe to
run on a machine that has none.

## What changed

| Where | What |
| --- | --- |
| `components/feed/FeedComposer.tsx` | The attached-photo block gains **Normal** (pre-selected, the default) / **View once**, and says what the reader gets. `ComposerDraft.isViewOnce` carries the choice — sent only when the deployment answered that it can store it. |
| `components/feed/FeedOrdinaryPhoto.tsx` | An ordinary photo, rendered as a photograph — full width, own shape, no chrome — and opened without spending anything. |
| `components/feed/FeedPostCard.tsx` | Picks the renderer from the row: `photo_view_once === false` is an ordinary photo, anything else keeps the whisper chip. |
| `components/feed/FeedPhotoViewer.tsx` | Takes `viewOnce`; the "this was your one look" line is said only for a whisper. An ordinary photo is not spent by being looked at. |
| `app/public-feed/page.tsx` | Sends `isViewOnce`, puts the mode on the optimistic row so the author sees the post they will get, opens an ordinary photo straight from its public address, and tells the viewer which kind it is holding. |
| `app/saved-posts/page.tsx`, `app/creator/page.tsx` | The two other `FeedController` consumers: saved posts open ordinary photos the same way. |
| `app/api/coins/feed-post/route.ts` | Accepts `isViewOnce`, writes `is_view_once`, **refuses** a normal photo (503, no charge) on a database without the column instead of storing it as view-once, and answers with `photo_view_once` — the name every reader and client uses — so the author's own post never flips into a locked chip after the optimistic row is reconciled. |
| `app/api/feed/photo/route.ts` | Gains `GET ?post=<id>`: an ordinary photo, publicly, cacheable, no receipt written — what an `<img>`, a crawler or a link preview can actually fetch. The `POST` claim path serves an ordinary photo record-free and refuses to spend a look on it. |
| `lib/feedPhotoMode.ts` (web) / `whisper-native/lib/feedCapabilities.ts` (native) | The capability question, asked of the server instead of configured at build time: `public_feed_page` is probed for `photo_view_once`, the answer is memoised, and any failure means "no choice". `NEXT_PUBLIC_FEED_PHOTO_MODE` / `EXPO_PUBLIC_FEED_PHOTO_MODE` override it. |
| `whisper-native/app/create-whisper.tsx` | The native composer: the same two chips, the same order, Normal pre-selected, offered only once the server has answered that it can store the choice — and it says it is checking until then. |

## Why an ordinary photo has its own address

`image_path` is never handed to a browser — the Cloudinary public id embeds the
author's id, and correlating two anonymous posts to one author is the leak this
feed is built to avoid. So an ordinary photo is addressed by **post id**:

```
GET /api/feed/photo?post=<uuid>
```

The route re-reads `is_view_once` from the row on every request, so a view-once
photo has no public address at all (404), and the response carries a long
`Cache-Control` — an ordinary photo is meant to be seen many times, which is the
exact opposite of the view-once route's `no-store`.

Requests that identify a signed-in viewer are still filtered through
`blocked_users` in both directions, exactly like the feed query; anonymous
fetches (preview bots, `<img>`, crawlers) get the bytes, since a public post's
picture is public.

## What the mode means on the wire

`photo_view_once` is `is_view_once` projected straight through, and it means one
thing everywhere:

| Value | The photo |
| --- | --- |
| `false` | ordinary — public, permanent, shown as a picture, openable from `/api/feed/photo?post=<id>` |
| `true` | a view-once whisper — a blurred chip, one look per viewer, spent through the receipt route |
| `undefined` / absent | a database without the migration: every photo is still a whisper. Nothing may read "absent" as "ordinary" — that would publish a secret by omission. |

## Not yet done

**Link previews (Open Graph).** Sharing a post to WhatsApp shows a picture of the
post on the native app, through the in-app share card. On the web the picture can
now be fetched at a stable public address, but `/public-feed` is a client
component with no `generateMetadata`, so crawlers still see no `og:image`. The
next step is a server-side metadata route (or a server wrapper for the page) that
reads `photo_view_once` and emits `og:image = /api/feed/photo?post=<id>` for an
ordinary photo — and omits it for a view-once one, which must never be previewed.
