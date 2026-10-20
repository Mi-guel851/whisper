# Interactive notifications and channels — audit and gap-close

**Status:** done on `arena/9f60503e-whisper`, 2026-10-20.
**Scope:** `whisper-native/` (client + Kotlin patch), `supabase/functions/` (senders).
**Guards:** `whisper-native/tests/notification-ios-parity.test.mjs` (new, 17 tests) plus the
existing `notification-*` / `push-*` suites (145 notification tests, all green).

The notification system turned out to be built already: categories with a
text-input Reply, the outbox, ownership checks on every shade button, per-device
preview privacy, per-device sound channels, cold-start de-duplication, token
rotation and control packets that dismiss a row. This pass did not rebuild any of
that. It audited each behaviour, found four things that were missing or wrong,
and fixed them.

---

## 1. What was actually broken

| # | Problem | Why it mattered |
|---|---------|-----------------|
| 1 | **iOS had no `thread-id`.** Every sender set `aps.alert` + `aps.category` and stopped. | Android stacks a chat into one MessagingStyle row; iOS made one notification per message. A ten-message conversation was ten banners. |
| 2 | **iOS ignored the device's sound choice.** The sound was the literal string `whisper_chime.wav` in all four senders. | Choosing Silence (or any other built-in) silenced Android and did nothing on an iPhone. A user who chose Silence because they were in a meeting still got chimed. |
| 3 | **Calls were not time-sensitive on iOS, and had no collapse id.** | A ringing or missed call sat behind a Focus mode that a call should break through, and a cancelled call could not replace its own alert because the computed collapse key was only used on Android. |
| 4 | **`notify-on-notification` logged 200 characters of its payload.** (`notify-new-feed-post` did the same with the post's preview.) | For a direct message the payload contains the message body, and for a feed post its text. That is the one thing a privacy-first app must not write to a log drain that outlives the conversation. |

Two more, smaller:

- **The two legacy senders** (`notify-new-direct-message`, `notify-friend-request`)
  had no runtime guard against the unified path. They are only reachable through a
  Dashboard "Database Webhook" configured outside the repo — which a migration
  cannot delete — so a leftover webhook doubled every message push. They now ask
  `public.notifications` whether the unified path already recorded that event and
  skip if it did.
- **The feed sender did not read `notification_sounds` at all**, so public
  activity always used the default channel regardless of the device's choice.
- **An iOS friend-request alert carried no buttons.** The unified sender called
  `categoryForRoute(route)` without the notification's metadata, and that
  function (correctly) refuses to attach Accept/Decline to a request from
  nobody. Android was unaffected because `androidPushData` passes the metadata
  itself.

## 2. What changed

| File | Change |
|------|--------|
| `supabase/functions/_shared/pushPayload.ts` | New `iosAlertNode()`, `iosSoundFor()`, `IOS_SOUND_FILES`, `IOS_DEFAULT_SOUND`. One function builds the whole `apns` block: alert, category, thread, interruption level, sound, and the `apns-collapse-id` header. |
| `supabase/functions/_shared/logSafety.ts` (new) | `describeIncoming()` / `incomingLogLine()` — the event's identity (kind, table, row id, type) and nothing else. Pure, no imports. |
| `notify-on-notification` | Logs through `logSafety`; builds `apns` through `iosAlertNode` with the per-device sound, the conversation as `thread-id`, `time-sensitive` for ringing **and** missed calls, and `apns-collapse-id` for a ringing call; passes `enrichedMeta` to `categoryForRoute` so iOS gets the friend-request category. |
| `notify-new-direct-message` | Duplicate guard against the unified path; iOS alert through `iosAlertNode` with the same thread and the device's sound. |
| `notify-friend-request` | Duplicate guard; iOS alert through `iosAlertNode` with the device's sound (a request is not time-sensitive). |
| `notify-new-feed-post` | Logs identity only; reads and applies the device's sound; iOS alert through `iosAlertNode`. |
| `tests/push-preview-privacy.test.mjs` | The "raw text never in a title/alert" assertion now pins the new call site (`iosAlertNode({ title: alert.title, body: alert.body, … })`). |

## 3. Scenario matrix

| # | Scenario | Native (Android) | iOS | Verdict |
|---|----------|------------------|-----|---------|
| 1 | Reply from the shade | text-input action → outbox, 15 s confirm, 3 s nudge | same category, `UNTextInputNotificationAction` | PASS |
| 2 | Mark as read from the shade | ownership-proofed ≤1000-row update + conversation read stamp + dismiss | same path after the app opens | PASS |
| 3 | Mute 8 h | `muted_conversations` upsert; server checks before sending | same | PASS |
| 4 | Answer / Decline a ringing call | `whisper-call`, full-screen intent, `whisper_incoming_calls_v1` | `whisper-call` category, `time-sensitive`, collapse by call id | PASS (iOS ringing UI is Expo's own alert, not CallKit) |
| 5 | Missed call: Call back / View / Mark as read | RPC eligibility gate, refuses while a call is live | category buttons; `time-sensitive`; no collapse (keeps the record) | PASS |
| 6 | Friend request: Accept / Decline | `fallbackCategoryId` derives the category from `data.type` | category now stamped in `aps` too (`categoryForRoute(route, metadata)` — the route alone has no requester, so iOS used to get an alert with no buttons) | PASS — both buttons act through the same ownership-checked path; on iOS a button press opens the app first, which is how Expo foregrounds actions |
| 7 | Preview modes `full` / `sender` / `hidden` | policy applied in Kotlin, works with JS stopped; face withheld under `hidden` | server-side `messageAlertFor` per token; unknown → `sender` | PASS |
| 8 | Sound channels | `<stem>_<sound>_v2` + `<stem>_custom_v<N>`; server routes per device | the chosen `.wav`, or no sound key for Silence | PASS (an imported file cannot play on iOS — it lives in the APK) |
| 9 | Grouping / threading | one MessagingStyle thread per conversation; conversation shortcut + optional bubble | `thread-id` per conversation (new) | PASS |
| 10 | Cold start + duplicate taps | response de-dup ring (200), cold-start replay, response cleared after handling | same | PASS |
| 11 | Cancel / dismiss control packets | handled before the signed-in gate, so a sign-out still clears the tray | FCM data packet, same client code | PASS |
| 12 | Token lifecycle | one prompt per install, `register_device_token_v2`, refresh listener, revoke on sign-out | same | PASS |
| 13 | Double delivery from a legacy webhook | `claim_notification_push` + `notifications_skip_duplicate` + the new sender guard | same | PASS |
| 14 | Log privacy | — | identity-only log line (new) | PASS |

### Platform limits, stated rather than hidden

- **The sender's face as large icon is Android-only.** iOS draws a notification
  from the payload alone; an avatar attachment needs a Notification Service
  Extension, which this managed build does not ship.
- **Custom (imported) sounds are Android-only.** The file lives in the APK's
  private storage and APNs cannot name it, so `custom` falls back to the default
  chime. Falling back to *silence* would be worse: a missed call nobody hears.
- **A ringing call is an Expo notification, not CallKit.** Answering still opens
  the app and joins the call there; the call itself is React Native WebRTC.

## 4. Gates

Run on 2026-10-20 after the changes:

- native `./node_modules/.bin/tsc --noEmit` — clean
- native `npm test` — **684/684** (667 before; 17 new)
- native `npm run glass:coverage` — `(71 routes)`, unchanged
- web `./node_modules/.bin/tsc --noEmit` — clean
- web `npm test` — exit 0
- web `npm run test:sql` — `SQL CHECK PASSED`
