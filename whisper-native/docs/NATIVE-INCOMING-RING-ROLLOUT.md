# Native incoming ringing, 1.3.1 / Android build 17

Incoming ringing now has a short-lived native `phoneCall` foreground service,
independent of React/JavaScript startup. Both FCM and realtime-generated local
notifications use it. The service promotes the actual high-importance CallStyle
notification (not a silent foreground copy), immediately, retaining its
full-screen intent and Answer/Decline actions. The incoming-call channel owns
the system-ringtone sound and vibration; this avoids the service hiding the
heads-up alert or playing a second ringtone over it. Ordinary message sounds
and sender-avatar rendering remain separate.

The service removes its foreground notification on answer, decline, dismissal,
sign-out or expiry. It never starts a microphone and never restarts itself after
process death. The original deadline is capped at 30 seconds and duplicates do
not extend it. Persistent, bounded cancellation tombstones prevent a
queued/delayed copy from restarting an ended call. The JS cold-start sweep checks
that same native record, while explicit notification actions can still bootstrap
their server-verified call action.

The final builder forces the incoming-call channel after Expo fallbacks.
Explicit channel blocking/silence, app notification blocking, ring volume,
silent/vibrate modes and DND remain respected. DND is conservatively silent
unless the device already allows this channel to bypass it. We do not request
or grant a new DND bypass. If Android denies foreground-service startup, the
existing insistent notification is retained as a fallback; fallback ringing
still requires device validation. A denied full-screen permission means the OS
can use the call banner instead of opening the full-screen activity.

Decline no longer opens the app. Its native handler uses the existing scoped
installation lease to invoke `decline_installation_call`; it does not store an
account JWT or add a credential to the push payload. The RPC can only decline
a current ringing call whose callee owns the enrolled Android installation.
Concurrent answers/terminal states cannot be overwritten. The call notification
row is marked read and the existing cancellation sender clears other devices.
Existing Expo/headless handling remains available if native networking fails.

## Deployment

1. Apply `supabase/migrations/202611070001_native_incoming_call_decline.sql`
   after the existing push-installation and delivery-receipt migrations. Use
   the normal migration process (`supabase db push`) or run this file in the
   Supabase SQL editor. No new Edge Function is introduced. The existing
   `notify-on-notification` function must already be deployed and working.
2. Merge PR #288, clean prebuild and run the normal EAS APK build with cache
   cleared. This is native code: an OTA update is insufficient.
3. Check the EAS artifact reports **1.3.1 / versionCode 17** and the post-build
   verifier finds renderer revision 11 plus the ringing service in DEX and the
   manifest. Install the APK over the existing app to preserve settings/data.
4. Open/sign in once to register the scoped installation. Allow notifications
   and, where wanted, full-screen incoming calls in Android settings.

## Required Android 16 device checks

Use two accounts/devices. Place fresh calls with Whisper foregrounded,
backgrounded on another app, and on the locked screen. Confirm a call banner
or permitted full-screen UI, Answer/Decline, repeating phone ringtone and
repeating vibration. The actual alert must use Incoming calls, not General.

Verify Answer, Decline (without opening Whisper), caller cancellation, timeout,
sign-out, and reopening after each terminal event. No ringtone, vibration or
incoming UI may remain. Repeat an invitation/control delivery race: a cancelled
call must not restart. Verify another call can ring after the previous one ends.

Check silent mode, vibrate mode, zero ring volume, DND, blocked notification
channel and revoked full-screen permission. Confirm DM chosen sounds and the
sender portrait/Whisper badge separately. Check both an upgrade install and,
if available on a spare test device, a fresh install.

The local integration tests verify plugin upgrades, generated wiring and
idempotence against installed Expo sources. They do not prove physical sound,
OEM banner appearance or background-service permission behavior. A successful
EAS/Gradle compile and the device checks above are required before claiming the
ringing defect is resolved on Android 16.
