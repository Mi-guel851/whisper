# Borderless popups and stable native auth

All shared popup surfaces now provide borderless chrome. Native nested themed surfaces, glass controls, fields and inline popup styles follow that policy; web dialogs and overlay surfaces do likewise. SVG icon strokes, normal page cards and auth input borders remain intact.

Native dynamically sized bottom sheets keep their last populated frame during exit and use Gorhom's uninterruptible `forceClose` method instead of changing the snap index while their content collapses. Completion removes the window/backdrop. Rapid reopening waits for that close to finish and reopens the sheet without dispatching a stale dismissal. Centered morph exits use a stable completion callback and also complete when dismissed before layout measurement.

The shared native auth shell reserves matching edge bands for both moving rims and centers the form between them. Resting forms that fit cannot scroll or overscroll; a small fit adjustment handles modest overflow. Keyboard use, larger accessibility text and genuinely undersized screens retain scrolling so controls stay reachable. Android uses its configured resize behavior without an additional KeyboardAvoidingView padding adjustment. No form, data, payment or navigation behavior changed.

Validation:
- Native `tsc --noEmit`: passed.
- 12 native spring/lifecycle tests: passed, including cleared-content dismissal and rapid reopen.
- 4 popup/auth tests: passed, including rendered shell keyboard transitions without input remounting and rim clearance.
- Shared spring contract: passed.
- Android production-mode Metro bundle: passed.
- Chromium popup smoke test: passed, including full DOM removal, focus return, morph entrance/exit and reduced motion; no page errors.
- Chromium border check: popup and nested explicitly bordered container both computed to `0px`, and Escape fully removed the dialog.

Known validation limits: no physical Android device attached, so on-device layout/keyboard and visual checks remain necessary. Full web TypeScript checking reports the three existing `GenericStringError` errors in `app/api/coins/reply/route.ts` (unchanged). Legacy auth action/parity tests require updated native worklet/gesture mocks; they fail loading platform modules in Node, and the old parity assertions also expect the previous movable auth padding.

This change adds no native dependency or configuration and is eligible for OTA on a compatible installed runtime. Merging does not guarantee delivery until the repository's OTA workflow succeeds.
