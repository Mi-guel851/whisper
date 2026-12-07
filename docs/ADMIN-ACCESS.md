# Admin console — access

Who may open `/admin`, what each role can do, and how to get in (and back in
when something goes wrong). The security argument behind these choices is in
[ADMIN-SECURITY.md](./ADMIN-SECURITY.md).

The role matrix in this document is the one in
`supabase/functions/_shared/adminRoles.ts`. It is the only copy the code uses:
the app re-exports it (`lib/admin/roles.ts`) and `tests/admin-console.test.mjs`
pins the matrix in code. The tables below are a hand-written copy for readers;
the test does not read this file, so if you change a permission, change it in
`adminRoles.ts` first and then here.

## Roles

A role is a job, not a rank. A moderator can do things a finance admin cannot
and the other way round. `superadmin` is the only role that holds every
permission.

| Role | What it is for |
| --- | --- |
| Superadmin | Everything, including the admin team and the audit trail. |
| Moderator | Bans, content removal, the report queue and verifications. |
| Support | Reads accounts, resets passwords, reviews membership activity. |
| Content | Announcements, the keyword blocklist and media figures. |
| Finance | Coin grants and deductions, revenue, and payment reconciliation. |
| Analyst | Platform and message figures. No accounts, no revenue. |

A superadmin may review their own badge application in **Verifications**. Every
other admin needs a second admin to review theirs.

## Permissions

The first block is the brief's matrix. The second block covers console pages
that existed before the matrix; the brief has no row for them, and a page with
no permission is a page any signed-in admin can open, so each was given the
roles that fit the job.

| Permission | Roles |
| --- | --- |
| `users.view` — list and open accounts | superadmin, moderator, support |
| `users.ban` — ban and unban | superadmin, moderator |
| `users.reset_password` — issue a temporary password | superadmin, support |
| `content.delete` — remove (and restore) a public post | superadmin, moderator |
| `reports.view` — read the report queue | superadmin, moderator |
| `reports.resolve` — move a report to reviewing / resolved / dismissed | superadmin, moderator |
| `announcements.create` — publish announcements | superadmin, content |
| `coins.adjust` — credit or deduct coins | superadmin, finance |
| `analytics.view` — platform aggregates | superadmin, finance, analyst |
| `revenue.view` — the revenue figures inside those aggregates | superadmin, finance |
| `audit.view` — the audit trail | superadmin |
| `team.manage` — add, re-role, deactivate and unlock admins | superadmin |
| `totp.setup` — enrol an authenticator | superadmin |

