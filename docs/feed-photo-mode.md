# The Public Feed's photo mode

A feed photo is a **one-look whisper** unless its author chooses otherwise. This
document is the web half of that feature: what was added, how to turn it on, and
what the server guarantees.

Companion documents:

* `supabase/migrations/202609280001_feed_photo_mode_and_edit.sql` — the schema,
  the readers and `edit_own_feed_post()`.
* `whisper-native/docs/FEED-PHOTO-MODE-AND-EDIT.md` — the same feature as the
  native app ships it.

## Turn it on

Apply the migration, then set:

```
NEXT_PUBLIC_FEED_PHOTO_MODE=1        # web deployment
EXPO_PUBLIC_FEED_PHOTO_MODE=1        # native build (whisper-native/.env.example)
```

Until the flag is set, the composer shows no choice, no `isViewOnce` field is
sent, and every photo behaves exactly as it does today. That is deliberate: the
flag is the deployment's statement that it can *store* the choice, and a control
whose value would be discarded is worse than no control.

## What changed

| Where | What |
| --- | --- |
| `components/feed/FeedComposer.tsx` | The attached-photo block gains **Normal** (pre-selected) / **View once**, and says what the reader gets. `ComposerDraft.isViewOnce` carries the choice. |
| `components/feed/FeedOrdinaryPhoto.tsx` | An ordinary photo, rendered as a photograph — full width, own shape, no chrome — and opened without spending anything. |
| `components/feed/FeedPostCard.tsx` | Picks the renderer from the row: `photo_view_once === false` is an ordinary photo, anything else keeps the whisper chip. |
| `app/public-feed/page.tsx` | Sends `isViewOnce`, puts the mode on the optimistic row so the author sees the post they will get, and opens an ordinary photo straight from its public address. |
| `app/saved-posts/page.tsx`, `app/creator/page.tsx` | The two other `FeedController` consumers: saved posts open ordinary photos the same way; the Creator page has nowhere to open one yet and says so. |
| `app/api/coins/feed-post/route.ts` | Accepts `isViewOnce`, writes `is_view_once`, and **refuses** a normal photo (503, no charge) on a database without the column instead of storing it as view-once. A view-once choice degrades to the default, which is what the table already does. |
| `app/api/feed/photo/route.ts` | Gains `GET ?post=<id>`: an ordinary photo, publicly, cacheable, no receipt written — what an `<img>`, a crawler or a link preview can actually fetch. The `POST` claim path now serves an ordinary photo record-free and refuses to spend a look on it. |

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

## Not yet done

**Link previews (Open Graph).** Sharing a post to WhatsApp shows a picture of the
post on the native app, through the in-app share card. On the web the picture can
now be fetched at a stable public address, but `/public-feed` is a client
component with no `generateMetadata`, so crawlers still see no `og:image`. The
next step is a server-side metadata route (or a server wrapper for the page) that
reads `photo_view_once` and emits `og:image = /api/feed/photo?post=<id>` for an
ordinary photo — and omits it for a view-once one, which must never be previewed.
