# WHISPER NATIVE — RICH NOTIFICATION IMPLEMENTATION REPORT

Date: 2026-10-08 · Branch: `arena/13bc8450-whisper` · Scope: `whisper-native/` only

This report separates three things: what was **implemented**, what was **verified by running it**, and what **could not be verified here** (no Android SDK, no JDK, no device, no network path to Google Maven). Nothing below is claimed to have passed unless it was run.

---

## 1. Executive Summary

Whisper's Android notifications were already built on the right foundations: data-only FCM pushes (so the app, not Android, draws the buttons), per-type categories, a full-screen call intent, call cancellation, and a sender face in the large-icon slot. This pass closed the gaps that stopped them being a complete messaging experience:

- **Privacy.** There was no preview setting, and OS-level notifications are built natively, so nothing could hide a message on the lock screen. There is now a persisted three-way setting (Full / Sender only / Hidden), defaulting to **Sender only**, enforced by the native notification builder, including while the app is closed.
- **Signed-out devices.** Sign-out left the device token, presented notifications, a stashed call ring and queued replies behind. A signed-out phone could keep showing the previous account's alerts. Sign-out now releases the device, revokes its token for that account while the session still exists, and a native gate stops presenting pushes until someone signs in.
- **Conversations.** A conversation now collapses into one MessagingStyle thread with up to five recent lines, a count, and a burst-suppressed alert, built from the notification already on screen (nothing is stored by Whisper).
- **Actions.** Reply goes through the existing outbox, so an offline reply is held and not discarded, and "sent" is claimed only after the queue confirms it. Mark as read and Mute are owner-checked. Friend requests gained real **Accept / Decline** buttons backed by the existing `acceptRequest` / `declineRequest` functions, after a pending-status check.
- **Read sync.** Opening a chat clears that chat's device notifications; a message for the open chat is no longer announced over its own bubble.
- **Tokens.** Token rotation is re-registered for the signed-in account; the permission prompt is shown automatically once, not on every launch.

What is **not** done, honestly: the native code is syntax-checked but **not compiled**; there is no headless background execution (actions open the app briefly); group summaries, conversation shortcuts and missed-call "Call back" are not implemented; and several of the biggest privacy fixes **require backend changes outside `whisper-native/`**, which were deliberately not made (see §30 and the REQUIRED BACKEND CAPABILITY list).

---

## 2. Existing Notification Architecture (audit)

| Area | Where | Finding |
|---|---|---|
| Push registration | `lib/push.ts`, `lib/session.tsx` | Token registered through `register_device_token_v2` (definer RPC keyed on the token). Legacy RPC and direct-upsert fallbacks retained. |
| Categories | `lib/push.ts` | `whisper-message` (Reply/Mark as read/Mute), `whisper-call` (Answer/Decline). **No friend-request category existed.** |
| Tap handling | `lib/push.ts` `handleNotificationResponse`, `app/_layout.tsx` | Listener + `getLastNotificationResponseAsync` for cold start. Dedup by identifier/action/text. |
| Server payloads | `supabase/functions/_shared/pushPayload.ts`, `notify-*` | Android pushes are **data-only**; `categoryId` stamped for `message` and `call` only. DM pushes carry up to 120 characters of message text. |
| Native rendering | `plugins/withWhisperAndroid.js`, `plugins/withWhisperNotifications.js`, `node_modules/expo-notifications` 57.0.22 | Builder reads `data.categoryId`, uses `tag` as the notification identifier, presents background data-only pushes **without** calling JS. |
| Channels | `lib/push.ts` | Seven channels with stable `_v1` ids. Created at registration. |
| Calls | `components/calls/CallSessionProvider.tsx`, `lib/calls/*` | Mature: ring from push/realtime/cold start, answer/decline intents, cancel, outcome reporting. Left as is. |
| Notifications list | `app/(tabs)/notifications.tsx`, `lib/notifications.ts` | Reads `public.notifications`; marks rows read. |
| Outbox | `lib/outbox.ts` | Durable queue with pending state, reconnect and foreground drains. |
| Sign-out | `lib/session.tsx` | Cleared the auth session and badges only. |
| Settings | `app/settings.tsx` | Server-side per-type switches (`profiles`); no device preview setting. |

Gaps found in the audit that this pass addresses: no preview privacy; no friend-request actions; no token-rotation listener; no device read-sync; no sign-out release; offline replies failed; the permission prompt repeated on every launch; the root navigation accepted unvalidated ids.

