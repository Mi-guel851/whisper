# Chat, media, calls and responsive dashboard follow-up

## Changes
- Restore the earlier responsive web dashboard with desktop rails. Keep the closer greeting/name layout and animated Whisper mark on both platforms.
- Fix the native Home focus refresh loop. Pull-to-refresh feedback is reserved for deliberate pulls.
- Accept pasted images/screenshots in web chat and expose native clipboard image import through the existing editor.
- Insert protected pending view-once chat bubbles immediately. Do not put temporary media URLs into those bubbles or show message-sent pills.
- Prepare normal picked images before exposing feed previews, bound their dimensions and drawing workload, and check actual HD eligibility. Preserve protected view-once handling; received view-once media is not an offline gallery.
- Publish optimistic feed image rows before background uploads/checks; server validation still controls confirmed publication. Bound retry closures and coalesce account-scoped thread reads with invalidation on writes.
- Improve native signup/profile completion/password-change branding and partial-setup retries.
- Place typing sparks using native caret geometry on Android and iOS, including multiline inputs; respect secure fields, foreground state and reduced motion.
- Keep hint details gated until preparation, successful purchase and the final opening animation complete. Never display success copy before server confirmation.
- Route native call speaker switches through actual device routing and reflect failures accurately. Improve outgoing ringback startup/cadence and theme call surfaces.
- Defer ordinary app-open prompts while a call is active; security/account restrictions remain enforced.
- Hide feed timestamps at 24 hours when cards render, show the seven-day publication tip, and use the verified-profile store rather than stale row booleans.
- Sanitize user-visible diagnostic errors at shared toast/error helpers. Keep existing allowlisted administrator diagnostics.

## Validation
- 53 regression checks passed across chat/media/auth/cache/caret/hints/editor, call deadlines/controllers, web error handling and the full native error sink scan.
- Full web TypeScript and full native TypeScript checks passed.
- Production web build passed, including all four SQL prebuild suites (impressions, stability/security, deduplication and call delivery receipts). No database changes are made by this PR.
- Fixed the production-build failure caused by a feed API import appearing above its client directive; the directive is now first.
- Changed-source syntax passed, and uploaded Git blobs were verified against local file hashes.
- The unchanged bundled-WAV asset test was excluded because that binary asset is absent from the downloaded local source.
- Android Kotlin/Gradle and iOS Objective-C/Xcode compilation, physical-device call checks, visual parity review and long-session memory/frame profiling have not been performed here. These remain release checks; this change does not guarantee X/WhatsApp-equivalent performance.

## Release
Merge and deploy the web changes. Native app/runtime version is 1.3.2 because new clipboard/caret/audio native code requires a new binary. Build from the merged commit with clean generated native projects/cache (use the project's clean-prebuild workflow, then EAS --clear-cache). An OTA alone cannot install the new bridge methods. Do not reuse stale generated Android/iOS projects.
No new SQL migration, Edge Function deployment, package dependency or permission prompt is introduced by this follow-up.

Test in a release build: paste gallery/screenshot images, retry interrupted profile completion, send/view/claim view-once media, switch speaker/headset routes on real devices, answer a background call before prompts, resume/close hint ceremonies, and use chats/feeds for at least 30 minutes while watching memory/frame stability. System volume, silent/DND, output-selection availability and Android permissions still apply.
