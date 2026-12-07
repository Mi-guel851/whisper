# Admin console — security

What the console is allowed to do, what it is deliberately not allowed to do,
and where each decision is enforced. Access and roles are in
[ADMIN-ACCESS.md](./ADMIN-ACCESS.md).

## The shape of it

```
browser ──cookie──▶ /api/admin/console/<fn> ──x-admin-session──▶ supabase/functions/admin-*
                    (Next.js route)                             (the only place that decides)
```

Three properties fall out of that shape:

- **The session token is never in JavaScript.** It lives in an httpOnly cookie.
  A cross-site script cannot read it, and a cross-site request cannot carry it
  (`SameSite=Lax`, plus the proxy's own checks below).
- **Next.js does not authorize anything.** The proxy carries the token, forwards
  the request with the service-role key, and returns the answer. Every decision
  — is the session live, does the role allow this, is the budget spent — is made
  in `supabase/functions/_shared/adminAuth.ts`. A second implementation in the
  app would be a second thing to get wrong.
- **The functions are not callable by a browser directly.** They require an
  `Authorization: Bearer <service role key>`; anything else is refused with
  `forbidden_caller`. The only client that holds that key is the proxy.

## Authentication

- **Password** — the admin's own Whisper account, verified against GoTrue.
  Nothing about the admin role is stored in GoTrue.
- **TOTP** — required for every admin. Secrets are encrypted at rest with
  AES-256-GCM (`v1:<base64>`) under `ADMIN_TOTP_ENCRYPTION_KEY`; the plaintext
  exists only inside the function that verifies a code. A code is accepted
  within ±30 s of the current step and a step is never accepted twice
  (`admin_users.last_totp_step`), so a code seen over someone's shoulder is
  already spent.
- **Enrolment** — a challenge from `admin-login`, a QR code, one code to
  confirm. The challenge is HMAC-SHA256-signed, expires in five minutes, and is
  single-use: the nonce is consumed from a durable bucket, so replaying it does
  nothing.
- **Lockout** — five wrong TOTP codes lock the account for fifteen minutes.
  Five wrong passwords in fifteen minutes block sign-in for thirty minutes,
  counted per account and per address.
- **No shared secret.** The console has no PIN. (The older panel's
  `ADMIN_GRANT_PIN` still exists for the legacy routes while they remain; see
  ADMIN-ACCESS.md.)

## Sessions

- The token is 64 random bytes. The row stores a **bcrypt** hash of it; rows are
  found by a **SHA-256** lookup column that is not a credential. The raw token
  is never written to the database — the `session_token` column exists only to
  be `null`, with a check constraint that says so.
- **Eight hours idle, twenty-four hours absolute.** `admin_touch_session` slides
  the expiry on activity and refuses to push it past the absolute limit.
- **A changed address or country is recorded, not blocked.** Offices and
  carriers share addresses, and a mobile admin's address changes mid-session.
  The session carries `ip_changed` / `country_changed`; the audit trail records
  the new country on sign-in. Blocking would lock out legitimate admins; saying
  nothing would hide the interesting case.
- **Revocation is server-side.** Signing out revokes the row. A cookie dropped
  without revoking would leave a working token for the rest of its life.
- **A second cookie says that a session exists.** `whisper_admin_session_present`
  is set next to the token and removed with it. It is not a credential: `1` is
  its only value, and every request is authorized by the token or refused. It
  exists because `document.cookie` cannot see an httpOnly cookie, and the pages
  still on `/api/admin/*` have to know which credential to send. A script on
  this origin can learn from it that the browser is signed in to the console,
  and nothing more.
- **Role changes revoke sessions.** A downgrade cannot be outlived by a session
  created before it.

## Authorization

Every request passes three checks, in this order:

1. `requireProxy` — the caller is the app's proxy (service-role bearer).
2. `requireSession` — the session token is live and belongs to an active admin.
3. `requireRole` — the role holds the permission this function needs.

A denial at step 3 is written to the audit trail as `denied.<permission>` with
status `blocked`. "Who tried to do what they were not allowed to" is the
question the trail exists to answer.

On the way in, the middleware (`middleware.ts`) does the same for pages:

- `/admin` and everything under it requires a live session. The sign-in page
  is at `/a-d-m-i-n/login`, outside that prefix, so there is no page under
  `/admin` that a signed-out visitor can render.
- A visitor the gate cannot admit is redirected to `/`, never to the sign-in
  page, and no response to an anonymous request names the sign-in address.
  `/admin` still answers with that redirect, so the console's existence is
  visible; what is not advertised is the way in. That is obscurity and is
  counted as such — the password, the authenticator and the budgets are the
  protection.
- The route's permissions are applied, so a role that cannot open a page is
  redirected rather than shown a page of errors.
- The `x-admin-identity` header is **deleted from every incoming request**
  before the middleware sets its own, so a client cannot name itself. The
  layout renders from that header, which is why the identity in the sidebar is
  the server's, not the browser's.
- Admin responses, the sign-in page included, are
  `Cache-Control: private, no-store` and `X-Robots-Tag: noindex, nofollow`.

### CSRF

The proxy requires a custom header (`x-whisper-console: 1`) and, when the
browser sends an `Origin`, that it matches the host. A cross-site form can send
a POST but cannot set a custom header; a cross-site `fetch` that sets one is
stopped by the preflight, which this route never answers with CORS headers.
`SameSite=Lax` is the third layer.

### The allowlist

The proxy forwards only the functions listed in
`app/api/admin/console/[fn]/route.ts`, by method. `admin-verify-session` is
deliberately absent: the browser never needs to ask whether it is signed in.
`tests/admin-console.test.mjs` checks the list against the functions on disk,
so a new function cannot ship without deciding whether a browser may call it.

## Rate limits

Durable, in Postgres (`admin_rate_limit_consume`), so they hold across
instances.

| Budget | Limit | Fails |
| --- | --- | --- |
| `login` (per address) | 5 / 15 min, then a 30-min block | closed |
| `login-email` (per account) | 5 / 15 min, then a 30-min block | closed |
| `api` (per admin) | 100 / min | open |
| `api-ip` (per address) | 120 / min | open |
| `verify` (session checks) | 300 / min | open |
| `ban`, `delete` | 20 / hour | closed |
| `coins`, `reset`, `totp-setup` | 10 / hour | closed |
| `challenge*` | 1 / 15 min (single use) | closed |

"Closed" means that if the limiter itself cannot be reached, the action is
refused: an outage must not become unlimited password guesses.

## What an admin can see, and what nobody can

- **Lists are masked.** `admin-get-users` destructures the email and phone out
  of every row and returns `email_masked` / `phone_masked`. The full values are
  not in the payload at all, so there is nothing to un-hide in the browser.
- **One account in full, once, and it is logged.** `admin-get-user-detail`
  returns the unmasked email and phone and writes `user.viewed` with the admin,
  the role and the address. Every later refresh of that page is `masked=1`, so
  reloading is not a second unlogged look.
- **No message contents, at any role.** The Messages page is row counts. There
  is no function that returns a message body, and the sender-hint columns are
  revoked from `anon` and `authenticated` in the database as well.
- **No image files.** Media is counted from columns. Chat photos are view-once
  and destroyed on first read; feed photos are served by an owner-checked
  route. Building an admin reader for either would be a new capability.
- **Revenue is a separate permission.** An analyst sees how many users there
  are; only `revenue.view` sees what the business earned. The panel is absent
  for other roles, not blurred.

## The audit trail

Every console action writes a row to `admin_actions`: the action, its status
(`success`, `failed`, `blocked`), the admin, the role they held at the time, the
address and user agent, the record and account it touched, and the state before
and after. Denied attempts, lockouts and sign-ins from a new country are rows
too.

- The table has **no client-readable policy**. `admin_actions` is readable only
  through `admin-get-audit-log`, under `audit.view`, which only superadmin
  holds — and there is no delete, no edit and no export. An audit log an admin
  can edit is not an audit log.
- A wrong password against an address that is not an admin is recorded with a
  truncated SHA-256 of the address, so repeated attempts against one account
  are visible without the trail holding the address.

## Removal is reversible

`admin-delete-content` hides a public post and records when, by whom and why.
The row is kept, `admin_purge_deleted_content` clears it after thirty days, and
anyone with `content.delete` can restore it in the meantime. The reason is
required: a removal nobody can explain is a removal nobody can appeal.

## What the console will not do

- Read private messages or view-once images.
- Ban an admin account (deactivate it in Team instead) or an operator account.
- Let anyone but a superadmin review their own badge application. The rule is
  in `admin_review_verification`: a superadmin may approve or reject their own
  application, every other admin is refused, and a self-review is written to the
  audit trail as one. A badge is not an escalation for a role that already
  holds every permission; it is for a moderator, which is why the check is
  narrowed rather than removed.
- Let an admin change their own role, deactivate themselves, or remove the last
  active superadmin.
- Edit or delete the audit trail.
- Move coins without a note, or beyond 1,000,000 per request.
- Show a control to a role that cannot use it. The function refuses either
  way; hiding it is so the screen does not offer something that always fails.
  `tests/admin-console.test.mjs` enforces this per page and per role.

## Tests that cover this

- `node tests/admin-console.test.mjs` — the matrix; that every page has a
  permission; that every role able to open a page can use everything the page
  shows; the proxy allowlist against the functions on disk; the cookie flags;
  that no browser code mentions the session token; that every legacy admin
  handler carries a permission.
- `node tests/security-hardening.test.mjs` — the middleware and CSP contracts.
- `node tests/superadmin-self-review-postgres.test.mjs` — runs the real
  `admin_review_verification` on disposable PostgreSQL: a superadmin may review
  their own application, a moderator, a deactivated superadmin and a legacy
  caller may not, and a self-review is audited as one.
- `node tests/admin-password-reset.test.mjs` — the reset path never logs the
  temporary password, and the allowlists agree.
- `npm run test:sql` — migration-level checks, including that `admin_actions`
  has no write policy.

What none of these can do is sign in: TOTP, the lockouts, the budgets and the
audit writes need a live project. The checklist for that is at the bottom of
`tests/admin-console.test.mjs`.
