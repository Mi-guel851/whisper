# Deploying the next build — 2026-10-17

Everything below is written against this branch (`arena/581a4249-whisper`, cut from
`b4ba7fa`). It lists **only what is not in the deployed build yet**: six SQL
files, five edge functions, and the native rebuild that carries the client half.

Order matters at one point only: apply the SQL, deploy the functions, then ship
the APK (the pin feature probes for its table and hides itself until it exists).

---

## 0. What is pending, and how to check

The last commit (`b4ba7fa`) carries migrations up to `202610110001`. Everything
after that is in this working tree and is **unapplied until you run it**:

```
supabase migration list --linked
```

or, in the SQL editor:

```sql
select version from supabase_migrations.schema_migrations
order by version desc limit 10;
```

Pending here: `202610140001` … `202610140005`, `202610170001`.

---

## 1. SQL to apply — in this order

| # | File | What it fixes | If you skip it |
|---|---|---|---|
| 1 | `202610140001_missed_call_push_route.sql` | Tags missed-call notifications so they take the **calls** channel, the caller's face and *Call back / Mark as read* instead of a generic alert. | Missed calls keep arriving as ordinary notifications. |
| 2 | `202610140002_direct_message_client_id.sql` | `direct_messages.client_id` + a unique index per conversation — a retried send can never create a second message (or a second push). | Sends still work (the app retries without the column), but a lost acknowledgement can duplicate a message — the exact bug this closes. |
| 3 | `202610140003_message_read_dismissal.sql` | Trigger on `conversations`: reading a chat on one device posts `notify-conversation-read`, which retires the same alert on the user's other devices. | Stale alerts stay in the shade on the other phone. |
| 4 | `202610140004_notification_write_lockdown.sql` | `public.notifications` becomes server-written: clients may read / mark read / delete, not create or rewrite copy. | Unchanged — and an ordinary client can still forge alerts. |
| 5 | `202610140005_message_preview_default_repair.sql` | New device rows default to **sender** previews again (the preview rule from `202610100001`), including the Capacitor shell. | A freshly registered device can default to full message text on the lock screen. |
| 6 | `202610170001_profile_pin.sql` | `profile_pins` (one row per account) + RLS: public read, owner-only write, **pinned post must be your own whisper**, expiry copied from the post, cascade on delete. The pinned whisper on a profile. | **The pin feature simply hides itself** — no broken button, no crash — but nothing can be pinned. |

Apply with:

```bash
supabase db push        # applies the pending files in filename order
```

or file by file (`psql "$DATABASE_URL" -f supabase/migrations/<file>.sql`). All
six are re-runnable; none drops data. Take a database backup first anyway —
`202610140004` changes grants, and grants are the one part of this set that is
not additive.

---

## 2. One database setting the triggers depend on (check first)

`202610140003` posts to the edge function through `public.post_to_edge_function`,
which needs two database settings. **If push notifications already work on your
project, these are already set** — this is a check, not a new step:

```sql
select current_setting('app.settings.edge_base_url', true) is not null
       and current_setting('app.settings.service_role_key', true) is not null
       as push_configured;
```

If that returns `false`:

```sql
alter database postgres
  set app.settings.edge_base_url = 'https://<project-ref>.supabase.co/functions/v1';
alter database postgres
  set app.settings.service_role_key = '<service-role-key>';
```

(The second value is a secret; it lives in the database catalog, which is where
`202608190003` reads it from. Never in the app.)

---

## 3. Edge functions to deploy — five

`_shared/*` is **not** deployed on its own; it is bundled into each function that
imports it. These five import the changed files (`fcm.ts`, `serviceRole.ts`,
`pushPayload.ts`, `messagePreview.ts`):

```bash
supabase functions deploy notify-conversation-read
supabase functions deploy notify-new-direct-message
supabase functions deploy notify-on-notification
supabase functions deploy notify-new-feed-post
supabase functions deploy notify-friend-request
```

