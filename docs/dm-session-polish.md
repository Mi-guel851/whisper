# DM, activity and call controls

The native inbox rows and Home public-feed previews now use opaque themed panels. This removes per-card blur/compositing from those scrolling surfaces. The live navigation/feed-header treatment is unchanged. Less blur reduces rendering work; this change does not prove that every source of long-session lag has been eliminated.

## Behaviour

- Long-press your own sent plain text and choose **Edit**. The server allows edits for 15 minutes, checks sender/conversation ownership and rejects changes to sent media or its view-once mode. An edit updates the existing row instead of sending another message. Pending local messages cannot be edited.
- Tap a quoted reply, pin or search hit to jump to its original message. Missing older history pages load on demand, with a 20-page cap per jump, cancellation on navigation/new jump and an explicit unavailable message. Deleted or very distant messages may require loading earlier history first. Unknown quote previews say “Earlier message”.
- Record a voice note, then select **View once** (default) or **Normal · replayable** before sending. Both clients gate the new controls on the server capability RPC. Existing voice notes retain their original mode. Normal notes can be replayed by either conversation participant. View-once claims remain recipient-only, atomic, non-cacheable and non-replayable.
- Consumed view-once media stays a small Opened/Played row with the circular indicator. Native temporary claimed files are released after playback/viewer closure and on leaving chat; raw claimed bytes are not added to the transcript cache.
- Failed badge refreshes preserve the last confirmed badge until its actual expiry. A successful empty authority response still removes a revoked badge.
- Native speaker routing synchronizes InCallManager’s persistent route with the final Android communication-device request. The UI changes only on success, rolls back refusals and ignores late completion after hangup. Light-theme minimized-call text/icons use theme colours.
- Reading a DM removes that conversation’s message alerts; reading the feed removes feed/reply alerts. The server returns only the IDs it actually removed. The native activity cache and live list reconcile those IDs, preserving anonymous whispers, calls, friend requests, payments and verification alerts. Offline failures retry on reconnect.
- Native feed suggestions say **People you may know / Add friend** and continue to use the actual friend-request operation.

## Deployment order

1. Merge this PR. It includes the unmerged Discover sizing and web typing fixes from #301, so those are retained if this PR is merged first.
2. Apply `supabase/migrations/202611160001_dm_edit_voice_modes_and_activity_clear.sql` to the same Supabase project the apps use, after the existing migrations. This adds the edit/capability/activity RPCs, selectable voice modes, private upload receipts and the corresponding storage policy. No Edge Functions need redeploying for this PR.
3. Deploy the web app, including `/api/audio/view`. It adds authenticated replay access for normal notes while keeping the atomic view-once claim path. The native client also uses this API.
4. Build/install the new native binary from the merged code (version/runtime **1.3.4**, Android version code **18**). The game/daily-prompt sharing follow-up adds native image-plus-caption support to Expo Sharing. An OTA to an existing 1.3.3 binary cannot install this native change. Future JavaScript-only updates can target the new 1.3.4 runtime.

New normal/edit controls stay hidden if capability detection fails or the migration is missing. Native message reads fall back if an old schema lacks `edited_at`. Deploying the migration/API first avoids partially available functionality.

The voice storage policy allows direct reads only for lasting messages and a sender’s genuinely uncommitted uploads. Private upload receipts survive consumption/deletion so an unsuccessful object deletion cannot make a spent view-once recording readable again as an apparent orphan. Previously orphaned objects are fail-closed. Recordings already uploaded across the migration boundary may need to be recorded/sent again.

## Validation

- Web and native TypeScript checks.
- Behaviour tests cover edit eligibility, speaker routing order/refusal/hangup, badge refresh failure versus revocation, replayable participant audio and concurrent view-once claim privacy.
- PostgreSQL/PGlite executes the migration and checks ownership, edit expiry, direct-update guards, immutable media modes, upload ownership/defaults/replay permissions, cross-chat reply rejection, spent-file protection and user/category-scoped activity removal.
- Existing chat interaction, error gating, editor, hint, ringback and Discover/typing regression checks.

A physical Android call and a 20–30 minute chat/scroll session remain required acceptance checks. Local tests do not establish actual device routing, frame pacing or visual parity with WhatsApp/X.

## Game and daily-prompt sharing

Both web and native cards now visibly include the user’s individual anonymous link, including downloaded cards. The share caption also carries that link. Native Expo Sharing is patched during install and prebuild to send image plus caption together on Android/iOS; web keeps the image and link caption in Web Share and Capacitor payloads. A missing user link blocks card sharing instead of substituting the homepage. Cancelling a web share does not launch a fallback. See [share deployment notes](share-cards-and-links.md).
