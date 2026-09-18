# Friends hub — redesign summary

**Scope:** `app/friends/page.tsx` (rebuild), `components/friends/*` (new),
`components/SegmentedTabs.tsx` (extended), `app/globals.css` (new
`FRIENDS HUB` section), `supabase/migrations/202609180001_friend_removal.sql`
(new), `tests/friends-hub.test.mjs` (new guard), `design/` (review tooling).

## What the screen is now

One identity header, one sticky control deck, four sections that each answer a
different question:

| Section | Question it answers | Contents |
| --- | --- | --- |
| Discover | *Who is new?* | Online-now rail → pending-request summary → Find a Match → people you may know |
| Active | *Who is here right now?* | live roster, Message / Add / Pending per row |
| Requests | *Who is waiting on me?* | incoming (Accept · Decline · menu) and sent (Message · Cancel) |
| Friends | *Who do I already have?* | sortable roster, manage mode, per-person menu |

The hero's three counters are **navigation**: each chip opens the section it
counts. Search is a single field that narrows whichever list is open, and it is
the only filter row on the screen.

## The design decisions worth keeping

1. **One glass moment per idea.** Feature surfaces (request summary, Find a
   Match, the action sheet) are individual caskets; long rosters are ONE
   continuous panel with hairline separators. This is both the calmer look and
   the cheaper one — one backdrop readback per list instead of one per row.
2. **Presence rides on the face.** A conic-gradient ring plus a punched
   presence dot, never the word "online" on its own. Offline faces keep the same
   geometry in a neutral hairline so row heights never move.
3. **Colour is spent, not spread.** The aurora, the request card, the tab pill
   and the primary row action are the only saturated elements. Everything else
   is neutral chrome so those four carry the eye.
4. **Rows are siblings to their controls.** The tap target (`friend-row-main`)
   closes before `friend-row-actions` begins; nesting them is how a missed icon
   press turns into "open chat with someone you meant to unfriend".
5. **Nothing destructive happens in a menu.** Remove and Block both open a
   confirmation; the sheet reports what each will do in one line.

## Server contracts

* **Sending** stays on `/api/friends/request` → `send_friend_request`
  (five requests per ten minutes, then a two-minute block; the UI mirrors the
  server's `retry_after_seconds` as a live countdown and never stores it).
* **Accepting** stays on `accept_friend_request` with the pre-migration
  fallback, unchanged.
* **Removing is new.** `friends` has a SELECT policy and nothing else, so a
  client-side delete matches zero rows *and reports no error*. Migration
  `202609180001` adds `remove_friend(friend_id uuid)`: SECURITY DEFINER,
  self-only (`auth.uid()`, never the argument), deletes both directions in one
  statement, clears only a live `pending` request between the pair, and leaves
  conversations and history untouched. The page calls it first; if the function
  is missing it attempts the legacy delete and then **verifies** the row is
  actually gone, and says so plainly if it is not.
* **Blocking** goes through `lib/blocks.ts` → `block_user` (202609120002),
  which already drops the friendship, the pending request and any ringing call.

`202609180001_friend_removal.sql` ships with the app and must be applied like
every other migration here — by hand, against the database.

## Review tooling

* `python3 design/serve.py` → `http://localhost:4173` renders
  `design/friends-hub-preview.html`: the real stylesheet, the real class names,
  mock data, with tab switching and a light/dark toggle. It is a review
  surface, not a route, and it is not part of the bundle.
* `node tests/friends-hub.test.mjs` renders the new components and asserts the
  properties above, including that every class they reference exists in
  `globals.css`.

## Superseded

* `components/PersonRow.tsx` was removed. `components/friends/FriendRow.tsx`
  replaces it and adds what this screen needed: the presence ring, the meta
  chip strip, and controls that sit *outside* the tap target instead of nested
  inside it. Nothing imported it after the rebuild — `app/friends/page.tsx` was
  its only consumer.

## Still open

* `whisper-native/app/friends.tsx` still renders the older four-tab screen; the
  native port pairs with `lib/friends.ts` and would need its own pass to match
  this hierarchy.