---

## 3. Architecture Implemented

```
 Server push (data-only, Android)
        │
 FCM ──► ExpoFirebaseMessagingService (expo-notifications, patched)
        │   ├─ signed-out gate (native, reads policy file)          ← NEW
        │   ├─ categoryId fallback for friend requests              ← NEW
        ▼
 ExpoNotificationBuilder (patched)
        │   ├─ message category → WhisperNotificationPolicy.applyContent   ← NEW
        │   │      redaction by preview mode; MessagingStyle thread
        │   └─ hidden mode → no sender face                          ← NEW
        ▼
 Android shade / lock screen (channel PRIVATE visibility, as before)

 Policy hand-off:  Settings ─► lib/notificationPolicy.ts ─► AsyncStorage
                              └─► filesDir/whisper-notification-policy.json ─► native reads

 Tap / button ─► handleNotificationResponse ─► app/_layout.tsx
                  ├─ call  → CallSessionProvider (unchanged)
                  ├─ message action → routeNotificationAction ─► messageNotificationActions
                  │                    (ownership check → outbox | read | mute)
                  └─ friend action  → routeNotificationAction ─► friendNotificationActions
                                       (resolve own alert → pending check → accept | decline)

 Session boundary: lib/deviceSession.ts — ordered transitions (enter / release)
   sign-in  → outbox account set, presentation gate open, token-refresh listener
   sign-out → gate closed, token revoked (session still valid), tray cleared,
              stashed ring and last tap cleared, badge cleared
```

Modules (new): `lib/notificationPolicyCore.ts` (pure rules), `lib/notificationPolicy.ts` (storage + native mirror), `lib/notificationActionCore.ts` (pure validation), `lib/notificationActionRouter.ts` (the one action router), `lib/friendNotificationActions.ts`, `lib/deviceSession.ts`, `lib/activeConversation.ts`.

---

## 4. Android Notification Channels

