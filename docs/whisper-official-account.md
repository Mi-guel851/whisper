# Whisper official account — runbook

The official account is a **plain regular account** that holds the handle
`@whisper` and an `official` verification badge (rendered gold by clients
from the badge type alone). Nothing about its identity is hardcoded: the
database stores no fixed display name, picture or bio for it, and the claim
procedure below writes none of those fields. Whatever the profile shows is
ordinary editable profile data, set by the operator through normal profile
editing, and it can be changed at any time like any other account's.

What makes it official is data, and only data:

- one row in `public.official_accounts` (the claim registry, at most one
  row ever, no client access), and
- an active `verification_badges` row with `badge_type = 'official'` and
  infinite expiry.

That pair is also the whole privilege: it exempts the account from the
reserved-username rule for the single handle `whisper`, and it validates
the badge with no membership tier involved. The account posts as a regular
non-anonymous user (`author_role = 'user'`). The old Creator Console is
gone: its client surface was removed, and
`202612310008_notification_ringing.sql` removes its database half
(`create_whisper_creator_post`, `is_whisper_creator`,
`whisper_creator_emails`, the author-role guard and insert policy).
Legacy `author_role = 'whisper_creator'` posts are converted to anonymous
user posts (`is_anonymous = true`, `whisper_link = null`) so the content
survives without exposing the operator handle their `/u/<operator>` link
carried. The `author_role` column itself stays for back-compat with old
clients. The admin announcements system stays an internal operator tool,
separate from this account's voice.

Migrations, in order:

1. `supabase/migrations/202612310007_whisper_official_account.sql` — apply
   **after** `202612310006_username_availability.sql` (it builds on the
   reserved-username validator and the verification migrations). Until it
   is applied nothing changes: there is no official account, `whisper`
   stays reserved for everyone, and likes stay silent.
2. `supabase/migrations/202612310008_notification_ringing.sql` — apply
   after 007. Notification writers for every channel (below), the
   preference columns, and the Creator Console database removal. Deploy
   the updated `notify-on-notification` and `notify-new-feed-post` edge
   functions with it: the push-side preference gates, whisper lock-screen
   redaction and friend-post `notificationId` payload live there.

## Claiming the account

1. **Create the account normally.** Sign up with the operator email (email
   signup or Google, same as any user) and complete the profile normally —
   pick any temporary username; it will be replaced by the claim. Set the
   display name, picture and bio whenever convenient, before or after
   claiming, through normal profile editing.
2. **Find the user id.** In the Supabase dashboard (Authentication → Users)
   or with service-role SQL:

   ```sql
   select id, email from auth.users where email = '<operator email>';
   ```

3. **Claim, as service role** (SQL editor, or a service-role RPC call —
   the function refuses anon/authenticated callers):

   ```sql
   select public.claim_whisper_official('<user uuid>');
   -- {"success": true, "user_id": "...", "username": "whisper",
   --  "badge_type": "official", "replayed": false}
   ```

   Claim validates that the auth user and profile exist, then:
   - inserts the `official_accounts` row,
   - sets `profiles.username = 'whisper'` (the old handle is tombstoned,
     as with any rename; no other profile field is touched),
   - grants the `official` badge (active, infinite expiry) and records a
     badge event,
   - syncs `profiles.is_verified` through the normal badge sync.

   It refuses to steal: if a different account is already official, or
   another profile currently holds the username `whisper`, it raises a
   clear error and changes nothing. Resolve that account first (revoke
   the old claim, or deal with the squatter through moderation), then
   re-run. Re-running claim for the same account is idempotent and
   returns `"replayed": true`; it also repairs the username/badge if
   either was changed out from under the claim.

4. **Verify:**

   ```sql
   select public.official_account();
   -- {"user_id": "...", "username": "whisper"}   (null before claiming)

   select public.profile_badge_by_username('whisper');  -- 'official'
   select * from public.official_accounts;
   select badge_type, status, expires_at from public.verification_badges
    where user_id = '<user uuid>';
   ```

   Then open `/@whisper`, confirm the gold badge renders, finish setting
   the name/picture/bio via normal profile editing, and post
   non-anonymously as a regular user to confirm the feed shows the
   account with its badge.

Notes for operators:

- `username_availability` still reports `whisper` as taken for everyone,
  including the official account itself (reserved names always read as
  taken). That is expected; the claim does not go through the
  availability probe, and the account should not rename away from
  `whisper` in the profile editor.
- If the official account is ever banned, the badge stops validating
  (ban is part of badge validity) and the expiry sweep suspends it.
  After unbanning, re-run `claim_whisper_official` to reactivate.
- Renaming the official account away from `whisper` tombstones the
  handle. The claim row still exempts the account, so re-running claim
  restores `whisper`; nobody else can take it in the meantime.

