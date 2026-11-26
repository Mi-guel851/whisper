# Production runtime and build fixes

This change is limited to defects that affect shipped behavior or release builds:

- Next.js route validation: keep the public-feed implementation in a regular client component, expose a route-compatible entry point, and remove the inbox helper and unused TURN constant from route exports. Public-feed, post and search URLs remain the same.
- Chat reactions: choose delete/upsert from the current reaction snapshot in the event handler, rather than relying on React to synchronously execute a state updater. Update the optimistic snapshot immediately for consecutive events.
- Feed translations: ignore late responses after identity/content changes or unmount, handle rejected promises, reset recycled post state before paint, and avoid an extra synchronous loading-state effect.
- Photo viewer: associate successful loading with the original URL so navigation cannot inherit another photo's decoded state.
- Polls: expire mounted voting controls at the deadline, including when no other feed event triggers a render. Clear the timer on unmount.
- Android notification replies: bound persisted-session restoration with the shared authentication timeout and show a retry notification when restoration fails.

Validation:

- Full Next.js production build using webpack: passed, including route validators and prerendering.
- Web and native `tsc --noEmit`: passed.
- Seven new production regression tests: passed (translation cancellation/cache/rejection, reaction mutation selection, headless reply success/failure, photo source changes, live poll expiry).
- Existing payment-flow suite: passed, including verification and settlement idempotency scenarios using test providers.
- Ten native payment-checkout tests and two authentication timeout checks: passed.

No database migrations, payment rules, native dependencies, routing URLs or navigation flows changed. Historical test-suite modernization and style-only lint edits are excluded. Static feed contracts point at the extracted implementation instead of the route wrapper.

Physical-device performance and real-money payment settlement were not tested. These checks do not promise identical speed on Pixel and Infinix devices. The native change is JavaScript-only and can use OTA on a compatible installed runtime.
