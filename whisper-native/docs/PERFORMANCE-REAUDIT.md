# Native responsiveness re-audit

The reported handset is an Infinix Hot 70 with 4 GB physical RAM, running 1.3.7. Blur is one rendering cost, not a proven sole cause of hanging. Other apps can composite blur efficiently; real comparison requires release-build frame, memory and input profiling on the same phone. No physical Android device or crash stack was available here.

## Findings and changes

- The shared conversation/message read coordinator retained resolved Promise payloads after their 600 ms freshness window. Up to 200 completed page results could remain reachable until later traffic or logout. It also reused an in-flight request only during that 600 ms, allowing duplicate slow reads. In-flight work is now shared until completion; successful snapshots expire and release their references after the short reuse period. Failed reads are immediately retryable; clearing an account cancels retention timers, and stale completions cannot remove newer reads. Persistent SQLite data is unchanged.
- Every spring press measured a source rectangle, including tab taps and non-action controls. Tab presses now skip popup-origin measurement; actual action/long-press triggers retain it. Android controls receive native ripple feedback unless the caller supplies its own ripple. Native feedback can acknowledge touch while JS is busy; it does not make a blocked JS action instantaneous.
- Typing particle parents rerender for each burst/removal. Existing particles now remain memoized with a stable completion callback. A synthetic two-burst render test measures 30 interpolation allocations instead of the previous 45. Interrupted animations cannot publish completion updates. This is a host allocation count, not a phone frame-rate measurement.
- Existing tab code already lazily mounts and freezes inactive scenes, coalesces rapid destinations, and gates nonurgent work around the commit frame. Existing animation lifecycle code pauses focused decorations on blur/background. These protections were retained; navigation, long presses, scrolling, delivery, calls, payments and permission rules are unchanged.
- The Start page uses a compressed dark version of the portrait/ghost/wordmark composition, retaining its text and gradient CTA. The image is downsampled to the actual view, with no perpetual full-artwork rotation or secondary full-canvas layer. The status bar and decoder-error fallback use dark colors. The CTA is measured against the new artwork, and display readiness/deadlines remain bounded. Original artwork assets remain in the repository; only the dark asset is loaded by this screen.

No web files, dependencies or native configuration changed in this follow-up. These JS/asset changes alone do not need a new native module, but the parent offline-first work still requires its 1.4.0 APK/runtime. No OTA or APK was published.

## Validation and limits

Regression tests cover slow-read deduplication, payload expiry, account-clear races, native tab feedback without source measurement, typing-particle allocation/cancellation, dark start readiness, image errors/timeouts, navigation retries and the complete painted Start target. Run from whisper-native:

```sh
npm test
npx tsc --noEmit
node scripts/glass-coverage.mjs --check
EXPO_NO_TELEMETRY=1 npx expo export --platform android --max-workers 2 --output-dir /tmp/whisper-touch-dark-export
```

Executed results: **1,506 native tests passed, zero failed/skipped**; native TypeScript and glass coverage passed; Android Metro/Hermes export passed. The dark asset was visually inspected and its dimensions/button bounds checked. No physical-device tests were executed.

The export is structural validation; production environment values are absent in this workspace. Do not release that bundle.

Before production, test the new release APK on both the Infinix and Pixel with identical accounts/content: tab taps, list flings, typing, popups/keyboard, background/resume, recording and prolonged use. Record frame timing, resident memory and crash logs; example commands:

```sh
adb shell dumpsys gfxinfo com.whisper.app reset
# Perform the interaction scenario, then collect:
adb shell dumpsys gfxinfo com.whisper.app framestats
adb shell dumpsys meminfo com.whisper.app
adb logcat -b crash -d
```

No crash-free guarantee, measured on-device latency improvement or 60 fps claim is made. Further regressions found in device traces should be fixed before release rather than attributed to the handset vendor.
