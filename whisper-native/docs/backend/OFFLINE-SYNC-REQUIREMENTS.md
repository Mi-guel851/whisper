# Backend follow-ups — prepared separately, not deployed

This native change does not modify Supabase schema, RLS, the web application, payments or cloud storage policies. Current authorized tables/RPCs are reused. The following limitations cannot safely be removed by native-only code.

## 1. Definitive acknowledgement for an already-consumed view-once voice note

The current `send_voice_note` transaction records `storage_path → message_id` in the private `dm_voice_upload_receipts` table. A stable upload path prevents repeat insertion. Ordinary notes are recovered by an authorized `direct_messages.audio_path` lookup. The receipt table deliberately denies authenticated SELECT.

If an RPC response is lost and the receiver consumes the view-once note before the sender retries, `audio_path` has already been cleared. Native cannot prove which acknowledged row belongs to that upload. It preserves the saved operation and stable path and reports a failure for manual recovery rather than inserting or charging again. It does not falsely acknowledge delivery.

A minimal optional receipt RPC should:

1. Authenticate the caller and enforce the current ban/account-access rules.
2. Resolve the private receipt and referenced message server-side.
3. Require that the caller is both the original sender and a currently authorized conversation participant. Apply the same read authorization as existing message access, including revocation.
4. Return the original message identifier and authorized metadata, including consumed state. Return no audio bytes, reusable URL or sender hints.
5. Return an explicit unavailable/unknown outcome when the message was deleted or authorization was revoked. Never restore it or grant access based only on a supplied path.
6. Preserve the existing transaction/receipt uniqueness and avoid any second ledger entry.

Native's stable path can be used to add this capability without duplicate backups. This RPC is not guessed or deployed in the native PR. A server-side authorization/concurrency test is required before connecting it.

## 2. Instant global edit/delete/authorization delta synchronization

The current backend exposes recent keyset pages, Realtime and individual authorized rows, not a durable per-account mutation log. Native uses Realtime, recent covered-range reconciliation, tombstones and a rolling 100-row authorized audit (plus a separate Whisper audit). A missed old edit/deletion is reconciled when its rolling audit/page is covered; every historical row is not revalidated on each launch.

For immediate, gap-free recovery after arbitrary disconnections, add a minimal authorized change-log RPC with an opaque monotonic account cursor, bounded pages, server deletion tombstones and an explicit cursor-expired/full-rescan response. Authorization revocations must also be represented; an empty page must never imply that old data is authorized forever. Define retention, account deletion and access-revocation behavior before deployment. Test RLS, cursor races, edits/deletes during page import and two-device convergence.

Do not use client clocks as global revision cursors or cache hidden anonymous sender identities.

## 3. Features the existing cloud does not retain

Anonymous sends deliberately do not expose a recoverable per-sender history endpoint. Native restores received Whispers and existing anonymous conversations, never guesses a hidden sender or manufactures a sent-Whisper archive.

Drafts, local archive/pin preferences and unsent operations remain device-local. Reinstallation cannot recover data that never reached an authorized cloud endpoint. If cross-device synchronization of these preferences is desired, design an account-owned, RLS-protected preference table with revision/conflict rules. Do not create duplicate message/media backups simply to restore data already retained by the backend.

## 4. Restoration sizes and historical scratch audio

No authorized metadata endpoint supplies trustworthy total media sizes or content hashes for all cloud history. The app therefore shows actual local measurements and completed-message counts, not a fabricated download estimate.

Old builds wrote normal and view-once audio into unindexed scratch files sharing the same naming convention. Those files cannot safely be matched to message IDs. A normal note played only in an old build may require one authorized online download into the new persistent store. View-once scratch files are never guessed, migrated into the reusable cache or restored.