| Function | Why it is in the list |
|---|---|
| `notify-conversation-read` | **New.** The silent data-only push that dismisses a conversation's alert on the user's other devices. Called by the trigger from `202610140003`. |
| `notify-on-notification` | New `missed_call` route (calls channel, Call back action), service-role gate, FCM v1 sender. |
| `notify-new-direct-message` | Service-role gate + preview gating + FCM v1. |
| `notify-new-feed-post` | Service-role gate + FCM v1. |
| `notify-friend-request` | Service-role gate + FCM v1. |

Deploy with the default JWT verification — the database authenticates with the
service-role key, which is a valid JWT, and each function re-checks that key
itself (`_shared/serviceRole.ts`, SHA-256 compared). Do not add
`--no-verify-jwt` unless your project already runs the other push functions that
way.

**Not touched, do not redeploy:** `admin-reset-password`, `notify-new-whisper`,
`whispers-ai`.

**Secrets already required by these functions** (unchanged, listed so a fresh
project is not a surprise): `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (or
`SERVICE_ROLE_KEY`), `FCM_PROJECT_ID`, `FCM_SERVICE_ACCOUNT_JSON`.

---

## 4. Rebuild the app

This build contains **native** changes, so an OTA update is not enough:

- `plugins/withWhisperNotifications.js` — call notifications: `CATEGORY_CALL` +
  `setFullScreenIntent`.
- `lib/push.ts` — the premium channel shape: notification audio stream
  (`USAGE_NOTIFICATION` / `CONTENT_TYPE_SONIFICATION`), lights, vibration, DND
  requested **only** on the call channels.
- `app.json` — `POST_NOTIFICATIONS`, `USE_FULL_SCREEN_INTENT`, `VIBRATE`, the
  notification icon and the three sound assets (all already present).

```bash
cd whisper-native
npx expo prebuild --clean        # android/ is gitignored build output
# then your usual build (EAS or local gradle)
```

**Channel caveat:** Android freezes a channel's importance, sound and audio
attributes at first creation. Existing installs keep the channels they already
have — the new shape reaches fresh installs, and existing users can change it in
system settings. If you want it to land on existing installs, the channel ids
have to be versioned (e.g. `messages_v2`), which also discards each user's own
tweaks to those channels. That was not done here.

---

## 5. Verify after applying

**SQL:**

```sql
select to_regclass('public.profile_pins');                     -- not null
select tgname from pg_trigger
 where tgname in ('conversation_read_dismissal',
                  'notifications_tag_missed_call');            -- two rows
select column_name from information_schema.columns
 where table_name = 'direct_messages' and column_name = 'client_id';
select proname from pg_proc
 where proname in ('deliver_message_read_dismissal',
                   'tag_missed_call_notification',
                   'register_device_token_v2');                -- three rows
```

**Smoke test, in the app built from this branch:**

1. Long-press one of your whispers → **Pin to profile** → it moves to the top of
   your profile with a *Pinned* line; long-press it → **Unpin from profile**.
   (Before the migration this option does not appear at all — that is the probe,
   not a bug.)
2. Call someone who does not answer → the missed call arrives on the **calls**
   channel, with *Call back*.
3. Read a chat on one device while another signed-in device holds its
   notification → the second device's alert disappears.
4. Send a message on a flaky connection (airplane mode toggled mid-send) → one
   message, not two.
5. Open Whisper on a device whose app has never chosen a preview setting →
   notifications show **"New message"**, not the text.

---

## 6. What each piece degrades to if it is missing

| Missing | Effect |
|---|---|
| `profile_pins` | Pin option hidden everywhere. Everything else normal. |
| `202610140002` column | Sends fall back to the old path (retry without `client_id`). No breakage, no dedupe guarantee. |
| `202610140003` trigger or `notify-conversation-read` | Cross-device dismissal silently does nothing. No user-visible error. |
| `202610140004` | Old behaviour; clients can still write notifications. |
| `202610140005` | New device rows may default to full previews. |
| any of the five functions | Push for that path stops (the database logs a warning); nothing crashes in the app. |

The app shows no developer text in any of these cases — every failure above is
either silent or a plain sentence (see `whisper-native/lib/errors.ts`).
