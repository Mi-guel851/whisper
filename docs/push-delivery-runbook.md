# Push delivery runbook — what must exist OUTSIDE the repo for notifications to fire

The notification pipeline is three links, and **only the first lives in this
repo**. Migrations create the triggers that write `public.notifications` and
the AFTER-INSERT triggers that enqueue a push (202608190003). Everything
after that is deployment state on the Supabase project — invisible from the
code, which is exactly how "nothing fires" went undiagnosed for weeks.

```
event (whisper / chat / friend / feed post)
  → trigger writes public.notifications            [repo: migrations]
  → deliver_*_push_trigger → pg_net net.http_post  [repo: 202608190003]
        → https://<ref>.supabase.co/functions/v1/<fn>   [GUC: edge_base_url]
        → edge function → FCM v1 messages:send     [DEPLOY + SECRETS]
        → device token in public.device_tokens     [app: token registration]
```

If ANY link below is missing, the row still lands in `notifications`
(in-app inbox works) but **no push ever fires** — and nothing errors loudly,
because `post_to_edge_function` swallows failures into warnings on purpose
(a failed push must never roll back the message that triggered it).

## 1. Edge functions that must be deployed

| Function | Caller | Needed for |
|---|---|---|
| `notify-on-notification` | DB trigger `deliver_notification_push_trigger` on `notifications` INSERT (pg_net) | EVERY push: whispers, chats, friend requests — anything that writes a notifications row |
| `notify-new-feed-post` | DB trigger `deliver_feed_post_push_trigger` on `public_feed_posts` INSERT | new public-feed-post pushes (single call, fans out internally) |
| `notify-new-whisper` | Supabase dashboard **webhook** (`supabase_functions.http_request`) on `messages` INSERT | the legacy whisper path, deliberately kept (202608190003 §5) |
| `admin-reset-password` | web admin `supabase.functions.invoke` (lib/admin/resetPassword.ts) | admin password resets |

Deploy (from the repo root, where `supabase/` lives):

```bash
supabase functions deploy notify-on-notification --no-verify
supabase functions deploy notify-new-feed-post --no-verify
supabase functions deploy notify-new-whisper --no-verify
supabase functions deploy admin-reset-password --no-verify
```

No current callers (deploying is harmless, skipping is fine):
`notify-new-direct-message`, `notify-friend-request` (both superseded by
`notify-on-notification`, see 202608190003 §5), `notify-conversation-read`.
Superseded by the Next route `/api/whispers-ai`: `whispers-ai` — do NOT deploy.

Verify: `supabase functions list` must show the four above as deployed.

## 2. Secrets the functions need

`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` are injected
by the platform automatically. Set the rest:

```bash
# FCM_* power _shared/fcm.ts (OAuth2 JWT → fcm.googleapis.com v1 messages:send)
supabase secrets set --from-file .env.push-secrets
# .env.push-secrets (never commit):
#   FCM_PROJECT_ID=<firebase project id>
#   FCM_SERVICE_ACCOUNT_JSON={"type":"service_account",...}
#   ADMIN_GRANT_PIN=<admin reset pin>
#   ADMIN_EMAILS=<comma separated admin emails>
```

Verify: `supabase secrets list`.

## 3. The two database GUCs (one-time, manual, easy to miss)

`post_to_edge_function` builds its URL and auth header from database
settings; with either missing it raises the warning
`push skipped: set app.settings.edge_base_url and app.settings.service_role_key`
and enqueues NOTHING. Run once in the SQL editor:

```sql
alter database postgres
  set app.settings.edge_base_url = 'https://<PROJECT_REF>.supabase.co/functions/v1';
alter database postgres
  set app.settings.service_role_key = '<service_role key>';   -- settings → API
```

`alter database` applies to NEW connections; live within seconds. Verify:

```sql
select current_setting('app.settings.edge_base_url', true) as base_url,
       (current_setting('app.settings.service_role_key', true) <> '') as key_set;
```

## 4. The whisper dashboard webhook

`notify-new-whisper` is reached through a Dashboard Webhook, not a repo
trigger. Verify it exists:

```sql
select id, name, table_name from supabase_functions.hooks;
```

Expect a row on `messages` INSERT pointing at `notify-new-whisper`. If the
project was ever recreated, re-add it: Database → Webhooks → table
`messages`, event INSERT, function `notify-new-whisper`.

## 5. Devices must have tokens registered

Push has nowhere to go without rows in `public.device_tokens` (written by
`register_device_token_v2`, called by the app after the OS permission grant).

```sql
select count(*) as tokens, max(created_at) as newest from public.device_tokens;
```

Zero rows = the app never registered: check the OS notification permission
and that the build includes the push registration path.

## 6. When pushes still don't arrive — read the queue

pg_net keeps results; a failed enqueue or a 4xx/5xx from the function shows
up here:

```sql
select id, created, error_msg
from net._http_response
order by id desc
limit 10;
```

And the trigger's own warnings (`push skipped: …`) surface in Supabase →
Logs → Postgres warnings.

## Triage order for "no notifications at all"

1. Does the event write `public.notifications`? (trigger health — repo side)
2. GUCs set? (§3) — the most-missed link; the warning in DB logs says so.
3. Functions deployed? (§1) and secrets set? (§2)
4. Webhook present for whispers? (§4)
5. Tokens registered? (§5)
6. pg_net responses / function logs for the actual HTTP status. (§6)
