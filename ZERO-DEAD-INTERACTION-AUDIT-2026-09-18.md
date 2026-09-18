# Whisper Native - Zero Dead Interaction Audit

Date: 2026-09-18
Scope: `whisper-native/app`, `whisper-native/components`, and native data/API modules under `whisper-native/lib`.

## Result

**No proven user-facing dead interaction remains in the audited native paths.**

Two real issues were found and fixed:

1. Creator preview and recent official-post cards reused the full `FeedCard` with no-op callbacks. Their visible avatar/menu/action/photo affordances could be tapped without behavior.
2. Friend-request notifications were marked read but did not navigate to the Friends screen. Read-state writes also logged failures while leaving local UI state marked read.

## Fixes

### Read-only creator cards

Changed `whisper-native/components/feed/FeedCard.tsx`:

- Added `readOnlyActions` presentation mode.
- Removes avatar navigation and overflow menu in visual-only cards.
- Removes the entire action row instead of exposing no-op like/repost/share/save/tip handlers.
- Makes preview media unavailable rather than presenting a tap-to-view-once action.

Changed `whisper-native/app/creator.tsx`:

- Creator preview and recent official posts opt into `readOnlyActions`.
- Normal feed cards retain their existing interactive behavior.

### Notifications

Changed `whisper-native/app/(tabs)/notifications.tsx`:

- Friend-request alerts now navigate to `/friends` after successful read persistence.
- Single whisper/alert read operations roll back optimistic state and show an error when persistence fails.
- Mark-all-read rolls back by leaving state unchanged when either database write fails.

Changed `whisper-native/lib/whispers.ts` and `whisper-native/lib/notifications.ts`:

- `markWhisperRead`, `markNotificationRead`, `markAllWhispersRead`, and `markAllNotificationsRead` now throw database errors instead of silently logging them.

## Interaction Trace Matrix

