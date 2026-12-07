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
| `admin-reset-password` | web admin `supabase.functions.invoke` (lib/admin/resetPassword.ts), and the console through `/api/admin/console/admin-reset-password` | admin password resets |

### The admin console (`/admin`)

These are not part of the push pipeline, but they are Edge Functions in this
repository and they are as invisible from the code as the ones above: until
they are deployed, `/admin` answers "the admin console is not available". They
are called only by the app's own proxy with the service-role key — never by a
browser — so they deploy with the default JWT verification. See
[ADMIN-ACCESS.md](./ADMIN-ACCESS.md) for the full table and the secrets
(`ADMIN_TOTP_ENCRYPTION_KEY`).

| Function | Needed for |
|---|---|
| `admin-login`, `admin-verify-totp`, `admin-setup-totp` | signing in to `/admin`, and enrolling an authenticator |
| `admin-verify-session` | every `/admin` page load — the middleware asks it whether the session is live. Server-to-server only. |
| `admin-logout` | the session list, revocation and sign-out in `/admin/settings` |
| `admin-get-users`, `admin-get-user-detail` | the Users pages |
| `admin-ban-user` | banning and unbanning |
| `admin-delete-content`, `admin-get-reports`, `admin-resolve-report` | the Content and Reports pages |
| `admin-create-announcement` | publishing an announcement from the console |
| `admin-adjust-coins` | granting and deducting coins |
| `admin-get-analytics`, `admin-get-volume` | the Overview, Analytics, Media and Messages figures |
| `admin-get-audit-log` | the audit trail |
| `admin-manage-admins` | the Team page |

Deploy (from the repo root, where `supabase/` lives):

```bash
# notify-new-whisper is a retired no-op tombstone: deploy it so any stray
# dial answers a harmless 200 instead of a 404.
supabase functions deploy notify-on-notification --no-verify-jwt
supabase functions deploy notify-new-feed-post --no-verify-jwt
supabase functions deploy notify-new-whisper --no-verify-jwt
supabase functions deploy admin-reset-password --no-verify-jwt

# The admin console. Default JWT verification: the only caller is the app's
# proxy, which authenticates with the service-role key.
for fn in admin-login admin-verify-totp admin-setup-totp admin-verify-session \
          admin-logout admin-get-users admin-get-user-detail admin-ban-user \
          admin-delete-content admin-get-reports admin-resolve-report \
          admin-create-announcement admin-adjust-coins admin-get-analytics \
          admin-get-volume admin-get-audit-log admin-manage-admins; do
  supabase functions deploy "$fn"
done
```

No current callers (deploying is harmless, skipping is fine):
`notify-new-direct-message`, `notify-friend-request` (both superseded by
`notify-on-notification`, see 202608190003 §5), `notify-conversation-read`.
Superseded by the Next route `/api/whispers-ai`: `whispers-ai` — do NOT deploy.

Verify: `supabase functions list` must show the four above as deployed, plus
every `admin-*` function for the console.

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

**If a sender answers 500 with category `FCM_CONFIG_MALFORMED_JSON`:** the
stored secret is not JSON — classically a multi-line `.env` truncated to its
first line by the line-based `secrets set`, leaving the value `{` (the V8
message for that is `Expected property name or '}' in JSON at position 1`).
Collapse the Admin-SDK file to one line and re-set just that secret:

```powershell
powershell -NoProfile -Command "'FCM_SERVICE_ACCOUNT_JSON=' + (Get-Content .\firebase-adminsdk-xxxx.json -Raw | ConvertFrom-Json | ConvertTo-Json -Compress -Depth 10) | Set-Content -NoNewline .\fcm-only.env"
supabase secrets set --env-file .\fcm-only.env
```

Secrets apply to the next invocation; no redeploy is needed. Category
`FCM_CONFIG_INCOMPLETE` means the stored file is google-services.json (the
Android client config) instead of the Admin-SDK key; `FCM_OAUTH_FAILED` (502)
means the key was revoked or belongs to another Firebase project.

## 3. The two delivery settings — Vault secrets (one-time, manual)