## Revoking / rollback

```sql
select public.revoke_whisper_official('<user uuid>');
-- {"success": true, "user_id": "...", "username": "whisper", "revoked": true}
```

Revoke deletes the badge row and the claim row, records a badge event, and
re-syncs `is_verified` (falling back to any membership badge the account
holds). The username stays `whisper` — the account simply becomes a plain
profile holding that handle, with no badge and no exemption. If it later
renames away, the handle is tombstoned and cannot be re-claimed by anyone
until an operator claims a (possibly different) account, whose exemption
covers the tombstone. Revoking an account that is not official is a no-op
returning `"revoked": false`, so the rollback is safe to re-run.

To hand the account to a different operator account: revoke the old one,
rename it off `whisper` (or delete it), then claim the new one. Claim
will refuse while the old profile still holds the handle — that refusal
is the anti-steal guard working, not a bug.

## Like notifications (same migration)

Authors are now notified when someone likes their whisper; previously
likes were silent. Behaviour, for support questions:

- One `like` notification per (post, liker), copy is anonymous-style
  ("Someone liked your whisper" plus a post excerpt); the liker is never
  named in the copy. `metadata.type = 'feed'`, so push routing and the
  per-post push collapse behave exactly like reply notifications.
- No notification for liking your own post, across a block in either
  direction, or when either account is banned.
- `profiles.notify_likes = false` opts out (null/true = receive, like
  `notify_replies`). The in-app row is written regardless of
  `push_notifications`; that switch only governs push delivery.
- Unliking withdraws the notification if it is still unread. A read
  notification stays as history and dedupes any later relike.
- Unlike/relike cycling cannot spam: a pair notified within the last
  hour is not re-notified, even though the unread row was purged (an
  internal cooldown ledger remembers the pair; it has no client access).
- A notification failure can never fail the like itself — the trigger is
  exception-guarded, like every other notification writer.

## Notification ringing (202612310008)

Every channel now writes a notification row and rings; previously
reposts, quotes, mentions and coin credits were silent, and the
missed-call trigger bypassed preferences.

Preference semantics (all columns nullable, null = opted in):

- **Social channels** — like (`notify_likes`), repost
  (`notify_reposts`), quote (`notify_quotes`), mention
  (`notify_mentions`), reply (`notify_replies`), friend-post
  (`notify_feed_posts`): the category preference gates the notification
  **row**. `push_notifications` never gates these rows; it only governs
  push delivery.
- **Core channels** — DM (`notify_messages`), whisper
  (`notify_whispers`), verification (`notify_verification`), coins
  (`notify_coin_transfers`), calls (`notify_calls`): the row is always
  written (it is the inbox/badge record) and the preference gates
  **push only**, enforced in `notify-on-notification`. One inherited
  exception: missed-call rows keep `end_call_log`'s row gate (global +
  `notify_calls`); the trigger writer now matches it.

Per channel:

- **Repost / quote / mention** are new writers with anonymous copy
  ("Someone reposted/quoted/mentioned…"), `metadata.type = 'feed'` and a
  `/public-feed?post=<id>` route, so push channel, collapse, pills and
  badge behave like replies. Mentions resolve exact public usernames
  only, distinct, capped at 5 per post. Un-reposting purges the unread
  row; a one-hour cooldown ledger stops toggle spam. No self, blocked
  or banned notifications on any of them.
- **Identity rule:** feed-event metadata never carries the actor's id,
  and the push layer derives no actor avatar for feed routes — a
  generated avatar is a stable per-account face and would de-anonymise
  the actor in the notification shade. Legacy rows that still carry
  `author_id` have it stripped at push time.
- **Friend-post** rows are category-gated; the batched push goes only
  to recipients with `push_notifications` on, and now carries
  `post_id` plus each recipient's `notification_id`, so Mark-as-read
  stamps the right row and a tap opens the post.
- **Whisper** rows carry `whisper_id`/`message_id` and a
  `/notifications?whisperId=<id>` route. The lock-screen push body is
  preview-mode aware: only a device set to Full sees the words; Sender,
  Hidden and unknown modes get "New anonymous whisper".
- **Coins:** one trigger on the `coin_transactions` ledger covers admin
  grants, verified purchases and daily/streak rewards — the single
  choke point they all write through. Peer transfers already ring via
  `coin_transfers` and are excluded, as are spends/refunds. Copy carries
  the amount only.
- **Verification** pushes map to the feed channel (they previously fell
  through to the general channel) and honour `notify_verification`.

Note: Capacitor (APK) pill parity for the new feed routes is native
Java work in `android/` and is not part of this change; the Expo client
gets View / Mark-as-read pills via the shared category mapping.
