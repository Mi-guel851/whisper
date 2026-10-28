# PUSH NOTIFICATIONS INCIDENT — 2026-10-27 → 2026-10-28 (CLOSED)

**Status: CLOSED.** Device delivery confirmed by the product owner on 2026-10-28
("notifications noww fireeeeeeeeeeeeeeeee"). Every layer below was diagnosed with
live evidence, fixed in version control with pinned tests, and repaired on the
Supabase project. This document is the epitaph; `push-delivery-runbook.md` is
the living procedure.

## The chain, and where each link broke

```
event (whisper / chat / friend / feed)
  → trigger writes public.notifications            [broke: 1]
  → deliver_*_push_trigger → pg_net enqueue        [broke: 2, 4]
        → URL from Vault secret                    [broke: 2, 4, 6]
        → dashboard webhook dial (legacy)          [broke: 5]
  → edge function, service-role gated              [broke: 7]
  → FCM v1 messages:send                           [broke: 7]
  → device token in public.device_tokens           [healthy]
```

1. **Repo regression killed every whisper insert.** 202609100007:615 recreated
   `notify_new_whisper_record()` with `new.recipient_id = new.sender_id`;
   `messages` has no `sender_id`, so every insert aborted with 42703 inside the
   AFTER trigger. Proven by rollback-safe probe insert. Fixed: #235 /
   202610270003 (canonical body restored, apply-order pinned).
2. **The config mechanism was never executable on hosted Supabase.**
   `alter database postgres set app.settings.*` dies with 42501 (postgres is
   not superuser); the enqueue silently skipped every push. Fixed: #237 /
   202610270004 (`public.delivery_setting`: Vault first, GUC fallback).
3. **Deployment state invisible; wrong CLI flags in docs.** Fixed: #236
   (runbook + guard test), #238 (`--no-verify-jwt`, `--env-file`).
4. **A poisoned, unreplaceable Vault row.** Legacy `edge_base_url` held an
   unusable host; hosted Vault blocks create (23505), table update (42501),
   and id-based update needed an id every probe batch lost. External advice
   even supplied a misspelled ref. Fixed: #240 / 202610280002 (canonical
   `push_*` names win a preference order; shape guard QUOTES undialable URLs).
5. **A rotted hand-made webhook dialing a dead host.** Dashboard webhook on
   `messages` (form-typed URL, page since moved/hidden) calling
   `notify-new-whisper`, a no-op tombstone since 202609100003. Fixed: #239 /
   202610280001 (catalog-scan drop; runbook §4 forbids recreating).
6. **Platform split-horizon DNS.** Same-second probes: `example.com` → 200,
   own project host → "Couldn't resolve host name". pg_net inside the hosted
   project cannot resolve the project's own public hostname. Worked around:
   #241 / 202610280003 (guard accepts the global edge host
   `<ref>.functions.supabase.co`; delivery moved there by vault update).
   A Supabase support ticket quoting the probe pair remains warranted.
7. **The HTTP 500: FCM secret truncated to `{`.** V8's message for
   `JSON.parse("{")` is exactly the observed SyntaxError; `secrets set
   --env-file` is line-based and the Notepad-saved .env was multi-line (and
   was originally google-services.json — a client config, not a credential).
   Fixed: #242 (labels `FCM_CONFIG_*` with setting name + stored length +
   remedy, never the value; 400 for bad request JSON; 502 for OAuth failure
   and for all-devices-rejected; no 2xx for failed delivery) plus the
   operator fix: secret re-set from the Admin-SDK key collapsed to one line
   (`ConvertTo-Json -Compress` → `.fcm-only.env`).

## Secondary findings left open on purpose

- Auth user `a1a6d6d2-af13-44df-b7d4-5fd47a9db62d` has **no `public.profiles`
  row** (FK violation on a test insert): onboarding profile creation missed
  that account. Separate defect, separate investigation.
- Junk secret names created by the multi-line .env: remove with
  `supabase secrets unset <name>`.
- `profiles.push_notifications = false` silently skips pushes — by design
  (the recipient's own switch); check it before suspecting infrastructure.

## Merges

#235 88c15a9 · #236 0532995 · #237 8b366b4 · #238 83f3999 · #239 71c7fc7 ·
#240 3b9b949 · #241 07c8020 · #242 fcdd8c6

## Verification ledger

Verified live: trigger fires; notifications rows written; enqueue happens;
reader returns clean values; DNS control resolves; edge function reached and
answered; unauthorized callers 401 (gate pinned by test); final device buzz
confirmed by the owner 2026-10-28. Root chain exit 0 after every merge;
regression pins live in tests/whisper-notification-trigger.test.mjs,
tests/push-delivery-runbook.test.mjs, tests/migration-check-constraints.test.mjs
and tests/fcm-config-safety.test.mjs — any future drift in this chain fails
CI before it reaches a phone.
