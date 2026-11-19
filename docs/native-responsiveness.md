# Native responsiveness fixes

These changes target verified sources of avoidable work in the existing release
code. The fixes preserve navigation appearance and transition durations.

## Findings and changes

- Tab selection and destination mounting previously happened in the same JS
  turn. Selection now commits before a frame-scheduled navigation dispatch.
  Only the latest accepted destination in a frame mounts; A → B → A cancels
  the intermediate visit. Prevented taps and disposal cancel correctly. Route
  commits clear optimistic selection so returning to a source tab cannot revive
  an old highlight. Nonurgent maintenance stays held until the actual route
  commits, rather than being released by badge/blur-target renders.
- Public-feed blur cleared expo-image's process-wide decoded-image cache. That
  evicted images needed by other screens and forced cold decodes on return.
  Keep the native loader's LRU warm; existing feed recycling limits still bound
  retained row views. Peak image memory remains a device acceptance check.
- Verification notifications created a fresh Set for every subscribed list,
  even when its own badges did not change. Set membership now retains identity;
  reordered/duplicate input IDs do not restart the subscription.
- Feed hydration recreated ten state records during pruning and copied unchanged
  likes, counters and poll arrays into new records. Preserve equal snapshots and
  shallow-equal poll arrays. Record pruning uses one pending-like ID set rather
  than repeatedly scanning the whole intent queue per record. Offline pending
  likes and account ownership retain their prior semantics.
- Home's people rail retained its presence listener when hidden. Subscribe only
  while focused, and reuse unchanged membership sets in Home and Inbox so presence
  reaffirmations do not repaint lists with identical online status.
- Home refreshed on every return and responded to reconnection while hidden.
  Reuse a successful preview for 30 seconds and skip its hidden reconnect read.
  Manual refresh, visible reconnect and active realtime inserts remain available.
  The message outbox and call delivery continue independently.
- Shared spinners and legacy shimmers started repeating animations without
  cleanup, and skeleton pulses were not scoped to focused screens. The shared
  lifecycle helper starts native work only while focused, foregrounded and
  permitted by OS motion settings. Blur/background callbacks cancel directly,
  even when React freezes the retained screen. The lifecycle helper shares one OS-listener pair across focused loading
  primitives. Startup loaders work before a navigator exists;
  unmeasured shimmers and empty skeleton providers allocate no repeating work.

The selected-colour state still needs a JS event handler; this is not a native
UI-thread navigation rewrite. The existing Android native ripple acknowledges
initial touch. The frame boundary isolates costly screen mounting from selection
feedback, and the other fixes reduce unnecessary JS and UI work.

## Verification

78 targeted native tests pass across these suites:

- responsiveness-regressions; dock-responsive-render; interaction-workload
- navigation-timing; native-stack; home-parity; cached-resource-render
- verified-badge; optimistic-first; loading-image-render; smoothness
- native-instant-hydration; skeleton-system

Tests execute real React hooks/components with platform boundaries mocked. They
verify feedback before dispatch, latest-tap coalescing, 10,000 requests retaining
one queued frame, cancelled intermediate mounts, stale-highlight cleanup, zero
extra list commits for identical hydration/unrelated verification, pending-like
preservation, and direct native-resource cancellation without a React rerender.
Obsolete source pins for the existing animated feed header and full-screen share
card were updated to their current implementations.

The full native TypeScript check and focused Android Metro graph for navigation,
shimmer and engagement also pass. Full APK compilation and physical-device frame
pacing/memory measurements remain release checks.

## Release and device checks

These are JS/React changes using the installed SDK; they can ship by OTA to
matching 1.3.6 installations. Install 1.3.6 first on devices still using 1.3.5.
The app/runtime version is unchanged. No database or backend deployment is needed.
After merging and pulling, run the normal OTA compatibility check before publishing:

```sh
cd whisper-native
npm run check:ota
npm run ota -- --environment production
```

On the installed release app, switch all tabs rapidly, return through a chat,
open Profile repeatedly, scroll image-heavy feeds, open the composer, background
and resume, and repeat after ten minutes. Verify selected tabs, scroll positions,
updated badge states, offline likes and message delivery.

For a connected Android device, capture frame and memory data around the session:

```sh
adb shell dumpsys gfxinfo com.whisper.app reset
# Exercise the release app, then capture:
adb shell dumpsys gfxinfo com.whisper.app framestats > whisper-frames.txt
adb shell dumpsys meminfo com.whisper.app > whisper-memory.txt
```

Compare frame pacing and memory before and after the update under the same
content/network/device conditions. These code-level fixes do not provide measured
phone timings by themselves.
