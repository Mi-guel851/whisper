# Native voice-note startup

The composer uses one tap to start, followed by explicit stop/review/send controls.

Two setup races could make this flow appear unresponsive:

1. The media scope invalidated pending microphone setup on every background
   event, including a temporary permission activity. An accepted permission could
   then silently return before preparation. The recorder now distinguishes a
   pending permission prompt from ordinary backgrounding and checks that the
   original chat is still focused. After an explicit grant, a cancellable,
   one-second foreground wait permits the original tap to continue. Real route
   departures, cancellation, unmount, and backgrounding during preparation still
   prevent late microphone capture.
2. A stop requested while startup was pending could resume and await its own
   stop-task promise forever. Stop deduplication belongs only in stop(); the
   finalizer no longer awaits itself. Cancel shares that native stop and prevents
   a discarded file from becoming a pending send.

Startup has an explicit Starting microphone state. Pause/stop are disabled while
preparing or finishing; cancellation stays available. Permission denial and
inactive-chat attempts show readable errors. Existing granted permission is
checked before requesting another prompt. Recording remains foreground-only.
Remote recording presence starts after capture, rather than during permission
setup. The five-minute cap, AAC/M4A encoding and default view-once mode remain.

26 targeted tests pass: 14 startup/lifecycle/panel cases, 9 expo-audio regressions,
and 3 call/composer wiring cases. Native TypeScript and the focused Android Metro
graph pass. Tests mock native boundaries; Android 16 physical permission-dialog,
microphone privacy-switch, and real audio capture validation remain release checks.

These are JavaScript changes using the existing expo-audio module. They can be
sent by OTA to installed 1.3.6 builds after merge and the usual OTA compatibility
check. Existing 1.3.5 installations need the matching 1.3.6 APK first. No database
or backend deployment is required.
