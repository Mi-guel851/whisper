# Public feed views and analytics

Deploy `supabase/migrations/202611010003_reliable_feed_impressions.sql` to the
same Supabase project used by the web and native apps, then deploy the web PR
and ship the native update. Apply prior feed/schema migrations first. This
migration runs in a transaction and can be rerun without resetting counters.
No new API key is needed. Vercel needs the existing `NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_ANON_KEY` and server-only `SUPABASE_SERVICE_ROLE_KEY`.
Never expose the service role key in an Expo/public environment variable.

## What a view means

A post visible for 500 milliseconds qualifies on feed, search, profile and
thread surfaces. Web observes the post's own content, excluding its expanded
reply subtree; native uses list viewability, including tall posts. Downloading
an offscreen page is not a view. Background time and sub-500ms flings do not
qualify. One stationary exposure is counted once. Leaving and returning can
qualify again. The author and signed-out guests are included. These are
Whisper's defined rules, not a claim to reproduce X's proprietary system.

The database suppresses duplicate exposures by the same viewer/post within two
seconds. Every exposure has a stable event UUID; retries keep that UUID. Even
suppressed nonces are stored, so a lost acknowledgement cannot inflate the total
on a later retry. Web/native record through `/api/feed/view`, which verifies
bearer tokens or assigns a signed, HttpOnly guest cookie. Cookies are sent on
native fetches as well. Clearing cookies starts a new guest identity; these
counts are impressions, not exact unique people or bot-proof audience figures.

The service-only transaction stores the event and increments the post's public
`view_count` together. It does not rely on legacy ledger counter triggers.
Hidden/expired posts, replies to hidden/expired parents, and signed-in viewers'
blocked/reported content are excluded. Event/actor rows are private. Public
clients receive only acknowledged event IDs and aggregate post counts.

The old per-account and guest ledgers remain as history. The migration repairs
counters upwards from all available ledgers. It cannot recover visits that were
never stored. The daily author series includes historical guests and new repeat
views, scoped to the authenticated author's posts, using date-bounded scans.
Post deletion still removes its ledger history under the existing cascade rules.

## Refresh and resource use

Cards and analytics sheets share keyed count subscriptions. A receipt updates
only that post, not the whole feed. Analytics sheets also fetch the current
counter on open and every ten seconds while open/foreground. The activity chart
refreshes on the author's post updates and retains periodic reconciliation.
Temporary missing-RPC responses no longer disable the chart permanently.

Each feed surface uses one dwell/retry timer. The web uses a shared observer and
removes unmounted nodes. Pending queues are bounded to 1,000 events and requests
to 50 events. The count cache evicts unmounted entries beyond 1,500. Network
failures remain retryable without requiring another scroll. Pending events are
in memory: closing/restarting the app can discard unsent views; no exact offline
or bot-proof audience guarantee is made.

## Verify after deployment

- Open `/api/feed/view`: HTTP 200 and `checks.recorderFunction: true` indicate
  that the deployed route can call the new database function. A 503 identifies
  missing server configuration, migration, or database availability.
- Open a post as a guest in a private browser, leave it visible for a second,
  then inspect its count and author's analytics. Also test authenticated native,
  reopen after two seconds, and inspect the per-post sheet without refreshing.
- A retry of the same event must not increase the counter again. A subsequent
  fresh exposure can. A rapid fling past offscreen posts must not count them.

`npm run test:feed-views` (Node 24+) executes queue, route, identity, client
transport and wiring regressions. `npm run prebuild` executes the actual SQL
migration against PGlite with guest/member/self/repeat/cooldown/retry/privacy/
backfill/chart cases; this is also mandatory before Vercel's Next.js build.
Neither test uses a production database or changes its data.