`post_to_edge_function` builds its URL and auth header from
`public.delivery_setting(...)` (202610270004, preference order added by
202610280002): canonical Vault secret `push_<key>` first, legacy `<key>`
second, `app.settings.*` GUC last. With all missing it raises the warning
`push skipped: create the vault secrets push_edge_base_url and push_service_role_key (see docs/push-delivery-runbook.md)`
and enqueues NOTHING. With a stored value that is not a dialable URL it
raises
`push skipped: edge_base_url holds an unusable value: [<the exact stored string>]`
— the shape guard quotes the poison instead of queueing a request whose DNS
failure reads like a platform outage.

**Do NOT use `ALTER DATABASE ... SET app.settings.*` on hosted Supabase.**
The `postgres` role there is not a superuser and setting a custom parameter
at database level requires one, so it fails with
`42501: permission denied to set parameter "app.settings.edge_base_url"` —
the original GUC-only instruction was never executable on hosted projects
and made the enqueue a silent no-op. Vault is what the `postgres` role CAN
write, and it keeps the bearer key encrypted at rest.

**Use the canonical `push_*` names.** A legacy row can become unreplaceable
in practice (create → 23505 duplicate, table update → 42501, update_secret →
needs an id nobody captured); the canonical names are new by definition, so
creating them always works and always wins the preference order. Run once in
the SQL editor:

```sql
select vault.create_secret('https://<PROJECT_REF>.supabase.co/functions/v1',
                           'push_edge_base_url', 'push delivery: edge function base url');
select vault.create_secret('<service_role key from Settings → API>',
                           'push_service_role_key', 'push delivery: bearer key');
```

Verify (the reader is security definer, callable as postgres):

```sql
select public.delivery_setting('edge_base_url') as base_url,
       (public.delivery_setting('service_role_key') is not null) as key_set;
select id, name, description from vault.secrets;   -- names, never values, in logs
```

**Replacing a legacy-named secret that already exists:** names are unique
(`secrets_name_idx`), so a second `create_secret` with the same name dies
with `23505 duplicate key`, and writing the table directly
(`update/delete vault.secrets …`) dies with `42501 permission denied for
table secrets`. Both are expected on hosted — the sanctioned write path is
the Vault functions (or, for the push settings, simply create the canonical
`push_*` name and let the preference order win):

```sql
select id, name from vault.secrets where name in ('edge_base_url', 'service_role_key');
select vault.update_secret(secret_id := '<id from the line above>',
                           new_secret := 'https://<PROJECT_REF>.supabase.co/functions/v1');
-- or delete-then-create:
select vault.delete_secret('<id>');
select vault.create_secret('https://<PROJECT_REF>.supabase.co/functions/v1',
                           'edge_base_url', 'push delivery: edge function base url');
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

**Platform split-horizon DNS (seen live 2026-10-28):** pg_net inside a hosted
project can resolve the public internet but fail on the project's *own*
hostname — proven by a same-second probe pair: `example.com` → 200 while
`https://<ref>.supabase.co/functions/v1/…` → `Couldn't resolve host name`.
The workaround is the global edge-network hostname, which the shape guard
accepts since 202610280003:

```sql
select vault.update_secret(secret_id := (select id from vault.secrets where name = 'push_edge_base_url'),
       new_secret := 'https://<PROJECT_REF>.functions.supabase.co',
       new_description := 'push delivery: edge function base url (global edge host)');
```

(`edge_function_url` appends `/<fn>`, giving
`https://<ref>.functions.supabase.co/<fn>`.) Diagnose first with a
same-second probe pair against `example.com` and the project host; only move
hosts if the contrast reproduces.

## Triage order for "no notifications at all"

1. Does the event write `public.notifications`? (trigger health — repo side)
2. Delivery settings present? (§3 — vault secrets `edge_base_url` /
   `service_role_key`; the DB-log warning names them when missing)
3. Functions deployed? (§1) and secrets set? (§2)
4. Webhook present for whispers? (§4)
5. Tokens registered? (§5)
6. pg_net responses / function logs for the actual HTTP status. (§6)