| Surface | Tap/gesture | Persistence/API | UI reconciliation | Reload/other-account behavior | Status |
|---|---|---|---|---|---|
| Login | Submit | `supabase.auth.signInWithPassword` | Session provider redirects; errors stay inline | Session persists through AsyncStorage | Source verified |
| Google auth | Button | Native Google ID token -> Supabase `signInWithIdToken` | Session provider redirects; busy/error state | Session restore path exists | Source verified; device OAuth untested |
| Signup | Google/email submit | Supabase auth; profile backfill where needed | Confirmation notice or session redirect | Account/profile persisted server-side | Source verified |
| Forgot password | Submit | `/api/reset-with-phrase` | Error/success toast and login redirect | Password is server-updated | Source verified |
| Feed load/search/filter | Tap/filter/pull/scroll | `public_feed_page` RPC with fallback | Loading, empty, error toast, pagination state | Refresh/focus reloads; realtime inserts reload relevant feed | Source verified |
| Like | Heart tap | `public_feed_likes` insert/delete | Optimistic state, rollback on error, refresh reconciliation | Server count/state fetched on reload | Source verified |
| Repost | Repost tap | `public_feed_reposts` insert/delete with PK/RLS | State changes only after server confirmation | Reload and other-account counts read from table | Source verified; deployed multi-account runtime untested |
| Save | Bookmark/menu action | `toggle_public_feed_save` RPC | UI updates after result; control hidden if schema absent | Saved screen reads server RPC | Source verified |
| Reply/quote | Reply or quote action | Feed post API/RPC path | Thread/composer state updates; server response reconciles | Thread reload reads persisted rows | Source verified |
| Report/block | Menu -> confirmation/report sheet | `public_feed_reports` / `blocked_users` | Toast and feed refresh/hide behavior | RLS/server ownership applies | Source verified |
| Feed photo | Photo tap | Authenticated `/api/feed/photo` claim/proxy | Loading, spent/unavailable/error state | View receipt and authorization are server-side | Source verified; device runtime untested |
| Post creation | FAB/composer publish | Cloudinary upload -> secure feed-post API -> coin RPC | Upload/publish progress, error, rollback cleanup | Feed reload/realtime shows persisted post | Source verified |
| Anonymous whisper | Public-profile/send form | Cloudinary optional upload -> `messages` insert | Success/error and draft handling | Recipient notification trigger and inbox reload | Source verified |
| Conversation text | Send | `direct_messages` insert | Immediate local insert plus realtime dedupe | Inbox/realtime/reload persistence | Source verified |
| Conversation photo | Attachment/send | Cloudinary -> spend RPC -> DM insert | Sending/error, wallet refresh, realtime message | Recipient sees persisted view-once message | Source verified; device runtime untested |
| Voice note | Record/send | Voice upload + `send_voice_note` RPC | Pending/error/success, wallet refresh | Realtime transcript/reload | Source verified; device audio runtime untested |
| Typing | Text input | Realtime presence track | Remote typing indicator; cleanup on unmount | Ephemeral by design | Source verified |
| Pin/unpin | Long press/sheet | Pin RPC/table writes | Pinned bar and realtime updates | Reloaded pin rows persist | Source verified |
| Notifications | Alert/whisper tap | Read update then target route | Optimistic read with rollback on failure | Read state persists; friend alerts route to Friends | Fixed/source verified |
| Hint unlock | Hint tap | `unlock_hint_with_coins` RPC then hint reader | Busy/error/success and reveal state | Unlock receipt controls future reads | Source verified |
| Delete whisper | Delete confirmation | Authenticated `/api/messages/delete` | Removes row only after success | Server deletion and media cleanup | Source verified |
| Friends | Request/accept/decline/cancel/unfriend | Friend request/friend RPC/table paths | Busy state, toast, refreshAll | Realtime and reload states | Source verified |
| Profile edit/avatar | Save or avatar picker | Profile update / signed Cloudinary upload | Saving/uploading states and local server result | Reload reads saved profile | Source verified; device picker runtime untested |
| Coins | Package purchase | Paystack -> `/api/paystack/verify` -> idempotent server credit | Pending/cancel/failure/success and wallet reload | Ledger and balance are server-authoritative | Source verified; gateway runtime untested |
| Verification | Apply | Secure verification application RPC, 40-coin debit | Application state/toast | Moderator approval controls badge | Source verified; moderator runtime untested |
| Calls | Call/answer/decline/end | Call signaling + call lifecycle RPCs | Root overlays, pill, reconnect/failure states | Call logs/realtime reconcile | Source verified; two-device runtime untested |
| Settings | Toggle/route/copy/sign out | Profile preference updates, push registration, auth signout | Optimistic toggle rollback/error, route navigation | Reload reads persisted values | Source verified |
| Analytics/activity | Refresh/open | Stats queries, engagement RPC, AsyncStorage activity | Loading/error/empty and data display | Analytics reloads server data; activity mirrors website local behavior | Source verified |
| Admin announcements | Unlock/publish/lock | Server admin session/PIN and announcement APIs | Busy/error/success/list refresh | Server authorization and persistence | Source verified; nested admin parity remains incomplete |

## Intentional Non-Interactions

These are visible by design but are not dead interactions:

- Feed view count is a read-only `View`, not a pressable control.
- Creator preview/recent cards are now explicitly read-only.
- Locked/unavailable media only becomes pressable when the state machine says a claim is valid.
- The Favorites screen mirrors the website's coming-soon state.
- Website blocklist and blocked-keywords pages are currently coming-soon placeholders; native does not invent storage or behavior.
- Auth navigation waits for the session provider rather than duplicating redirects in submit handlers.

## Persistence and Reconciliation Findings

Source-verified persistence patterns:

- Server-authoritative writes are used for coins, verification, reposts, saves, friend actions, feed publication, media ownership, and calls.
- Realtime channels are removed on unmount in feed, inbox, notifications, conversation, and call paths.
- Inbox and conversation reload on focus where stale state would mislead users.
- Repost and save state is re-read from the server rather than treated as permanent local state.
- Media uploads are verified before database publication and discarded on failed publication where the owning flow supports cleanup.

## Runtime Limits

Not runtime-verified in this environment:

- Physical Android/iOS taps and layout behavior.
- Image picker permissions, upload success/failure, and cross-account media access.
- Paystack settlement/webhook behavior.
- Two-account repost visibility and duplicate/undo behavior against deployed Supabase.
- Push notification taps in cold/background/warm states.
- Two-device WebRTC calls and audio routing.

## Validation

- `whisper-native npm run typecheck` passed.
- Editor diagnostics passed for all touched interaction files.
- `git diff --check` passed.

## Final Audit Status

**ZERO DEAD INTERACTION SOURCE AUDIT PASSED.**

This is a source-level result. It is not a claim that the unavailable device/backend matrix has passed.
