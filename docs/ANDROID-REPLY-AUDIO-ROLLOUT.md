# Android replies, audio routing and notification delivery

Apply both 202611220001_membership_chat_styles.sql and
202611220002_reply_and_missed_call_delivery.sql before releasing these clients.
Build/install the new 1.3.7 production APK (Android version code 21) after merging PR #344. The appVersion runtime policy isolates it from 1.3.6 binaries. Native services,
notification response handling, caret measurement and proximity support cannot
be added through an OTA. No additional Expo task-manager dependency is needed.

Inline Reply starts a bounded, 30-second Headless JS foreground worker without
opening an Activity, with a native 40-second startup/service cleanup limit. It uses the stored signed-in session, normal message RLS
and durable outbox. Android intent redelivery reuses a stable client ID. Offline
replies remain queued for a subsequent outbox drain; the app reports queued or
failed results without claiming delivery. Sign-out prevents the worker sending
under an absent session.

Call routing coordinates Telecom with AudioManager and restores automatic
headset/proximity handling. Voice-note proximity runs only while playing,
ignores external audio devices, and releases its sensor/screen lock on pause,
background, unmount or call takeover. Speaker mode respects the user's call
volume; it does not force maximum volume.

The database creates missed-call alerts for unanswered caller cancellations,
missed and expired calls. It does not classify answered or declined calls as
missed. Feed replies use the canonical server trigger and link to the root post;
notification opt-outs and blocks still apply.

Device verification before distribution:

- Reply from the shade with the app foregrounded, backgrounded and process-dead;
  confirm no Activity opens, one message appears, and offline text stays queued.
- Make/answer a call, toggle speaker both ways, use hardware volume keys, plug
  and unplug a headset, and move the phone to/from the ear. End the call and
  confirm normal screen/audio behavior returns.
- Play/pause a voice note, test ear routing and headset attachment, then start a
  call while it is playing. Confirm voice playback stops and cannot override
  the call's audio route.
- Cancel an unanswered ringing call; confirm one missed-call row on the callee.
  Confirm answered/declined calls do not create missed-call alerts.
- Reply to a feed post on another account; confirm the alert opens that post.
- Tap quoted/pinned messages, check the temporary target paint, and inspect the
  analytics icon in a dark theme.

Android controls bubble bounds. The app requests a tall 640dp expanded window;
the OS may shrink it for the keyboard or small screens. Bubble permission remains
user-controlled. Warm navigation reuses the chat; a killed process still has to
initialize its runtime/session. FCM delivery does not need a permanent JS socket,
but force-stop, disabled notifications, no network or OEM restrictions can prevent
delivery. An APK/device smoke test is still necessary: JS bundling and host tests
do not prove physical loudspeaker or proximity behavior.