| Permission (this project's extension) | Roles |
| --- | --- |
| `memberships.view` | superadmin, support, finance |
| `verifications.manage` | superadmin, moderator |
| `payments.reconcile` | superadmin, finance |
| `keywords.manage` | superadmin, moderator, content |
| `messages.view` — message *counts* | superadmin, moderator, analyst |
| `media.view` — image counts | superadmin, moderator, content |

A superadmin whose authenticator is not enrolled holds `totp.setup` and nothing
else, because TOTP is required for superadmins and the only way to enrol one is
to sign in first.

## Pages

`lib/admin/routes.ts` is the table the middleware, the sidebar and the tests all
read. Any one of the listed permissions opens the page; a page with none is open
to every signed-in admin.

| Page | Needs |
| --- | --- |
| `/admin` — Overview | a session. Platform figures appear only with `analytics.view`; other roles get their own sections. |
| `/admin/users`, `/admin/users/<id>` | `users.view` (the Reset Password control additionally needs `users.reset_password`; Ban and Unban need `users.ban`) |
| `/admin/memberships` | `memberships.view` |
| `/admin/verifications` | `verifications.manage` |
| `/admin/content` | `content.delete` |
| `/admin/reports` | `reports.view` (resolving needs `reports.resolve`; banning the author needs `users.ban`) |
| `/admin/moderation` | `users.ban` or `keywords.manage` — each half of the page asks for its own data |
| `/admin/announcements` | `announcements.create` |
| `/admin/media` | `media.view` |
| `/admin/messages` | `messages.view` |
| `/admin/coins` | `coins.adjust` (the account search additionally needs `users.view`; finance types the username instead) |
| `/admin/payments` | `payments.reconcile` |
| `/admin/analytics` | `analytics.view` (the revenue panel needs `revenue.view`) |
| `/admin/audit` | `audit.view` |
| `/admin/system` | `audit.view` |
| `/admin/team` | `team.manage` |
| `/admin/settings` | a session |
| `/a-d-m-i-n/login` (sign in, not under `/admin`) | nothing |

## Signing in

1. Open `/a-d-m-i-n/login` and enter the email and password of a Whisper
   account that is listed in `admin_users`. The sign-in page is the only admin
   page that is not under `/admin`, because it is the one page that cannot
   require a session.
2. If the account has no authenticator yet, the next screen shows a QR code.
   Scan it, enter the six-digit code, and enrolment is complete. Until then the
   account holds `totp.setup` only.
3. If it does, enter the six-digit code. The session lasts eight hours from the
   last request and twenty-four hours from sign-in, whichever comes first.

The address is not advertised: nothing links to it, nothing redirects to it,
and it is not in `robots.txt`. Opening `/admin` while signed out lands on `/`,
not on the sign-in page, so a new admin has to be told the address. If you
forget it, it is `ADMIN_LOGIN_PATH` in `lib/admin/routes.ts`. `/admin/login`,
where the page used to live, sends a signed-in admin to `/admin` and everyone
else to `/`.

This is a quieter front door, not a stronger lock. Signing in still takes an
admin account's password and an authenticator code, and `/admin` itself still
answers, so the existence of an admin console is not a secret.

Five wrong codes lock the account for fifteen minutes. Five wrong passwords in
fifteen minutes block sign-in attempts for thirty minutes.

`/admin/settings` lists every session on the account, can revoke one, and can
revoke all the others at once.

## The first superadmin

Nobody can create the first admin from the console, because the console needs an
admin to exist. Run this once, in the Supabase SQL editor, as the project owner:

```sql
insert into public.admin_users (user_id, role, email, notes)
values ('<auth.users id>', 'superadmin', '<your email>', 'Owner');
```

The `auth.users` id is the account's UUID in Supabase Auth. Every admin after
this one is added from `/admin/team`.

### Until the first admin exists

`admin_legacy_gate_open()` returns true while `admin_users` is empty, and the
older PIN-unlocked panel (`/api/admin/*` with a Supabase session and
`ADMIN_GRANT_PIN`) keeps working. The moment the first admin row exists the
gate closes and those routes require a console session instead. The legacy
routes still exist and still enforce a permission; they are reachable from the
console pages that have not yet moved to a function of their own.

### Pages that still call `/api/admin/*`

These read and write through the Next.js routes rather than an Edge Function.
They are gated by the same session and the same permissions, so a role that
cannot use them still cannot reach them. What they lack is a per-action
budget: they share one coarse `admin-panel` limit (400 requests per ten
minutes per address) where the functions each have their own.

| Page | Legacy calls |
| --- | --- |
| `/admin/announcements` | list, create, edit, delete |
| `/admin/memberships` | list, activity review |
| `/admin/moderation` | ban list, user search, unban, keyword blocklist (the Ban dialog itself uses `admin-ban-user`) |
| `/admin/payments` | reconciliation |
| `/admin/system` | legacy audit log |
| `/admin/verifications` | list, approve, reject, suspension, violations |
| `/admin/coins` | coin ledger (granting and the account search use the console) |

`admin-create-announcement` is deployed and allowlisted, but the announcements
page still posts to the legacy route; switching it over is a small change.

## Adding and removing admins

From `/admin/team` (superadmin only):

- **Add** — an email that already belongs to a Whisper account, and a role. No
  email is sent and no account is created; the person signs in at
  `/a-d-m-i-n/login` and enrols an authenticator on their first visit. Tell
  them the address — nothing in the app links to it.
- **Change role** — takes effect on their next request. Their sessions are
  revoked, so a downgrade cannot be outlived by an old session.
- **Deactivate / reactivate** — revokes every session the admin holds.
- **Reset 2FA** — clears the authenticator and revokes every session. They
  enrol a new one at their next sign-in.
- **Unlock** — clears a fifteen-minute lockout early.

The guard rails: you cannot change your own role, deactivate yourself, or
demote, deactivate or reset the last active superadmin.

## When you are locked out

All of these need the Supabase SQL editor, which is the highest privilege there
is — treat it as the break-glass path, not a routine one.

| Situation | SQL |
| --- | --- |
| Lost the only superadmin's authenticator | `update public.admin_users set totp_enabled = false, totp_secret = null, locked_until = null, failed_login_attempts = 0 where email = '<email>';` then sign in and enrol again |
| Every superadmin is deactivated | `update public.admin_users set is_active = true where role = 'superadmin';` |
| No superadmin exists at all | insert one as above |
| An account is locked and you cannot wait | `update public.admin_users set locked_until = null, failed_login_attempts = 0 where email = '<email>';` |

After any of these, read the audit log: a lockout that needed SQL to clear is
worth understanding.

## Deploying

1. **Migrations** — apply `supabase/migrations/202612030001…202612030007` in
   order (`supabase db push`). They are idempotent and safe to re-run.
2. **Functions** — deploy every `supabase/functions/admin-*` directory:
   `supabase functions deploy <name>` for each of the eighteen. The console does
   not work until `admin-login`, `admin-verify-session` and `admin-verify-totp`
   are deployed; the rest fail closed with a message that names the function.
3. **Secrets** — `supabase secrets set ADMIN_TOTP_ENCRYPTION_KEY=$(openssl rand -hex 32)`.
   This one key encrypts TOTP secrets (AES-256-GCM) and signs login challenges
   (HMAC-SHA256, with a separate derived key). Losing it means every admin has
   to re-enrol. The Supabase URL, anon key and service-role key are already
   present for the other functions.
   Also set `ADMIN_GRANT_PIN` to the same value the Next.js deployment uses:
   `supabase secrets set ADMIN_GRANT_PIN=<that value>`. `admin-reset-password`
   keeps its older direct-call path (an allowlisted admin's own Supabase
   session), and that path only asks for the PIN when the secret exists.
4. **The app** — the proxy (`app/api/admin/console/[fn]`) and the middleware
   need `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` on the
   server; without them every console call answers 503
   `configuration_error`. The service-role key must never be a
   `NEXT_PUBLIC_` variable.
5. **First admin** — insert the row above, sign in, enrol.

## What each function is for

| Function | Method | Permission |
| --- | --- | --- |
| `admin-login` | POST | none (password step) |
| `admin-setup-totp` | POST | the challenge from `admin-login` |
| `admin-verify-totp` | POST | the challenge from `admin-login` |
| `admin-verify-session` | — | server-to-server only; not reachable from a browser |
| `admin-logout` | GET, POST | a session |
| `admin-get-users` | GET | `users.view` |
| `admin-get-user-detail` | GET | `users.view` (audited) |
| `admin-ban-user` | POST | `users.ban` |
| `admin-reset-password` | POST | `users.reset_password` |
| `admin-delete-content` | POST | `content.delete` |
| `admin-get-reports` | GET | `reports.view` |
| `admin-resolve-report` | POST | `reports.resolve` |
| `admin-create-announcement` | POST | `announcements.create` |
| `admin-adjust-coins` | POST | `coins.adjust` |
| `admin-get-analytics` | GET | `analytics.view` (revenue: `revenue.view`) |
| `admin-get-volume` | GET | `messages.view` or `media.view`, by scope |
| `admin-get-audit-log` | GET | `audit.view` |
| `admin-manage-admins` | GET, POST, PATCH | `team.manage` |

## Tests

- `node tests/admin-console.test.mjs` — the matrix, the route table, and that
  every role able to open a page can use everything the page shows.
- `node tests/admin-password-reset.test.mjs` — the reset path and its dialogs.
- `node tests/security-hardening.test.mjs` — the middleware and CSP contracts.
- `npm test` — everything.
