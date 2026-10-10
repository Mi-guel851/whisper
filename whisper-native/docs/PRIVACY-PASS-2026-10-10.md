# Notification privacy pass (P0), 2026-10-10

This addendum covers only the P0 item: the message text in direct-message
push payloads. The rest of the hardening list (Android compilation, missed-call
type, message idempotency, offline action semantics, headless actions,
full-screen permissions) is **not** done in this pass. See "Still open".

## The problem

Before this pass, a message push carried up to 120 characters of the message
on every device. That was true for an Android phone set to Hidden, and for an
iOS alert. The lock-screen setting in the app only controls what the device
shows after receiving the push. It cannot remove text that is already in the
FCM payload.

## What changed

| File | Change |
| --- | --- |
| `supabase/migrations/202610100001_device_message_preview.sql` | Adds `device_tokens.message_preview` (`full`/`sender`/`hidden`, default `sender`, CHECK constraint). Adds `set_device_message_preview(token, mode)`, a definer RPC that changes only the caller's own row. `register_device_token` and `register_device_token_v2` reset the mode to `sender` when a token changes owner, and keep it for the same owner. |
| `supabase/functions/_shared/messagePreview.ts` (new, pure) | `parsePreviewMode` (anything unknown is `sender`), `messageAlertFor` (the only place that decides title, body and face), `previewModesByToken` (per-token lookup, safe fallback on error). |
| `supabase/functions/notify-new-direct-message/index.ts` | Reads the mode per receiving token. The text goes only into a Full payload. Android data and the iOS alert use the same result. |
| `supabase/functions/notify-on-notification/index.ts` | Same rule for `route === "message"` only. Friend, call and feed routes are unchanged. Strips `sender_avatar` from the data bundle whenever the face is withheld. |
| `whisper-native/lib/push.ts` | `syncDeviceMessagePreview()` writes the stored mode to this device's token. It runs after every successful registration path. |
| `whisper-native/app/settings.tsx` | Changing the mode also syncs it. If the sync fails, the toast says the change is saved on the phone and reaches the server later. |
| `tests/push-preview-privacy.test.mjs` (whisper-native) | 22 tests. The pure rule is run directly. Migration and senders are checked against source. |

## Payload examples (Android data bundle, `message` route)

Sender `DarkWolf.4821`, message text `meet me at the old bridge at nine`.

Full:
```
title: "DarkWolf.4821"   body: "meet me at the old bridge at nine"   image: <face URL>
```

Sender only (DEFAULT, also used for missing, stale or unknown values):
```
title: "DarkWolf.4821"   body: "New message"   image: <face URL>
```

Hidden:
```
title: "Whisper"   body: "New message"   (no image, no sender_avatar)
```

The `extra` keys (`conversationId`, `messageId`, `senderId`, `notificationId`)
are identifiers. They contain no message text.

## Behaviour on each path

- **Missing or stale preference:** the token row has no stored mode, or the
  column does not exist yet on an unmigrated project, or the read fails. In
  every case the push uses the generic payload.
- **Multiple devices:** the mode is stored per token row. Each device gets its
  own payload. Setting the mode on one phone does not change another.
- **Sign-out:** the existing device-session release deletes this device's token
  row, so its mode goes with it.
- **Account switch:** the new owner's registration resets the mode to `sender`.
  The client then re-syncs the mode the user chose on this phone.
- **Failed sync:** if the RPC fails (for example, offline), the server keeps the
  previous mode until the next successful registration. **This is a real gap.**
  If the user moved from Full to Hidden while offline, the server may still send
  Full payloads until the phone reconnects. The toast says so, but it does not
  stop a push that is already in flight.
- **Logging:** the message text is passed only as `messageText` to
  `messageAlertFor`. A test checks that log lines do not reference it.

## Behaviour change to know about

The Capacitor shell registers through the same RPC with `client_kind =
'capacitor'`. It has no preview setting, so its message pushes now default to
the generic payload (`New message`). Its notification shade no longer shows
message words unless a Full mode is set for that token. This is the
privacy-first default. It is a product decision, and it is flagged here
because the web app is read-only in this task.

## Verification

- `tsc --noEmit` (whisper-native): exit 0.
- `npm test` (whisper-native): 266 pass, 0 fail (includes the 22 new privacy tests).
- Root `tests/notification-payload.test.mjs` and `tests/notification-targeting.test.mjs`: pass.
- `supabase/migrations/202610100001_device_message_preview.sql`: parsed as
  PostgreSQL (`pglast`, 14 top-level statements). **Not applied to a database.**
- The three edited Edge Function files: transpiled with TypeScript, no
  diagnostics. **Not run in Deno, not deployed, not called against a database.**

## Not verified

- Applying the migration to a real Supabase project.
- Deploying the Edge Functions and sending a real push to a real device.
- What a lock screen or heads-up notification shows on a device, for each mode.
- Android compilation (see the report): no JDK or Android SDK here, and the
  Gradle and Maven hosts are not reachable from this sandbox.

## Still open (P0 and above)

- **Web/Next.js sender still sends text.** `app/api/send-push/route.ts` is in the
  read-only web app. Until it is changed, pushes sent through it can still carry
  message text regardless of preview mode. Needs the same rule.
- **Avatar seed exposes the raw user id.** `api.dicebear.com/...?seed=<user UUID>`
  is generated by both the app and the server. Changing it is a product decision
  and is out of scope for this pass, per the brief.
- **Server-written emoji in text** (`📷`, `🎙️`, `💬`) is unchanged.
- **Failed-sync gap** described above. A fix needs a server-side default that
  does not depend on the client, or a retry queue that the device can always
  reach. Not implemented.
- **P1–P2 items** from the brief (missed-call type, idempotency, offline action
  semantics, headless actions, full-screen permission checks, Android build) are
  not addressed in this pass.
