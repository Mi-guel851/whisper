# Public publishing moderation and account restrictions

Both native and web publish through the same server routes. New public posts,
replies, quotes, polls and official creator posts run the existing keyword rules
and OpenAI `omni-moderation-latest` before publishing or charging coins. Attached
photos and their visible previews are checked too. Private inbox/chat messages,
typing presence, calls and feed reads are not sent to OpenAI. Existing posts are
not retrospectively scanned. Native edits use `/api/feed/edit` before calling the
existing author/window database RPC.

## Owner setup

1. Create a project API key in the [OpenAI API dashboard](https://platform.openai.com/api-keys).
   It needs permission to call `POST /v1/moderations`. A ChatGPT subscription does
   not supply an API key. See the [official moderation guide](https://developers.openai.com/api/docs/guides/moderation).
2. In the server deployment's environment settings (Vercel), add
   `OPENAI_API_KEY` as a secret for Production and, if testing there, Preview.
   Never use `NEXT_PUBLIC_` or `EXPO_PUBLIC_` for this key. Keep the existing
   Supabase server service-role configuration. Do not put keys in GitHub,
   screenshots, client builds or chat.
3. Deploy this PR's server with the key configured, then immediately apply these
   migrations in chronological order in the production Supabase project:
   - `202611010001_public_content_moderation_gate.sql`
   - `202611010002_public_moderation_three_strikes.sql`
   Until both migrations exist, new publishing safely returns a retryable error.
   The first requires the existing feed/poll/gallery migrations; apply any earlier
   pending migrations first. The second requires the existing admin-control and
   moderation-event migrations. Keep PR #260's recommendation migration separate
   if it has not already been applied.
4. Install the updated native app or a compatible OTA update for the outbox and
   moderated edit route. New posting on both clients uses the server deployment.
   Older native builds that edit through the direct RPC will be refused after
   the moderation gate is applied; update those builds.
5. Confirm on staging: allowed text, a photo, a poll, a reply, a quote and a creator
   post publish. Blocked content never appears or charges coins. A missing key,
   provider timeout or 429 produces a retryable error without a strike. Try the
   three-strike flow only with a test account and synthetic moderation fixtures.
   Verify the admin Bans page shows the restriction, then use its Unban action
   and confirm publishing/login access returns.

Moderation is enabled by default and fails closed for missing credentials,
timeouts, unavailable images, invalid responses or missing database receipts.
`OPENAI_MODERATION_ENABLED=false` is an explicit emergency rollback to the existing
keyword policy; it does not disable the DB receipt or three-strike enforcement.
The API is free to use, but provider rate limits still apply. Review privacy
disclosures to explain that submitted public text/photos are sent for automated
moderation. Do not submit known/suspected CSAM to this API; dedicated child-safety
handling is outside this integration.

## Structural abuse guard — counts, repetition and hidden characters

Keywords and the provider classifier read a body as language. Neither notices a
post that is five hundred mentions, one unbroken wall of characters, a phone
number, or the same paragraph published eight times in ten minutes — because all
of those can be written with perfectly ordinary words. A second, deterministic
layer closes that gap, and it runs on both clients and on the server.

The rules live in `shared/feedAbusePolicy.ts` (pure, no word lists, no network)
and are the same in the web composer, the native compose bar, the full native
composer and both publishing routes (`/api/coins/feed-post`, `/api/coins/reply`).
The server half, `lib/moderation/feedAbuse.ts`, adds the two facts only a server
has: this account's own recent posts (duplicate and near-duplicate detection) and
the account's age from GoTrue — never `profiles.created_at`, which its owner can
edit.

| Rule | Surface limit | Verdict |
|---|---|---|
| `@mentions` | post 5, reply 3, quote 3, profile 1 | **refused** |
| the same handle repeated | post 2, reply 1 | **refused** |
| links | post 3, reply 1, quote 2, profile 1 | **refused** |
| links from an account under 24h old | 0 | **refused** |
| hashtags | post 8, reply 4, quote 4, profile 2 | **refused** |
| one character repeated 12+ times, one word 8+ times | — | **refused** |
| a body with no whitespace over 80 characters | — | **refused** |
| zero-width / bidi control characters | — | **refused** |
| the same text, or 85% the same words, already published in 24h | — | **refused** |
| mostly capitals (≥70% of ≥30 letters) | — | flagged, published |
| more than 24 emoji | — | flagged, published |
| a phone number or an email address | — | flagged, published |
| a post that is only a link | — | flagged, published |

**A refused draft is not a strike.** Every refusal in this table is something the
author can fix in five seconds, and the message says exactly what to fix
("Too many mentions — up to 5 per post"). The three-strike system in the next
section exists for prohibited *content*; turning a duplicate post into a step
toward a permanent ban would be indefensible. Refusals are still recorded in
`moderation_events` (action `blocked`, category `abuse:<code>`) so the same queue
shows them next to keyword verdicts, and reviews are recorded as `flagged`.

Ordering matters and is enforced by a test: the structural guard runs **before**
the keyword/OpenAI layer, so a refused draft never costs a provider call or a
coin, and before any debit. Both composers run the identical rules while the
author types and disable the submit button with the same sentence, which is the
courtesy; the routes are the authority, and a client that skips them still meets
the guard.

## Report bombing

`202612010001_strict_report_rate_limit.sql` caps a reporter at 40 reports per
rolling hour. Reporting the same post twice was already impossible (primary key
on `post_id` + `reporter_id`) and self-reporting was already refused by the
insert policy, but neither stopped one account filing hundreds of reports across
the feed to bury somebody. The ceiling is in the database, so a client that never
calls the app's API cannot avoid it.

Deliberately absent: any "hide after N reports" rule. Counting reports is not
evidence, and an automatic threshold hands every coordinated group a censor
button. Reports go to the admin queue; a human decides. The limit exists to keep
that queue readable.

## Not covered yet

Stated plainly so nobody assumes otherwise:

- **Likes, reposts, follows and blocks** are written by clients directly through
  row-level security, with no server route to rate-limit. They are cheap and
  reversible, so they carry no limit today; moving them behind a route is the
  prerequisite for pacing them.
- **Profile fields** (display name, bio, username) are not yet run through this
  layer; only feed text is.
- **Appeals.** A refused draft is fixable, but a three-strike restriction still
  reaches a human only through the Bans page, not through an in-app appeal flow.
- **Detection is structural, not semantic.** A patient spammer who varies every
  word is left to the keyword list, the provider classifier and human reports.

## Three strikes and admin review

Only a blocked publishing submission adds a strike; an AI/service/network error,
read, draft, ordinary report or review-level keyword match does not. Strikes are
account-wide, across devices and publishing routes, and have no automatic expiry.
The first and second blocked attempts return warnings. The third creates an
active permanent `user_bans` row and an audit event in the same locked transaction.
Existing database ban guards stop writes even if the later GoTrue suspension
request fails. GoTrue suspension is recorded only when confirmed.

Same-content retries within 60 seconds count once. Concurrent different submissions
serialize on a per-account lock, so the third strike cannot be lost or issue
duplicate bans. Raw bodies and images are not stored in strike/audit tables;
short-lived SHA-256 attempt fingerprints deduplicate retries. Model false positives
remain possible, so admins should review appeals and moderation events.

Unbanning uses the existing admin page and `requireAdmin` API. The database RPC is
service-role only: users cannot clear a ban or reset their own strikes. Admin unban
clears active bans and starts a new strike cycle under the same per-account lock;
historical moderation/audit records remain. The account has no timer that unbans
itself. Server operators with privileged database access remain trusted.

## Bypass protection and limits

Private, RLS-protected receipts bind the approved author, exact body, poll options,
primary original and preview; additional gallery images/previews must also match
the receipt. Receipts expire after ten minutes and are cleaned in indexed batches.
Table triggers cover direct REST inserts, the creator RPC and native edit RPC.
Normal likes, views, reposts, expiry cleanup and hidden-state updates do not need
new content approval. Existing keyword triggers remain in place.

The model has a 12-second request budget. Photos use the actual bounded original
from the existing pinned Cloudinary reader, not just a caller-supplied thumbnail.
JPEG, PNG, WebP and GIF are accepted by this check; unsupported/unavailable assets
are refused for retry/reselection. Photos are limited to the existing four-image
post limit and an 8 MiB moderation input cap per original. Public posting can take
longer while checks complete, but feed scrolling never runs moderation or its work.

Local tests execute the actual TS moderation adapter and publishing routes with
mocked provider/database boundaries. SQL receipts, concurrent transactions and
auth suspension must also be verified against staging; no production credentials
or live OpenAI/SQL calls were available in this workspace.
