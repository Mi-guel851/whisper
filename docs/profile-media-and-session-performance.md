# Profile, media and long-session responsiveness

This change removes identified sources of hidden-screen work and makes deletion optimistic. It does not establish a guarantee of zero lag on every Android device.

## Profile and navigation work

The native profile's post/like/repost subscriptions now exist only while that screen is focused. Like/repost subscriptions are filtered to its loaded post IDs. Likes are coalesced into absolute-count reads instead of reloading the entire profile; ordinary view-counter updates no longer refetch all profile statistics. Deferred work and timers are cancelled on blur, and queued callbacks check their lifetime.

Chat transcript, typing and presence UI subscriptions are focus-scoped too; returning to the chat reconciles its history after the native transition. Push notifications and call handling remain independent of these screen subscriptions. Feed social listeners also release on blur. The hidden inbox keeps its account snapshot/cache and delivery acknowledgements current without repainting its frozen list or issuing receipt-count queries. Focus publishes that snapshot before reconciliation. Leaving the inbox no longer purges the entire app image cache, avoiding cross-page decode churn. The existing native thread-session timeout is preserved.

Badges use one shared refresh clock instead of a timer for every mounted badge/list. The existing shared expiry clock and last-confirmed-on-network-failure behaviour remain intact. No production diagnostic screen was added.

## Profile media and image processing

Normal profile media requests a 320×320 Cloudinary thumbnail through the existing guarded photo endpoint (`variant=grid`). Older servers can fall back to the existing feed variant. Protected view-once photos keep their degraded preview and existing claim flow; the grid does not spend a view or expose protected originals.

Static feed photos now share a **1280px longest-edge / 768 KiB encoded-byte** budget on native and web. Four bounded JPEG quality/size attempts reduce difficult images; failure produces a standard error rather than uploading an oversized fallback. Smaller inputs are not enlarged. Existing small animated GIF handling on web is retained; this budget applies to static photos.

Native preparation runs once per upload across network retries. Rejected encodings, intermediate files and successful/failed upload preparation files are removed without deleting the original picker asset. Web preview and encoding canvases are released and the decoded bitmap is closed. Normal feed delivery keeps its existing optimized timeline variant; full-screen viewers retain the separate detail URL.

## Immediate deletion

After the user confirms deletion, DM messages and feed/profile posts leave the visible list immediately. No network response or dissolve timer holds the row in place. The authorized server deletion still cleans up media. Loaded descendants disappear with a deleted feed parent.

A bounded, screen-local journal filters stale refreshes while deletion is pending. Rejected operations restore removed rows in their prior positions without overwriting concurrent edits or newly arrived rows. Rollback produces a pure React updater so render retries cannot lose the restoration. Server-confirmed deletions are not restored by a late failure, and an already-deleted response is accepted. Requests have a 15-second deadline and abort their transport. Old-chat request failures cannot restore rows into a newly opened chat.

The per-message native dissolve wrapper is removed; arrival and reaction animations remain. Claimed native view-once audio is spent when its player is removed, preventing a deletion rollback/recycled cell from restarting it.

## Deploy and validate

Deploy the web app, including `/api/feed/photo`, before releasing the client. No new SQL migration or Edge Function deployment is required specifically for these performance changes. Earlier DM features in this PR still require their documented migration. The full PR includes native caption-sharing support, so build/install **1.3.4** for the complete release; these performance changes themselves add no native dependency or native-module change.

Automated checks cover immediate UI removal before session/network resolution, rollback/stale-response races, subtree deletion, 10,000 bounded journal operations, processing budgets and resource cleanup, compression once across native retries, thumbnail URL restrictions, shared badge clocks, voice-player cleanup and actual profile focus/subscription/batching behaviour. Web/native TypeScript and existing regression checks are also run.

Acceptance on a phone still needs a sustained 20–30 minute chat/feed/profile session, repeated navigation and back actions, media-grid scrolling, and deletion with a deliberately rejected or interrupted request. This environment cannot measure Android frame pacing or certify physical-device freezes are eliminated.
