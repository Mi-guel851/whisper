# Login agreement and four-per-week social reminders

## Behaviour

### Before you whisper

- Owned by an authenticated root TermsGate on both platforms, not by web dashboard navigation or a native runtime flag.
- The accepted marker is scoped to the account and Supabase login `session_id`. It survives web reloads/new tabs and native process restarts. Refreshing a token or moving between screens does not create a new login. Signing out and signing in again, or changing accounts, does.
- The marker is written only after explicit acceptance and a successful `profiles.terms_accepted = true` write. Failed writes show a retryable error and do not dismiss the agreement. Stale login callbacks cannot accept/dismiss a different login's agreement.
- No periodic profile polling re-arms the popup mid-login. The profile acceptance column and server authentication/authorization remain intact.
- Browser localStorage / native AsyncStorage hold only a login identifier, never credentials. If marker storage is disabled, acceptance still lasts for the current runtime; durability across process death cannot be guaranteed without working storage. Existing installations without the new marker are asked once to establish it.

### Follow Whisper

- One server-side quota per account across web, native, tabs and devices: four opportunities per Monday–Sunday UTC calendar week. Signing in again, refreshing, reopening, or clearing local storage cannot reset it.
- Each quarter of the week (42 hours) gets one randomized due time, persisted for that week. There is no random coin flip that silently discards a reminder, and opening all social links no longer permanently silences the schedule.
- An overdue slot stays eligible until the next eligible foreground opportunity during that week. A six-hour minimum gap prevents catch-up spam, including across the week boundary. The quota resets at the next UTC week, not on login.
- Both clients wait 4.5 seconds on an eligible foreground surface before asking the server for an atomic claim. Background/auth/public-send/chat/ban surfaces, terms, announcements and active calls do not start a claim. Claims are serialized per account so concurrent clients cannot double-claim a due slot.
- The foreground-only runner schedules the next check from the server response (at most hourly), and retries failed requests after five minutes. Missing migration/offline failures never fall back to the previous every-login popup.
- A user must actually use an eligible connected screen often enough to receive all four opportunities. No UI can display an in-app popup while the app is closed. Counted opportunities are atomic delivery claims; a process/network interruption after the server commits a claim can prevent that claim from reaching a rendered frame. This is not a guarantee of four observable impressions under every interruption.
- Opened-link checks are decorative, account-scoped local data. The UI no longer promises that tapping a social tile will stop reminders.

## Deployment order / classification

1. Apply `supabase/migrations/202612220001_prompt_weekly_cadence.sql` to the existing Supabase project using the normal reviewed migration process.
2. Deploy web and release the native JS/assets update to a compatible installed runtime.

**Requires backend migration + OTA-compatible client changes. No new APK, native module, permission, app identity, signing or EAS project change.** No new environment variables or service credentials are needed. The authenticated-only SECURITY DEFINER RPC derives the caller from `auth.uid()`. Clients have no direct table access and cannot reset their own quota or choose another user id. The migration is idempotent and keeps one row per user, not an unbounded impression history.

The migration has been exercised against a local PostgreSQL instance only; production database changes and OTA/web publication have not been performed. Older client versions keep their old local cadence until upgraded.

## Validation

- `npm run test:prompt-cadence`: 14 shared scheduler/login-store/PostgreSQL tests (also in root `npm test`). PostgreSQL tests execute the real migration twice and cover slot ranges, UTC timezone independence, four deliveries/fifth refusal, quiet-period enforcement, concurrent claims, week rollover, account isolation, anonymous denial and direct-table denial.
- Native `tests/login-terms-lifecycle.test.cjs`: four real web/native component lifecycle tests (platform dependencies mocked), covering restored logins, navigation, token refresh, new login, account switches, stale callbacks, calls, failed agreement writes and changed login identities.
- Root `npm test`: passed on a sequential rerun. An initial resource-contended parallel run failed two unrelated animated-emoji timing budgets; no thresholds or emoji production code were changed.
- Native `npm test`: 1,766 passed, zero failures/skips.
- Web/native TypeScript checks, web production build and Android Expo export passed.
- Root lint: zero errors, 109 repository warnings. Changed production web/shared files pass targeted lint without warnings.

No physical-device or real-browser session/visibility tests were executed. Before release, verify login → accept → refresh/restart → logout → login on both clients; apply the migration in staging and confirm foreground/call/announcement deferral and shared weekly quota across a web and native login. Android JS export is not an APK build or proof of device behaviour.
