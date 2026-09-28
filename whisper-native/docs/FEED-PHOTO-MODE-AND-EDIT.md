# Feed photo mode + editing a post — the server half

Two features the Public Feed now ships UI, state and copy for, and what each one
needs on the server to become live. Both are **server-gated**, and neither is
faked: a control whose value the server would discard is worse than no control.

| Feature | Client status | Server half |
| --- | --- | --- |
| Photo: view-once **or** normal, default normal | Done — composer chips write `isViewOnce`; rows carry `photo_view_once`; ordinary photos render as pictures from their derived public address; the share card uses the real image | `supabase/migrations/202609280001_feed_photo_mode_and_edit.sql` adds `is_view_once`, the readers return `photo_view_once` (apply **or re-run** it: the first revision negated the flag, which swapped the two kinds of photo on both clients), and `GET /api/feed/photo?post=<id>` serves an ordinary photo publicly |
| Edit your own post text, within 10 minutes | Done — the feed menu offers **Edit** while the window is open, labelled with the time left, and saves through `edit_own_feed_post` | The same migration adds `edited_at` and the `edit_own_feed_post(uuid, text)` function, which enforces the window, the author and the length |

## Turning each on

* **Photo mode** — apply the migration. Nothing else. Both clients ask the server
  whether `public_feed_page` returns `photo_view_once` (`photoModeSupported()` in
  `lib/feedCapabilities.ts`; the web's copy is in `lib/feedPhotoMode.ts`), and
  that same migration is what adds the column the choice is written to — so
  applying it turns the chips on by itself, with no rebuild and no flag.
  Until the answer is yes the native composer shows no chips, says it is
  checking, and sends no `isViewOnce` at all (the field is omitted from the
  request entirely, not sent-and-dropped); every photo then behaves exactly as it
  does today. `EXPO_PUBLIC_FEED_PHOTO_MODE=1|0` overrides the question for a
  build that would rather decide for itself — `=1` offers the choice without
  asking, `=0` never offers it. The web has the same pair under
  `NEXT_PUBLIC_FEED_PHOTO_MODE` (`docs/feed-photo-mode.md`).
* **Editing** — nothing to configure. The app asks the database for
  `edit_own_feed_post`; the function existing *is* the switch. A missing function
  is remembered for the session, so the Edit action is simply not offered rather
  than failing in front of the user.

## Why there is no `photo_url` on the wire

`image_path` is never handed to a client: the Cloudinary public id embeds the
author's id, and correlating two anonymous posts to one author is the leak that
matters in this feed. So an ordinary photo is addressed by its **post id** —
`/api/feed/photo?post=<id>` — and the readers return only the mode
(`photo_view_once`). `lib/feed.ts#publicFeedPhotoUrl` builds the address; nothing
waits for a path to be returned.

That route re-reads `is_view_once` from the row on every request, so a view-once
photo has no public address at all (404), and it caches hard, which is what lets
the same picture appear in a feed, a share card and a link preview.

## What the clients guarantee

* Ordinary is the **default** in both composers, and view-once stays the
  deliberate choice — the copy says which one the reader gets.
* A normal photo on a database that cannot store the mode is **refused**, not
  silently stored as a view-once one: `/api/coins/feed-post` answers 503 and the
  coins are never taken.
* A view-once photo is never put on a share card at full size — only its blurred
  preview, exactly as before.
* The Edit action is offered only to the author, only inside the window, and only
  when the function exists; the write is never a client `UPDATE`, which row-level
  security would refuse anyway.
* The photo mode is offered wherever a photo can be attached, including on a
  reply — the native composer can attach one where the web's reply box is
  text-only. Hiding the choice on an attachment whose mode the server will decide
  anyway does not spare the author a decision, it just makes one for them.
* Neither client reads a missing `photo_view_once` as "ordinary". A row that does
  not say is a row from a database without the migration, and every photo there is
  still a one-look whisper — publishing by omission is the one mistake that cannot
  be taken back.
