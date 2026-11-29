# Native offline-first forensic audit

Baseline: repository main `9a337e498a265a7ad0cf09c01b95387f7d031218` (2026-11-29). All implementation paths in this change are under `whisper-native/`.

## Findings and integration points

| Area | Existing implementation and defect | Change |
| --- | --- | --- |
| Auth | `session.tsx`, `sessionRestore.ts`, `storage.ts`: cached session restored before nonblocking refresh; credentials persisted in unencrypted MMKV/AsyncStorage. Definitive rejection distinguished from transport errors. | Retain restore/refresh semantics, migrate credentials to chunked SecureStore, deny local access immediately on explicit logout/revocation. |
| Startup/profile | `index.tsx`, `profile.ts`, `account.ts`, `_layout.tsx`: cached completion and account snapshot; unknown completion already lands home, not setup. | Preserve startup/splash and backend authorization; start one private sync lifecycle after local account restoration. |
| SQLite | `messageStoreCore.ts`: asynchronous per-message row cache with cursor paging; `privateSnapshotStore.ts`: separate snapshots/Whispers database. | One account-scoped SQLCipher database, additive versioning, bounded legacy import, normalized conversations/messages/reactions/drafts/outbox/media/cursors. |
| MMKV/AsyncStorage | `offlineCache.ts` caches namespaced envelopes; `outbox.ts` held the entire retry queue in one global blob; drafts/list preferences separate. | SQLite primary private stores; keep lightweight preferences and compatibility imports. |
| Inbox | `app/(tabs)/dms.tsx`: paints snapshots but has no independent durable conversation index. | Normalized local conversation index and preview reads before network; updates from the shared store. |
| Conversations | `conversation.tsx`: SQLite plus 300-row fallback, metadata initialized null, offline cursor not initialized from hydrated rows. | Load owned metadata and cursor locally; local history paging, stable identities, existing virtualized/memoized list retained. |
| Text outbox | Network-first send, then queue only after failure; broad transport classification; no persistent retry schedule. | Durable before send, account-scoped rows, bounded jittered backoff and explicit failure/retry. |
| Voice | `useVoiceRecorder.ts` finalized into recorder cache; `claimAudio` returned scratch files; `VoiceNotePlayer` streamed remote sources and released correctly, but no persistent download lookup. | Persistent capture staging, local-first authorized ordinary audio, checksum validation, finite download/player timeouts; retain ordinary sent copy. |
| Photos/media | `uploads.ts` already compresses; chat photos are server-enforced view-once (`send_chat_photo`). | Preserve modes/monetization; durable outgoing staging; reusable manager excludes view-once. |
| Whispers | `notifications.tsx`, `privateSnapshotStore.ts`: received row archive and local older paging exist. Hints use authorization RPCs. | Consolidate DB; resumable received-history import; never import hint/sender identity. No authenticated sent-anonymous-history endpoint exists. |
| Realtime | `inboxLive.ts` shares private broadcast plus WAL fallback with reconnect lifecycle; screens hold independent refreshes. | Reuse channels, persist events even when conversation unmounted, deduplicate overlapping reads, bounded rolling revision/deletion reconciliation. |
| Deletes/edits | `messageHistoryCore.ts` already journals startup events; recent-range reconciliation protects newer changes. | Local deletion tombstones prevent stale inserts; rolling authorized revalidation covers missed older changes. |
| Locks/permissions | Chat gate is subscription/paid-unlock state, not a separate biometric privacy lock. Cached authorization cannot grant new paid access; backend triggers final authority. | Retain gate rules; do not invent an offline unlock or biometric bypass. Revoked conversations denied by local repository/media queries. |
| Notifications | FCM/native notifications, headless reply, action router, pending call handling already present. Headless reply depended on live getSession. | Restore eligible stored session offline and queue text through same SQLite outbox. Preserve native notification/call infrastructure. |
| Account switching | `deviceSession.ts` owns queue/token account; auth events restore/clear session. | Generation checks on every DB/media result, immediate in-memory isolation, retained account databases never queried by another account. |
| Cache invalidation | Transcript diff/reconcile and Whispers archive handle covered ranges; missed offline deletes lack global server revision log. | Tombstones and bounded rolling revalidation; server changelog requirements documented separately. |
| Native runtime | SDK57/RN0.86; declared expo-sqlite/file-system/audio/image, MMKV/Nitro, FlashList. SQLite and MMKV guarded; chat uses FlatList virtualization. Existing production runtime appVersion1.3.7, production channel. | SQLCipher + SecureStore/Crypto/Network require new appVersion1.4.0 build. No incompatible OTA publication. Actual installed APK module availability cannot be proven from package declarations. |

## Security scope

SQLCipher protects new structured private storage using a random 256-bit key held in platform SecureStore. Credentials migrate to SecureStore. Media uses app-private document storage protected by Android file-based encryption / iOS data-protection entitlement and OS-managed keys. This is encryption at rest, not end-to-end encryption. Legacy row files remain for lossless migration/rollback, still protected by the OS sandbox/device encryption; they are not falsely described as SQLCipher-encrypted. Android backup remains disabled. No global media scanning, exported gallery copy, sender-hint cache, or permanent foreground service is introduced.

Physical Android/iOS encryption, reboot, OEM background execution and frame-rate checks require a rebuilt binary and remain release gates until actually executed.
