# Feed, repost popup and search follow-up

The reported screenshot showed repost actions flush against the web dialog edge. The repost sheet now owns scoped gutters, consistent action spacing, wrapping labels, 44+ px touch targets, an accessible heading and focus rings. It retains Repost/Undo, Quote, Not interested and Cancel, existing callbacks and dismissal behavior. Profile shortcuts use a gear in web and native; Settings is an accessibility label, not visible extra text.

Native feed work:

- Stable entrance ID props let memoized unchanged feed rows skip rerenders. Previously a new array was created for each row on every render.
- Cached/populated timelines remain visible during refresh, avoiding a full skeleton replacement and image/row remount while a request is pending. Empty or changed-query views still show their loading state.
- Coalesced first-page snapshot writes run through the existing nonurgent work gate, outside active scrolling/tab transitions. Superseded query work cannot persist a different query's snapshot.
- Physical RAM selects existing-module resource budgets: up to 3.5 GiB retains 600 rows, 350 px draw buffer, 8 recycled views and 4 prefetch URLs; up to 4.5 GiB retains 800 rows, 400 px, 10 views and 6 URLs; larger devices retain 1,000 rows, 500 px, 12 views and 12 URLs. Unknown RAM uses the middle budget. No vendor-specific assumptions or new dependencies.
- The feed already appends rolling windows and advances server cursors past 1,000 rows. Native search now does the same instead of stopping at its retention limit. Older evicted client rows are not kept indefinitely; forward pagination continues while the server has authorized results. Expired/removed content cannot be promised as unlimited history.
- Failed page loads retain current rows and offer an explicit retry instead of repeated automatic attempts. Search people requests depend on the search term/account rather than post sort/topic changes. Request cancellation, stale-result rejection and anonymous-identity protections are preserved.

Web search adds Top/Latest controls, recent searches with individual removal/clear-all, topic discovery and authorized anonymous-name people results, including cursor paging, cancellation, deduplication, bounded retention and retry. It uses the existing server RPC; missing/unavailable server capability is reported as a retryable people-search error. No new database migration was introduced. Public post controls, monetization, moderation and search filters remain in the existing feed implementation.

Checked existing safeguards: native UI-thread header scrolling, FlashList recycling, bounded engagement/impression caches, disk history budgets, thumbnail-first media, cancellation on query changes, and foreground/focus lifecycle handling. These findings do not prove the absence of every possible device crash.

Validation commands:

```sh
# whisper-native/
npm test
npx tsc --noEmit
node scripts/glass-coverage.mjs --check
EXPO_NO_TELEMETRY=1 npx expo export --platform android --max-workers 2 --output-dir /tmp/whisper-feed-export
# repository root
npx tsc --noEmit
NEXT_TELEMETRY_DISABLED=1 npx next build --webpack
npx eslint components/feed/FeedRepostSheet.tsx components/feed/FeedSearchExplore.tsx lib/searchRecents.ts
```

**Executed:** the full native suite passed 1,511 tests with zero failures/skips. Native TypeScript, new/changed search component lint, Android Metro/Hermes export and the web production build passed. The final targeted run also covers the full topic vocabulary; older source fixtures were updated to match adaptive resource budgets without weakening their limits.

New tests cover 60,000 forward rows with bounded retained metadata, stable entrance identities, RAM budgets, search paging/retry contracts and actual web people-search cancellation/retry/deduplication. An isolated Chromium fixture using the real repost markup/CSS passed eight light/dark viewport cases from 320 to 1,024 px, checking containment and control size/gutters. The fixture is not an authenticated full-site test.

Physical 3–4 GB phone tests were not executed. Release-build fling/tap/frame timing, long-session memory and crash traces are still needed on Infinix and other target phones; no measured device FPS, X-equivalent smoothness or crash-free guarantee is claimed. Existing native modules make these changes JS/asset compatible for a compatible runtime, but the previously merged offline-first work still requires its new 1.4.0 APK. No production OTA/APK was published, and structural exports without production environment values must not be released.
