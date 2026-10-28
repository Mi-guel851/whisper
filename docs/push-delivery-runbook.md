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
        → https://<ref>.supabase.co/functions/v1/<fn>   [vault secret: edge_base_url]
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
| `notify-new-whisper` | RETIRED no-op stub (202609100003) — no caller; whispers flow through `notify-on-notification` | keep deployed as a tombstone so any stray dial gets a harmless 200 |
| `admin-reset-password` | web admin `supabase.functions.invoke` (lib/admin/resetPassword.ts) | admin password resets |

Deploy (from the repo root, where `supabase/` lives):

```bash
# notify-new-whisper is a retired no-op tombstone: deploy it so any stray
# dial answers a harmless 200 instead of a 404.
supabase functions deploy notify-on-notification --no-verify-jwt
supabase functions deploy notify-new-feed-post --no-verify-jwt
supabase functions deploy notify-new-whisper --no-verify-jwt
supabase functions deploy admin-reset-password --no-verify-jwt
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
supabase secrets set --env-file .env.push-secrets
```

(The flag is `--env-file` on current CLIs; older builds spelled it
`--from-file` — `supabase secrets set --help` shows which one yours takes.)

`.env.push-secrets` contents (never commit):

```
FCM_PROJECT_ID=<firebase project id>
FCM_SERVICE_ACCOUNT_JSON={"type":"service_account",...}
ADMIN_GRANT_PIN=<admin reset pin>
ADMIN_EMAILS=<comma separated admin emails>
```

Verify: `supabase secrets list`.

## 3. The two delivery settings — Vault secrets (one-time, manual)

`post_to_edge_function` builds its URL and auth header from
`public.delivery_setting(...)` (202610270004): Vault secret first, GUC
fallback. With both missing it raises the warning
`push skipped: create the vault secrets edge_base_url and service_role_key (see docs/push-delivery-runbook.md)`
and enqueues NOTHING.

**Do NOT use `ALTER DATABASE ... SET app.settings.*` on hosted Supabase.**
The `postgres` role there is not a superuser and setting a custom parameter
at database level requires one, so it fails with
`42501: permission denied to set parameter "app.settings.edge_base_url"` —
the original GUC-only instruction was never executable on hosted projects
and made the enqueue a silent no-op. Vault is what the `postgres` role CAN
write, and it keeps the bearer key encrypted at rest. Run once in the SQL
editor:

```sql
select vault.create_secret('https://<PROJECT_REF>.supabase.co/functions/v1',
                           'edge_base_url', 'push delivery: edge function base url');
select vault.create_secret('<service_role key from Settings → API>',
                           'service_role_key', 'push delivery: bearer key');
```

Verify (the reader is security definer, callable as postgres):

```sql
select public.delivery_setting('edge_base_url') as base_url,
       (public.delivery_setting('service_role_key') is not null) as key_set;
select id, name, description from vault.secrets;   -- names, never values, in logs
```

Self-hosted / local stacks where `postgres` IS superuser may still use the
GUCs instead (the reader falls back to them):

```sql
alter database postgres
  set app.settings.edge_base_url = 'https://<PROJECT_REF>.supabase.co/functions/v1';
alter database postgres
  set app.settings.service_role_key = '<service_role key>';
```

`alter database` applies to NEW connections; live within seconds.

## 4. The whisper dashboard webhook must NOT exist

`notify-new-whisper` was retired to a no-op stub in 202609100003: whispers
are delivered by `deliver_notification_push` → `notify-on-notification`
(202609100007, reworked 202610180003). A leftover dashboard webhook on
`messages` therefore adds nothing to delivery — but its hand-typed URL can
rot, and on 2026-10-27 a rotting one filled `net._http_response` with
"Couldn't resolve host name" rows at whisper time, masking the health of the
real path. The dashboard page that owns webhooks has also moved/hidden
across dashboard versions, so an operator cannot reliably inspect it.

202610280001 drops every `supabase_functions.http_request` trigger on
`public.messages` by catalog scan. Verify none remain (expect 0 rows):

```sql
select count(*) as legacy_webhook_triggers
  from pg_trigger tg
  join pg_proc      p on p.oid = tg.tgfoid
  join pg_namespace n on n.oid = p.pronamespace
 where not tg.tgisinternal
   and tg.tgrelid = 'public.messages'::regclass
   and n.nspname = 'supabase_functions'
   and p.proname = 'http_request';

select id, name, table_name from supabase_functions.hooks
 where table_name = 'messages';   -- expect 0 rows here too
```

If you ever find one again in any dashboard version: delete it. Do not
recreate it — the repo triggers own whisper delivery now.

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
2. Delivery settings present? (§3 — vault secrets `edge_base_url` /
   `service_role_key`; the DB-log warning names them when missing)
3. Functions deployed? (§1) and secrets set? (§2)
4. Webhook present for whispers? (§4)
5. Tokens registered? (§5)
6. pg_net responses / function logs for the actual HTTP status. (§6)