Ids are unchanged (they are the server's contract and existing installs depend on them). Each channel now carries a description. Names are unchanged.

| Channel id | Name | Importance | Purpose |
|---|---|---|---|
| `messages_chime_v1` | Messages | HIGH | Direct messages; content follows the preview setting |
| `calls_chime_v1` | Calls | MAX | Incoming and missed calls |
| `friend_requests_chime_v1` | Friend requests | DEFAULT | Requests and acceptances |
| `whispers_chime_v1` | Whispers | HIGH | Anonymous whispers |
| `feed_chime_v1` | Feed activity | DEFAULT | Replies, reactions, reposts |
| `coins_chime_v1` | Coin activity | DEFAULT | Coins |
| `general_chime_v1` | General | DEFAULT | Announcements / other |

Android fixes a channel's sound and importance at creation; users can override both. Those are Android rules, not something the app can change after release, so the Settings screen says so. There is no separate "System" channel: `general_chime_v1` serves that role, and adding one would change behaviour for existing users without a clear benefit.

---

## 5. Message Notifications

- The push already carries the sender's anonymous handle as the title and the message text as the body. The native builder now shows, by preview mode:
  - **Full:** `Mike` / `Hey, are you coming?`
  - **Sender only (default):** `Mike` / `New message`
  - **Hidden:** `Whisper` / `New message`, with no sender face.
- Image and voice messages arrive from the server as `📷 Sent you a photo` / `🎙️ Sent you a voice note` strings. Those are server-authored text (see §30).

---

## 6. Message Preview Privacy

- Setting: **Settings → Message previews**, three options, default **Sender only**. Persisted in AsyncStorage and mirrored to `filesDir/whisper-notification-policy.json` (async write, logged on failure, never thrown).
- Enforcement is **native**: data-only pushes are presented by expo-notifications without JavaScript, so the redaction lives in `WhisperNotificationPolicy.applyContent`. An unknown or unreadable policy falls back to Sender only, never Full.
- The Kotlin and TypeScript rules share their constants; `tests/notification-policy.test.mjs` pins them.
- Message text is never written to the file or to any Whisper-owned store.
- **Limitation:** the server still sends the text in the push (see §30). The device hides it on screen, but Google's transport carries it. Honest privacy requires the backend change.

---

## 7. Conversation Grouping

- Each conversation posts under its conversation id as the tag, so a new message **replaces** that conversation's notification rather than adding one (stable identity).
- Within the active notification, up to five recent lines are kept as a MessagingStyle thread, read back from the notification itself. Whisper stores nothing; dismissing the notification ends the thread.
- A count is shown via the notification number.
- A burst of messages (within 3 seconds) alerts once; the rest update quietly.
- Not implemented: a cross-conversation summary ("5 messages from 3 conversations") — this needs a group-summary notification (see §28).

---

## 8. Inline Reply

- Reply uses expo-notifications' text-input category action (Android `RemoteInput`), unchanged in shape.
- The reply is validated (trimmed, control characters stripped, 2000-character limit), **enqueued in the outbox** under an id generated once per tap, and the outbox is kicked.
- The result is reported only when the outbox confirms it: **"Reply sent."** after the entry leaves the queue without refusal; **"Reply saved…"** if still pending after 15 seconds (re-kicked every 3 seconds while queued); a refusal reports the reason and opens the chat so the user can retype.
- The conversation's device notifications are cleared on confirmed send.
- Runs in the app's JavaScript after the app is brought forward (see §16 for background limits).

---

## 9. Mark as Read

- Verifies ownership of the conversation (the participant's read-stamp column is the proof), marks only the other person's unread messages read, stamps the conversation's own read time (the same two writes the thread makes, so the inbox and the thread agree), marks the alert read **scoped to the owner**, then clears the device notifications.
- Idempotent: a repeat finds nothing unread.
- Offline: reported honestly ("You're offline. Nothing was changed"). It is **not** queued (see §18).

---

## 10. Deep Linking

- Taps keep the existing destinations (`/conversation`, `/whisper-detail`, `/friends`, `/coins`, `/discover`, `/public-feed`, `/profile`, `/notifications`).
- New: ids from a payload are validated (UUID shape) before becoming a route parameter. A malformed id opens nothing rather than the wrong screen.
- **Changed (round 4):** the 260 ms timer before navigation is gone. It was too short for a cold start (the push was silently dropped) and too long for a warm tap (a quarter-second of nothing under the finger). `app/_layout.tsx` now reads `useRootNavigationState()`, navigates immediately when the container is already mounted, and otherwise parks the intent in a ref that an effect releases on the first ready render.

---

## 11. Friend / Social Notifications

- **Friend requests:** Accept / Decline / View (default tap opens Friends). Accept and Decline are registered as real categories (`whisper-friend-request`).
  - The request is resolved through the signed-in user's **own** `friend_request` alert (`source_id`), then checked to still be `pending` and addressed to this user. Otherwise: "This friend request is no longer available." or "You're already friends."
  - Decline is only reported as done when the request was actually pending.
  - A transport failure leaves the alert in place and says so.
- **The categoryId fallback is native:** the server stamps no category for friend requests, so the Kotlin policy attaches it when `type == friend_request` **and** the push names a sender. The "Friend Request Accepted!" notice names only the receiver and gets no buttons.
- **Comments, replies, reactions, reposts, mentions, verification, payments:** unchanged copy and routing from the server; they open their destination on tap. No new native actions were added for them.

---

## 12. Incoming Call Notifications

Unchanged in behaviour. Existing: `whisper-call` category (Answer / Decline), full-screen call intent (patched), `CATEGORY_CALL`, cancellation by FCM data (`action=cancel`), and the `CallSessionProvider` ring. Not re-verified on a device.

---

## 13. Answer / Decline

Unchanged. Answer and Decline from the shade flow into `CallSessionProvider` with the intent replayed after the ring is up. The engine's `answering` guard and `cancelRing` handle a caller who cancels at the same moment as Answer. The existing logic was not modified; a race test on hardware is still required (§26).

---

## 14. Missed Calls

**Not implemented.** The server records missed calls as `type = message` with a title the inbox filters for, so they currently receive the message category (Reply / Mark as read / Mute), not "Call back". Fixing this needs a distinct server type and route — a REQUIRED BACKEND CAPABILITY. Duplicate suppression for missed calls is not changed.

---

## 15. Push Token Management

- **Refresh:** `Notifications.addPushTokenListener` re-registers a rotated token for the signed-in account (new `watchPushTokenRefresh`). Previously a rotated token stayed unregistered until a cold start.
- **Logout:** this device's token row is deleted for that account (`device_tokens_delete_own` RLS policy, which the backend migration says exists for this purpose). Performed **before** the auth session is cleared. Offline, it cannot succeed; the native signed-out gate then keeps the device silent until the next sign-in re-registers the token.
- **Multi-device:** one row per token, reassigned to whoever signs in on that device; each device is independent.
- **Permission:** the system prompt is shown automatically once per install, then only when the user asks (Settings switch, or Resync).

---

## 16. Background Handling

- **Presentation** in background is native and works while the app is closed (data-only pushes are built by expo-notifications). The redaction and signed-out gate apply there.
- **Actions** run in JavaScript. Every button uses `opensAppToForeground: true`, so Reply, Mark as read, Mute, Accept and Decline bring Whisper forward briefly and the action runs there. **No headless background task is registered**: `expo-task-manager` is not a dependency, and adding a headless JS path cannot be verified here. This is a known limitation, and the reason "Mark as read" still opens the app.

---

## 17. Cold Start Handling

- Taps and button presses that launch the app are delivered through `getLastNotificationResponseAsync` once the session is restored (the listener is attached only with a user). Actions wait for a session; they never run without one.
- The launch splash is unchanged and is not re-shown for notification navigation.

---

## 18. Offline Handling

- **Reply:** queued in the outbox, held across restarts, sent on reconnect. Shown as pending in the thread. Duplicate protection: the entry id is generated once per tap and is the client identity in the queue. **Gap:** the server has no client-message-id, so an ambiguous network failure after the server commits could still duplicate (the outbox has the same gap today; see §30).
- **Mark as read / Mute / Accept / Decline:** not queued. They report "You're offline. Nothing was changed; try again…". Acceptable because each is idempotent and re-doable; a queue is a follow-up.
- **Queued messages across accounts:** entries are kept, and only the account that wrote them can send them (`setOutboxAccount`). Another account's session never sends them, and they are not dropped as refusals. This is a deliberate choice: the user's unsent text is not deleted at sign-out.

---

## 19. Multi-Device Handling

- Read state is server-side and per-user. Reading on device A does **not** dismiss device B's notification until B next reads the thread or refreshes. **Gap:** no server-driven dismissal across devices (a silent data push, as the call cancel already does, would fix it — §30).
- Displaying a notification never marks anything read on the server.

---

## 20. Notification Security

- **Ownership:** every conversation action checks both participants under the live session before acting. Friend actions require the alert to be the user's own and the request to be addressed to the user. Mark-read on an alert is owner-scoped.
- **Ids:** validated for shape; never treated as authorization. RLS remains authoritative.
- **Session:** actions take the session's current user at execution time, never the payload's.
- **Secrets scan** of `whisper-native/` (excluding `node_modules` and `android`): no service-role key, Paystack secret, FCM service account or private key is present. Matches are guard logic (`plugins/withWhisperAndroid.js`, `scripts/*`), documentation, and test fixtures only.
- **Payload contents:** **not minimal** today — the DM push carries message text (§30).
- **Third-party exposure (finding, not changed):** the avatar URL `api.dicebear.com/…?seed=<user UUID>` sends the raw internal user id to a third-party service on every render and every notification (`lib/identity.ts`, mirrored in `_shared/pushPayload.ts`). Changing it would change every face in the product, so it needs a product decision and a shared hash on both sides.

---

## 21. Android Version Compatibility

- minSdk 24 (Android 7.0). `activeNotifications` (API 23+) and `MessagingStyle` extraction are within range.
- Android 13+ `POST_NOTIFICATIONS`: declared; requested as described in §15.
- Android 14+ `USE_FULL_SCREEN_INTENT`: the platform restricts full-screen intents to calling and alarm apps, and can deny the permission by default; the user can grant it in system settings. The app declares the permission but does not check its state and does not route the user to grant it, so call full-screen presentation may fall back to a heads-up notification on those devices. Not verified on a device.
- Features that need a specific Android version and have no fallback: none introduced; the MessagingStyle thread is available on every API this app supports.

---

## 22. OEM Compatibility

**Not tested — no device available.** Expected differences to verify on each: lock-screen redaction behaviour and "Notification hidden" rendering; heads-up eligibility; full-screen call permission; battery optimisation delaying data-only pushes (already surfaced in Settings). Samsung, Pixel, Xiaomi/Redmi, Tecno, Infinix, itel, Oppo and Vivo: **DEVICE TEST NOT AVAILABLE**.

---

## 23. Performance Impact

- Policy read: one small JSON file per notification built (`filesDir`), plus one write per Settings change or launch.
- Thread read: `activeNotifications` lookup per message (cheap; bounded to the active set).
- Outbox: unchanged persistence model; a 3-second nudge runs only while a reply is actively waiting (max 15 s).
- Session: transitions are serialized and cheap; the token revocation is one delete.
- Notification avatar download is still awaited before posting (unchanged), with no timeout added: a slow avatar can delay a notification.
- **Not measured** on a device (startup, chat or memory impact). Treated as unverified.

---

## 24. Files Changed

Modified (`whisper-native/`):
`app/_layout.tsx`, `app/conversation.tsx`, `app/settings.tsx`, `lib/messageNotificationActions.ts` (rewritten), `lib/notifications.ts`, `lib/outbox.ts`, `lib/push.ts` (rewritten), `lib/session.tsx`, `plugins/withWhisperNotifications.js`, `tests/notification-actions.test.mjs` (one contract updated: replies now go through the outbox and the router).

New (`whisper-native/`):
`lib/activeConversation.ts`, `lib/deviceSession.ts`, `lib/friendNotificationActions.ts`, `lib/notificationActionCore.ts`, `lib/notificationActionRouter.ts`, `lib/notificationPolicy.ts`, `lib/notificationPolicyCore.ts`, `tests/notification-action-core.test.mjs`, `tests/notification-flow.test.mjs`, `tests/notification-policy.test.mjs`, `docs/NOTIFICATIONS-IMPLEMENTATION-2026-10-08.md` (this file).

Generated and removed after use: `whisper-native/android/` (prebuild validation; gitignored).
Modified inside `node_modules/expo-notifications` (not version-controlled; applied by the plugin at prebuild): three patched Kotlin files and one new file `expo/modules/notifications/whisper/WhisperNotificationPolicy.kt`.

**Not modified:** anything under `/app`, `/components`, `/lib` (web), `/public`, `/supabase`, web configuration, web tests, or web styles. `package.json` and `package-lock.json` are unchanged.

---

## 25. Tests Run

Commands, with results:

| Command | Result |
|---|---|
| `npx tsc --noEmit` (whisper-native) | **Pass** (exit 0), run after every TypeScript change |
| `npm test` (`node --experimental-strip-types --test tests/*.test.mjs`) | **Pass: 245 / 245** (baseline before this work: 210 / 210; 35 new) |
| `npx expo prebuild --platform android --no-install` | **Pass** (exit 0), run twice including against the final plugin. Only the expected missing-`EXPO_PUBLIC_*` warnings. Confirms the plugin applies the patches to the installed expo-notifications and writes the policy module. |
| Kotlin syntax, tree-sitter Kotlin grammar (run outside the repo) | **Pass** for the three patched expo files and the policy module. The same checker reports an error on a deliberately broken control file, so it does detect syntax errors. |
| Patch idempotence and moved-anchor failure | Covered in `tests/notification-policy.test.mjs` (in the 245). |

Per-test coverage highlights: policy rules per mode, fail-safe defaults, Kotlin/TypeScript constant parity, category id parity with the app, patch anchors and idempotence against the real installed sources, ordering and ownership contracts for sign-out, outbox gating, replies, friend actions and the token listener, active-conversation stack semantics, and identifier validation.

---

## 26. Tests Passed

Everything in §25 that is marked Pass. In particular the 245 Node tests pass, and `tsc` is clean.

---

## 27. Tests Not Available

- **Kotlin compilation and Gradle build** — no JDK, no Android SDK, and `maven.google.com` is not on the sandbox's allowed hosts. The Kotlin is **syntax-checked only**. Types and AndroidX APIs (`NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification`, `Person.Builder`, `StatusBarNotification.tag`) are believed correct but **unverified by a compiler**.
- **Release build, R8, APK verification** — not run (`npm run verify:apk` needs a built APK).
- **Lint** — `whisper-native` has no lint script; the root ESLint config targets the web app and was not applied to native code.
- **Device tests** — **DEVICE TEST NOT AVAILABLE**.
- **Backend / end-to-end push delivery** — no FCM project credentials and no running Supabase; the server contract was read, not exercised.

---

## 28. Known Limitations

1. Native code not compiled (§27). A compile error would break the Android build; the first build must be run and the patches checked.
2. Actions open the app (no headless background execution).
3. No cross-conversation group summary; no conversation shortcuts (Conversation space); no per-person avatar on the MessagingStyle `Person`.
4. Missed-call "Call back" not implemented (server type).
5. Full-screen intent permission on Android 14+ not checked or requested.
6. Offline mark-read / mute / accept / decline are not queued.
7. Reply duplicates are possible after an ambiguous network failure (no client message id on the server).
8. Read state does not propagate to other devices' notifications until they refresh.
9. ~~The 260 ms navigation delay remains~~ — replaced by a readiness gate on `useRootNavigationState()` (see §150). The splash's own 260 ms hand-off is a fade, not a wait, and is unchanged.
10. Avatars are awaited before posting; no timeout.
11. Channel sound and importance cannot be changed after creation; calls use the chime, not a ringtone.
12. Mentions, verification and payment notifications keep their server copy and generic routing; no new handling.
13. The in-app notifications list is not previewed by the privacy setting (the setting governs OS notifications).
14. Badge: the app icon count is not set explicitly; Android derives it from active notifications.
15. The DM push still contains message text (§30).

---

## 29. Required Manual Device Testing

Each needs real hardware (see §22). Minimum matrix before release:

- Message: Full / Sender only / Hidden on the lock screen and in the shade, app closed and backgrounded; avatar hidden in Hidden.
- Burst of 5 messages in one chat: one thread, count, one alert.
- Reply from the shade: online (sent confirmation), offline then reconnected (queued → sent), refused (reason shown, chat opens).
- Mark as read from the shade; open the chat and confirm its notification clears.
- Friend request: Accept, Decline, double tap, already-accepted, request deleted by the sender.
- Sign out with an unsent reply queued; sign in as another account; confirm nothing from the first account is shown or sent.
- Sign out offline; confirm the device stays silent for the old account.
- Token rotation (force a reinstall/`clear data` with the old token still registered).
- Incoming call: Answer and Decline from the shade, app closed, app backgrounded, caller cancelling at the same moment.
- Permission denied on Android 13+, then Settings → Resync (prompt shown again only on request).
- Android 14+ full-screen intent permission state.
- Samsung, Pixel, Xiaomi/Redmi, Tecno, Infinix, itel, Oppo, Vivo: lock-screen and heads-up behaviour.

---

## 30. Production Readiness

**Not production-ready yet.** It is a sound, well-tested TypeScript and config-plugin layer with a native layer that is syntax-checked and prebuild-verified but not compiled or run on a phone.

Blocking before release:
1. Gradle build and Kotlin compile of the patched expo-notifications files (§27).
2. Device verification of §29.

Required backend changes (outside `whisper-native/`, **not made**, because they live in the shared backend and the scope is native-only). These are the REQUIRED BACKEND CAPABILITY items:

1. **Stop sending message text for receivers who chose a non-full preview.** The preference is device-local today, so the server cannot honour it. Either register a per-device `preview_mode` through `register_device_token_v2` and omit content for non-full devices, or send a generic body and let the device fetch content under its own session. Until then, the privacy setting protects the screen, not the transport.
2. **Stamp `categoryId: "whisper-friend-request"`** on friend-request pushes (`categoryForRoute` in `_shared/pushPayload.ts`). The native fallback works without it, but the server should be authoritative.
3. **Distinguish missed calls**: a `missed_call` type/route with a "Call back" action, instead of a `message`.
4. **Remove emoji from server-authored strings** (`📷`, `🎙️`, `💬`, `🤝`, `✨`) — the spec forbids emoji in UI; these are sent as notification text.
5. **Avatar seed**: stop sending the raw user UUID to DiceBear (hash it, identically on server and in `lib/identity.ts`). This changes every avatar, so it is a product decision.
6. **Cross-device dismissal**: a silent data push on read (as the call cancel does) so other devices clear the same alert.
7. **Client message id** on `direct_messages` inserts, so retries after ambiguous failures are idempotent.
8. **Group summary key** for multi-conversation grouping, if the team wants "5 messages from 3 conversations".
9. Optional: put `source_id` (the friend request id) in friend-request push data, to avoid the device's alert lookup.

Native follow-ups: headless notification task (needs `expo-task-manager`) for no-UI actions; Android 14+ full-screen permission check; navigation-ready queue; avatar download timeout; Conversation shortcuts.
