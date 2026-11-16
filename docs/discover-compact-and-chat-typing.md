# Compact native Discover and responsive web DM typing

## Discover
The supplied mobile-web reference has a denser physical presentation than the native screenshot. Use a compact phone token scale below 600dp, without scaling the root view or disabling Android font accessibility. At 414dp this yields roughly 181dp featured cards, 132dp card height, 101dp people cards and 78dp minimum support-card height. Larger text expands the people-card width and rail heights; tablet layouts keep the existing three-column rules.

Add the missing Featured section label, use matching purple Explore/Add controls, keep the web support icon colours, and remove the full-screen ambient tint. Match the web's 145-degree featured gradients and bottom-only vignette; remove the native-only diagonal gloss. Preserve routes, identity/presence data, friend-request behaviour, navigation clearance and larger text settings. Compact Add buttons retain extra vertical hit slop.

## Web DM typing
Cache transcript elements separately from the draft. Stable existing event callbacks keep their current state; real transcript/reaction/read/search/menu changes still invalidate the memo. A render-work test changes the draft 30 times with 300 messages and confirms one transcript traversal; adding a real message triggers a second traversal.

Use CSS field-sizing where supported, with a coalesced animation-frame fallback elsewhere. Pin the list only when composer height changes. Keep image paste, IME and normal controlled-textarea editing intact. Schedule global decorative caret sparks after the character can paint, coalesce work and limit emission frequency to 100ms. Cancel pending decoration work on unmount.

## Validation
Full native and web TypeScript checks passed. Five new layout/typing tests, two Discover rendering/geometry tests and 53 existing client/error/editor/hint/call checks passed (60 total). The existing full profile design rendering file encounters a Node/Expo-module type-stripping error in an unrelated profile-tab case, so only its two Discover cases are included in that count. The unchanged bundled-WAV test remains excluded from the local regression selection because the binary asset was not downloaded.

No authenticated browser typing trace, exact screenshot comparison or physical-device visual/performance test was completed. The tests establish bounded render/layout work, not a cross-device frame-rate guarantee. Review the compact native layout on the user's phone, at large text size, in landscape, and on tablet; test web long-thread typing, IME, paste, multiline growth/shrink and scrolling up while typing.

## Release
Deploy the web normally. Native changes are JavaScript/styles only and introduce no new dependencies or native modules. An OTA can apply to an installed compatible 1.3.3 runtime/channel; otherwise build a new APK. No SQL migration or Edge Function change is needed.
