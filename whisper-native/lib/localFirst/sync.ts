import { syncBubbleStyle } from "../bubbleStyle";
import { addNotificationReceivedListener } from "../safeNotifications";
import { subscribePostgres } from "../realtimeDispatch";
import { registerResumeTask } from "../resumeCoordinator";
import {
  archiveWhispers,
  deleteArchivedWhispers,
} from "../privateSnapshotStore";
import { messageTime } from "../messageStoreCore";
import { fetchProfile, flushPendingAccountPrefs } from "../profile";
import { generatedAvatarUrl, ensureAnonNames } from "../identity";
import { AppState } from "react-native";
import { isOnline, isTransportError } from "../net";
import { supabase, authRequest } from "../supabase";
import {
  fetchConversationsPage,
  fetchMessages,
  fetchPreviews,
  fetchUnreadCounts,
  claimAudio,
} from "../dms";
import { fetchWhispers, fetchOlderWhispers } from "../whispers";
import {
  saveTranscript,
  saveTranscriptsBatch,
  removeTranscriptMessages,
  reconcileCachedRange,
  loadTranscript,
} from "../messageStore";
import { syncWhisperPage } from "../privateSnapshotStore";
import { subscribeInboxLive } from "../inboxLive";
import { localAccount, accountGeneration, assertLocalAccount } from "./account";
import {
  withAccountDb,
  getLocalValue,
  setLocalValue,
  notifyLocal,
} from "./database";
import {
  saveInboxDelta,
  revokeConversation,
  localConversation,
  tombstoneMessage,
  tombstoneMessages,
  saveConversations,
  localReactions,
  saveReactions,
  advanceConversationSyncCursor,
  advanceConversationSyncCursors,
  setConversationSyncCursor,
} from "./repository";
import {
  cleanMediaPartials,
  dataPreferences,
  resolveMedia,
  cancelMediaDownloads,
  cancelWifiDownloads,
  autoDownloadAllowed,
  avatarCacheAllowed,
} from "./media";
import { clearCoordinatedReads } from "./coordinator";
import { revalidationDue, syncDecision } from "./syncCapsCore";
import type { ConversationRow, DirectMessage, Whisper } from "../types";
export type RestoreState = {
  phase: "idle" | "offered" | "later" | "restoring" | "paused" | "complete";
  category: string;
  messages: number;
  conversations: number;
  error: string | null;
  wifiOnly: boolean;
  media: boolean;
};
export const EMPTY_RESTORE: RestoreState = {
  phase: "idle",
  category: "Account",
  messages: 0,
  conversations: 0,
  error: null,
  wifiOnly: true,
  media: false,
};
export type SyncStatus = {
  state: "idle" | "syncing" | "offline" | "server-unavailable" | "error";
  lastSyncedAt: number | null;
  error: string | null;
};
let status: SyncStatus = { state: "idle", lastSyncedAt: null, error: null };
const listeners = new Set<() => void>();
export const getSyncStatus = () => status;
export function subscribeSync(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function update(patch: Partial<SyncStatus>) {
  status = { ...status, ...patch };
  for (const listener of listeners) listener();
}
let serviceOwner: string | null = null;
let pending: Promise<void> | null = null;
/* Last successful full sync, kept across start/stop so a foreground bounce
   or a realtime re-SUBSCRIBED seconds later does not redo the whole cycle.
   Frequency caps live in syncCapsCore: routine reasons drop when capped,
   evidence reasons (push/event/background) defer to ONE trailing run so a
   burst amplifies into at most one extra cycle, never a chain. Explicit
   refresh always runs. */
let lastSuccessfulSyncAt = 0;
let lastSuccessfulSyncOwner: string | null = null;
let restoreTask: Promise<void> | null = null;
let queuedAgain = false;
let trailingSyncTimer: ReturnType<typeof setTimeout> | null = null;
let trailingSyncOwner: string | null = null;
function scheduleTrailingSync(owner: string, delayMs: number) {
  if (trailingSyncTimer && trailingSyncOwner === owner) return;
  if (trailingSyncTimer) clearTimeout(trailingSyncTimer);
  trailingSyncOwner = owner;
  trailingSyncTimer = setTimeout(() => {
    trailingSyncTimer = null;
    trailingSyncOwner = null;
    void syncPrivateData(owner, "coalesced");
  }, Math.max(0, delayMs));
}
export async function syncPrivateData(owner: string, reason = "refresh") {
  if (serviceOwner !== owner || localAccount() !== owner) return;
  if (lastSuccessfulSyncOwner === owner) {
    const decision = syncDecision(reason, lastSuccessfulSyncAt, Date.now());
    if (!decision.run) {
      if (decision.retryAfterMs !== null) scheduleTrailingSync(owner, decision.retryAfterMs);
      return;
    }
  }
  if (!isOnline()) {
    update({ state: "offline" });
    return;
  }
  void syncBubbleStyle(owner);
  if (pending) {
    /* One queued rerun at most, and only for evidence reasons; the rerun
       itself passes through the evidence cap above. */
    if (reason === "event" || reason === "push") queuedAgain = true;
    return pending;
  }
  const version = accountGeneration();
  const current = () => assertLocalAccount(owner, version);
  const task = (async () => {
    update({ state: "syncing", error: null });
    try {
      /* Preference changes made offline (notification switches, message-gate
         switches) upload here, in parallel with the data sync; a failure
         leaves them queued for the next cycle instead of failing this one.
         The typeof guard keeps older/host partial profile modules safe. */
      if (typeof flushPendingAccountPrefs === "function")
        void flushPendingAccountPrefs(owner).catch(() => {});
      const hadHistory = !!(await withAccountDb(owner, (db) =>
        db.getFirstAsync(
          "SELECT id FROM messages UNION ALL SELECT id FROM whispers LIMIT 1"
        )
      ));
      /* Bounded first page only: background sync warms the head of the
         inbox (previews, unread, recent transcripts); older conversations
         page in on demand from the screen instead of every sync
         enumerating up to 1,800 rows and their previews. */
      const { rows } = await fetchConversationsPage(owner, { limit: 100 });
      current();
      const ids = rows.map((r) => r.id);
      const [previews, unread] = await Promise.all([
        fetchPreviews(ids),
        fetchUnreadCounts(ids, owner),
      ]);
      current();
      /* One batched save + one batched cursor advance for the whole page
         (phase 4). This was up to 100 sequential per-conversation saves,
         each notifying every subscriber and queueing ahead of a chat-open
         read on the serial SQLite queue. The preview is the server's
         newest row for the thread; once persisted the local cursor may
         reach it even if the 60-row window below is skippable. */
      const previewEntries = rows
        .filter((row) => previews[row.id])
        .map((row) => ({ id: row.id, rows: [previews[row.id]] }));
      await saveTranscriptsBatch(owner, previewEntries);
      await advanceConversationSyncCursors(
        owner,
        previewEntries.map((entry) => ({ conversationId: entry.id, message: entry.rows[0] }))
      );
      /* Delta save of exactly this page; friendIds/locked are left as the
         screen last wrote them instead of being read back whole. */
      await saveInboxDelta(owner, {
        upserts: rows.map((row) => ({
          id: row.id,
          row,
          preview: previews[row.id],
          unread: unread[row.id] ?? 0,
        })),
      });
      const whispers = await fetchWhispers(owner);
      current();
      await syncWhisperPage(owner, whispers);
      // A new install gets a nonblocking restoration offer only when cloud history
      // exists and no previous local/imported transcript was found.
      const offered = await getLocalValue(owner, "restore", EMPTY_RESTORE);
      const discovered = await getLocalValue(
        owner,
        "restore-discovery-done",
        false
      );
      if (
        !discovered &&
        offered.phase === "idle" &&
        !hadHistory &&
        (rows.length || whispers.length)
      )
        await setLocalValue(owner, "restore", {
          ...EMPTY_RESTORE,
          phase: "offered",
          category: "Conversations",
          conversations: rows.length,
        });
      await setLocalValue(owner, "restore-discovery-done", true);
      const peers = rows.map((r) => (r.user_a === owner ? r.user_b : r.user_a));
      void ensureAnonNames(peers).catch(() => {});
      const download = await autoDownloadAllowed(owner);
      /* Faces are cached under their own policy: a handset on mobile data with
         "auto-download" off still gets every peer's avatar, so the inbox it
         just rendered online is not a column of placeholders offline. */
      const cacheFaces = await avatarCacheAllowed(owner).catch(() => false);
      if (download || cacheFaces)
        for (const peer of peers.slice(0, 30))
          void resolveMedia({
            owner,
            id: `avatar:${peer}`,
            kind: "avatar",
            source: async () => generatedAvatarUrl(peer),
            extension: "png",
          }).catch(() => {});
      for (const row of rows.slice(0, 8)) {
        current();
        /* PREVIEW-GATED RECENT FETCH. This loop used to re-download the
           latest 60 messages of the eight most recent conversations on
           EVERY sync — every foreground, reconnect and conversations-table
           event — even when nothing in the thread had changed, then
           re-save and reconcile the same rows. The inbox preview already
           tells us the newest message id per conversation: if it matches
           the id the last 60-fetch landed on, the window is already local
           (realtime events persist arrivals as they land, and the rolling
           revalidation below still catches missed deletions in bounded
           windows), so the fetch is skipped. A changed preview — new
           message, or backfill after offline time — fetches as before. */
        const previewId = previews[row.id]?.id;
        const markerKey = previewId ? `recent60:${row.id}` : null;
        if (markerKey && (await getLocalValue<string>(owner, markerKey, "")) === previewId)
          continue;
        const recent = await fetchMessages(row.id, 60);
        await saveTranscript(owner, row.id, recent);
        await reconcileCachedRange(owner, row.id, {
          oldest: recent[0] ?? null,
          /* A message that arrived by Realtime while this page was in flight is
             newer than the page and must not be "reconciled" away. */
          newest: recent.length ? recent[recent.length - 1] : null,
          reachedStart: recent.length < 60,
          keepIds: recent.map((m) => m.id),
        });
        if (markerKey) await setLocalValue(owner, markerKey, previewId);
        /* The structured cursor is what lets the chat screen skip its own
           refetch entirely (see repository.getConversationSyncCursor). */
        const syncedNewest = recent.at(-1);
        if (syncedNewest)
          await setConversationSyncCursor(
            owner,
            row.id,
            { id: syncedNewest.id, created_at: syncedNewest.created_at },
            recent.length < 60
          );
      }
      if (download) {
        const session = await authRequest("private sync session", () =>
          supabase.auth.getSession()
        );
        if (session.data.session)
          for (const message of Object.values(previews)
            .filter((m) => m.audio_path && !m.is_view_once && !m.audio_viewed_at)
            .slice(0, 8))
            void claimAudio(message, session.data.session.access_token).catch(
              () => {}
            );
      }
      // Revalidate a bounded rolling window of cached IDs. This also detects old
      // deletions missed while offline, without redownloading an entire history.
      // Frequency-capped (syncCapsCore): the windows are catch-up hygiene,
      // not freshness, so routine/evidence cycles run them at most every
      // 10 minutes per account. An explicit refresh always revalidates.
      const lastRevalidatedAt = await getLocalValue(owner, "revalidate-at", 0);
      if (reason === "refresh" || revalidationDue(lastRevalidatedAt, Date.now())) {
        await setLocalValue(owner, "revalidate-at", Date.now());
        const after = await getLocalValue(owner, "revalidate-after", "");
        const saved = await withAccountDb(owner, (db) =>
          db.getAllAsync<{ id: string; conversation_id: string }>(
            `SELECT m.id,m.conversation_id FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.revoked=0 AND m.id>? AND m.id NOT LIKE 'pending-%' ORDER BY m.id LIMIT 100`,
            [after]
          )
        );
        if (saved.length) {
          const { data, error } = await supabase
            .from("direct_messages")
            .select("*")
            .in(
              "id",
              saved.map((r) => r.id)
            );
          if (error) throw error;
          current();
          const present = new Set((data ?? []).map((r) => r.id));
          await tombstoneMessages(
            owner,
            saved
              .filter((row) => !present.has(row.id))
              .map((row) => ({ id: row.id, conversationId: row.conversation_id }))
          );
          /* One batched save per conversation, not one transaction per row. */
          const byConversation = new Map<string, DirectMessage[]>();
          for (const row of data ?? []) {
            const rows = byConversation.get(row.conversation_id) ?? [];
            rows.push(row as DirectMessage);
            byConversation.set(row.conversation_id, rows);
          }
          await saveTranscriptsBatch(
            owner,
            [...byConversation].map(([id, rows]) => ({ id, rows }))
          );
          await setLocalValue(
            owner,
            "revalidate-after",
            saved.length < 100 ? "" : saved.at(-1)!.id
          );
        }
        const whisperAfter = await getLocalValue(
          owner,
          "whisper-revalidate-after",
          ""
        );
        const cachedWhispers = await withAccountDb(owner, (db) =>
          db.getAllAsync<{ id: string }>(
            "SELECT id FROM whispers WHERE id>? ORDER BY id LIMIT 100",
            [whisperAfter]
          )
        );
        if (cachedWhispers.length) {
          const result = await supabase
            .from("messages")
            .select("id")
            .eq("recipient_id", owner)
            .in(
              "id",
              cachedWhispers.map((r) => r.id)
            );
          if (!result.error) {
            const present = new Set((result.data ?? []).map((r) => r.id));
            await deleteArchivedWhispers(
              owner,
              cachedWhispers.filter((r) => !present.has(r.id)).map((r) => r.id)
            );
            await setLocalValue(
              owner,
              "whisper-revalidate-after",
              cachedWhispers.length < 100 ? "" : cachedWhispers.at(-1)!.id
            );
          }
        }
      }
      await setLocalValue(owner, "last-sync", Date.now());
      current();
      lastSuccessfulSyncAt = Date.now();
      lastSuccessfulSyncOwner = owner;
      update({ state: "idle", lastSyncedAt: Date.now(), error: null });
    } catch (error) {
      if (localAccount() === owner)
        update({
          state: isTransportError(error) ? "offline" : "server-unavailable",
          error: "Sync paused. Your saved messages remain available.",
        });
    }
  })();
  pending = task;
  try {
    await task;
  } finally {
    if (pending === task) pending = null;
    if (queuedAgain) {
      queuedAgain = false;
      void syncPrivateData(owner, "coalesced");
    }
  }
}
export function startPrivateSync(owner: string) {
  serviceOwner = owner;
  clearCoordinatedReads();
  update({
    state: isOnline() ? "syncing" : "offline",
    lastSyncedAt: null,
    error: null,
  });
  const resume = (reason = "resume") => {
    if (AppState.currentState === "active")
      void syncPrivateData(owner, reason);
  };
  const live = subscribeInboxLive(
    owner,
    (event) => {
      if (event.eventType === "typing") return;
      void (async () => {
        if (localAccount() !== owner) return;
        const row = event.eventType === "DELETE" ? event.old : event.new;
        const cid = row.conversation_id;
        if (event.eventType === "DELETE" && row.id) {
          if (cid) await tombstoneMessage(owner, row.id, cid);
          else
            await withAccountDb(owner, async (db) => {
              const old = await db.getFirstAsync<{ conversation_id: string }>(
                "SELECT conversation_id FROM messages WHERE id=?",
                [row.id!]
              );
              if (old) {
                await db.runAsync(
                  "INSERT OR REPLACE INTO tombstones(kind,id,conversation_id,stamp) VALUES(?,?,?,?)",
                  ["message", row.id!, old.conversation_id, Date.now()]
                );
                await db.runAsync("DELETE FROM messages WHERE id=?", [row.id!]);
              }
              if (old)
                notifyLocal(owner, { kind: "inbox", conversationIds: [old.conversation_id] });
            });
        } else if (cid && row.id && (await localConversation(owner, cid))) {
          await saveTranscript(owner, cid, [row as DirectMessage]);
          /* A persisted realtime arrival is server truth up to this row;
             advancing the cursor here is what stops the next chat open
             from refetching a page that is already on disk. */
          await advanceConversationSyncCursor(owner, cid, row as DirectMessage);
        }
        else void syncPrivateData(owner, "event");
        /* No unscoped notify here: tombstoneMessage/saveTranscript already
           notified with exactly this conversation id, and the inbox now
           applies that as a one-row delta instead of re-reading its whole
           window on every message. */
      })().catch(() => {});
    },
    () => resume("subscribed")
  );
  /* Shared per-table dispatch (phase 4): these bindings are the same ones
     the badge watcher / activity tab / inbox / open conversation hold, so
     they share one channel each instead of waking through duplicates.
     message_reactions stays unfiltered — RLS scopes delivery to
     conversation participants, and the table has no conversation column
     to filter on. */
  const metadataStops: Array<() => void> = [];
  metadataStops.push(subscribePostgres(
    { table: "messages", filter: `recipient_id=eq.${owner}` },
    (event) => {
      void (async () => {
        if (localAccount() !== owner) return;
        if (event.eventType === "DELETE") {
          const id = event.old.id as string;
          if (id) await deleteArchivedWhispers(owner, [id]);
        } else await archiveWhispers(owner, [event.new as Whisper]);
        notifyLocal(owner, { kind: "other" });
      })().catch(() => {});
    }
  ));
  metadataStops.push(subscribePostgres(
    { table: "message_reactions" },
    (event) => {
      void withAccountDb(owner, async (db) => {
        const row = event.eventType === "DELETE" ? event.old : event.new;
        if (!row.message_id || !row.user_id) return;
        const message = await db.getFirstAsync(
          "SELECT m.id FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE m.id=? AND c.revoked=0",
          [row.message_id as string]
        );
        if (!message) return;
        if (event.eventType === "DELETE")
          await db.runAsync(
            "DELETE FROM reactions WHERE message_id=? AND user_id=?",
            [row.message_id as string, row.user_id as string]
          );
        else if (typeof row.emoji === "string")
          await db.runAsync(
            "INSERT OR REPLACE INTO reactions(message_id,user_id,emoji,created_at) VALUES(?,?,?,?)",
            [
              row.message_id as string,
              row.user_id as string,
              row.emoji,
              (row.created_at as string) ?? null,
            ]
          );
      })
        .then(() => notifyLocal(owner, { kind: "other" }))
        .catch(() => {});
    }
  ));
  for (const column of ["user_a", "user_b"])
    metadataStops.push(subscribePostgres(
      { table: "conversations", filter: `${column}=eq.${owner}` },
      (event) => {
        /* A conversations row changes on every message (last_message_at),
           so this used to trigger a whole-inbox sync per message. The
           payload IS the delta: upsert/revoke that one row and notify
           scoped. Only an unusable payload (partial replica identity)
           falls back to a bounded sync. */
        void (async () => {
          if (localAccount() !== owner) return;
          const row = (event.eventType === "DELETE" ? event.old : event.new) as ConversationRow;
          if (!row?.id) return void syncPrivateData(owner, "event");
          if (event.eventType === "DELETE") return revokeConversation(owner, row.id);
          if (row.user_a !== owner && row.user_b !== owner)
            return void syncPrivateData(owner, "event");
          await saveConversations(owner, [row]);
        })().catch(() => {});
      }
    ));
  const notification = addNotificationReceivedListener(() => {
    void syncPrivateData(owner, "push");
  });
  const resumeRestore = () => {
    void dataPreferences(owner)
      .then((p) => {
        if (p.automaticRestore) void resumeRestoration(owner);
      })
      .catch(() => {});
  };
  const network = require("expo-network") as typeof import("expo-network");
  const networkListener = network.addNetworkStateListener?.((state) => {
    if (state.type !== "WIFI") cancelWifiDownloads();
    else resumeRestore();
  });
  /* Foreground/reconnect catch-up is coordinated (phase 4): one staggered
     pass shared with inbox repair and badges, burst-coalesced, instead of
     every subsystem firing in the resume turn. Routine foreground sync
     keeps its own 60s throttle inside syncPrivateData. */
  const stops = [
    registerResumeTask(`private-sync:${owner}`, (reason) => {
      resume(reason);
      resumeRestore();
    }),
  ];
  void cleanMediaPartials(owner).catch(() => {});
  resume();
  void dataPreferences(owner)
    .then(async (p) => {
      if (p.automaticRestore) void resumeRestoration(owner);
      else if ((await getRestoreState(owner)).phase === "restoring")
        await pauseRestoration(owner);
    })
    .catch(() => {});
  return () => {
    live();
    networkListener?.remove();
    notification.remove();
    for (const stop of metadataStops) stop();
    for (const stop of stops) stop();
    if (serviceOwner === owner) {
      serviceOwner = null;
      queuedAgain = false;
      if (trailingSyncTimer && trailingSyncOwner === owner) {
        clearTimeout(trailingSyncTimer);
        trailingSyncTimer = null;
        trailingSyncOwner = null;
      }
      update({ state: "idle", lastSyncedAt: null, error: null });
    }
    cancelMediaDownloads();
  };
}
export async function getRestoreState(owner: string) {
  return getLocalValue(owner, "restore", EMPTY_RESTORE);
}
export async function deferRestoration(owner: string) {
  const old = await getRestoreState(owner);
  await setLocalValue(owner, "restore", {
    ...old,
    phase: "later",
    error: null,
  });
}
export async function startRestoration(
  owner: string,
  options: { wifiOnly: boolean; media: boolean }
) {
  const old = await getRestoreState(owner);
  await setLocalValue(owner, "restore", {
    ...old,
    ...options,
    phase: "restoring",
    error: null,
  });
  void resumeRestoration(owner);
}
export async function pauseRestoration(owner: string) {
  const old = await getRestoreState(owner);
  await setLocalValue(owner, "restore", { ...old, phase: "paused" });
}
async function allowedMediaNetwork(wifiOnly: boolean) {
  if (!wifiOnly) return true;
  try {
    const Network = require("expo-network") as {
      getNetworkStateAsync: () => Promise<{ type: string }>;
    };
    return (await Network.getNetworkStateAsync()).type === "WIFI";
  } catch {
    return false;
  }
}
export async function resumeRestoration(owner: string) {
  if (restoreTask || !isOnline() || localAccount() !== owner) return;
  const state = await getRestoreState(owner).catch(() => null);
  if (state?.phase !== "restoring") return;
  const version = accountGeneration();
  const current = async () => {
    assertLocalAccount(owner, version);
    if (!isOnline() || (await getRestoreState(owner)).phase !== "restoring")
      throw new Error("Restoration paused.");
  };
  const task = (async () => {
    try {
      let progress = await getRestoreState(owner);
      await fetchProfile(owner);
      await current();
      if (!(await getLocalValue(owner, "restore:index-done", false))) {
        let after = await getLocalValue(owner, "restore:index-after", "");
        for (;;) {
          await current();
          let query = supabase
            .from("conversations")
            .select(
              "id,user_a,user_b,user_a_last_read_at,user_b_last_read_at,last_message_at,last_message_sender_id"
            )
            .or(`user_a.eq.${owner},user_b.eq.${owner}`)
            .order("id")
            .limit(200);
          if (after) query = query.gt("id", after);
          const { data, error } = await query;
          if (error) throw error;
          const page = (data ?? []) as ConversationRow[];
          await saveConversations(owner, page);
          await withAccountDb(owner, async (db) => {
            await db.withTransactionAsync(async () => {
              for (const row of page)
                await db.runAsync(
                  "INSERT OR IGNORE INTO restore_index(id) VALUES(?)",
                  [row.id]
                );
              if (page.length)
                await db.runAsync(
                  "INSERT OR REPLACE INTO sync_state(key,value) VALUES(?,?)",
                  ["restore:index-after", JSON.stringify(page.at(-1)!.id)]
                );
              if (page.length < 200) {
                await db.runAsync(
                  "UPDATE conversations SET revoked=1 WHERE id NOT IN(SELECT id FROM restore_index)"
                );
                await db.runAsync(
                  "INSERT OR REPLACE INTO sync_state(key,value) VALUES(?,?)",
                  ["restore:index-done", "true"]
                );
              }
            });
          });
          if (page.length < 200) break;
          after = page.at(-1)!.id;
        }
      }
      progress = {
        ...progress,
        category: "Messages",
        conversations: await withAccountDb(
          owner,
          async (db) =>
            (
              await db.getFirstAsync<{ count: number }>(
                "SELECT count(*) AS count FROM conversations WHERE revoked=0"
              )
            )?.count ?? 0
        ),
      };
      await setLocalValue(owner, "restore", progress);
      let conversationAfter = "";
      for (;;) {
        const batch = await withAccountDb(owner, (db) =>
          db.getAllAsync<{ id: string; body: string }>(
            "SELECT id,body FROM conversations WHERE revoked=0 AND id>? ORDER BY id LIMIT 30",
            [conversationAfter]
          )
        );
        if (!batch.length) break;
        for (const row of batch) {
          await current();
          let checkpoint = await getLocalValue<{
            before: { created_at: string; id: string } | null;
            done: boolean;
          }>(owner, `restore:messages:${row.id}`, {
            before: null,
            done: false,
          });
          if (checkpoint.done) continue;
          for (;;) {
            await current();
            const page = await fetchMessages(row.id, 100, checkpoint.before);
            await current();
            checkpoint = {
              before: page[0] ?? checkpoint.before,
              done: page.length < 100,
            };
            await withAccountDb(owner, async (db) => {
              await db.withTransactionAsync(async () => {
                for (const message of page) {
                  const dead = await db.getFirstAsync(
                    "SELECT id FROM tombstones WHERE kind=? AND id=?",
                    ["message", message.id]
                  );
                  if (!dead)
                    await db.runAsync(
                      "INSERT OR REPLACE INTO messages(conversation_id,id,sent_at,body) VALUES(?,?,?,?)",
                      [
                        row.id,
                        message.id,
                        messageTime(message.created_at),
                        JSON.stringify({
                          ...message,
                          media_url:
                            message.is_view_once === false
                              ? message.media_url
                              : null,
                        }),
                      ]
                    );
                }
                await db.runAsync(
                  "INSERT OR REPLACE INTO sync_state(key,value) VALUES(?,?)",
                  [`restore:messages:${row.id}`, JSON.stringify(checkpoint)]
                );
                const total = await db.getFirstAsync<{ count: number }>(
                  "SELECT count(*) AS count FROM messages"
                );
                const latest = await db.getFirstAsync<{ value: string }>(
                  "SELECT value FROM sync_state WHERE key=?",
                  ["restore"]
                );
                let prior: Partial<typeof progress> = {};
                try {
                  prior = latest?.value ? JSON.parse(latest.value) : {};
                } catch {
                  /* Corrupt progress row: restart the counters, not the restore. */
                }
                progress = {
                  ...progress,
                  ...prior,
                  messages: total?.count ?? 0,
                };
                await db.runAsync(
                  "INSERT OR REPLACE INTO sync_state(key,value) VALUES(?,?)",
                  ["restore", JSON.stringify(progress)]
                );
              });
            });
            notifyLocal(owner, { kind: "inbox", conversationIds: [row.id] });
            if (checkpoint.done) break;
          }
        }
        conversationAfter = batch.at(-1)!.id;
      }
      progress = { ...progress, category: "Whispers" };
      await setLocalValue(owner, "restore", progress);
      let cursor = await getLocalValue<{
        created_at: string;
        id: string;
      } | null>(owner, "restore:whispers", null);
      if (!(await getLocalValue(owner, "restore:whispers-done", false)))
        for (;;) {
          await current();
          const requested = cursor ? 100 : 300;
          const page = cursor
            ? await fetchOlderWhispers(owner, cursor, requested)
            : await fetchWhispers(owner);
          await syncWhisperPage(owner, page, cursor ?? undefined);
          if (page.length) cursor = page.at(-1)!;
          await setLocalValue(owner, "restore:whispers", cursor);
          if (page.length < requested) {
            await setLocalValue(owner, "restore:whispers-done", true);
            break;
          }
        }
      if (progress.media) {
        if (!(await allowedMediaNetwork(progress.wifiOnly))) {
          await setLocalValue(owner, "restore", {
            ...progress,
            category: "Media · waiting for Wi-Fi",
          });
          return;
        }
        progress = { ...progress, category: "Media" };
        await setLocalValue(owner, "restore", progress);
        let after = await getLocalValue(owner, "restore:media-after", "");
        for (;;) {
          await current();
          if (!(await allowedMediaNetwork(progress.wifiOnly))) return;
          const batch = await withAccountDb(owner, (db) =>
            db.getAllAsync<{ id: string; body: string }>(
              "SELECT m.id,m.body FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.revoked=0 AND m.id>? ORDER BY m.id LIMIT 40",
              [after]
            )
          );
          if (!batch.length) break;
          for (const saved of batch) {
            await current();
            let message: DirectMessage | null = null;
            try {
              message = JSON.parse(saved.body) as DirectMessage;
            } catch {
              /* One corrupt row used to block this batch forever: the cursor
                 only advanced after success. Skip it and move on. */
            }
            if (!message) {
              after = saved.id;
              await setLocalValue(owner, "restore:media-after", after);
              continue;
            }
            if (
              !message.is_view_once &&
              !message.audio_viewed_at &&
              !message.image_viewed_at
            ) {
              if (message.audio_path) {
                const session = await authRequest("private sync session", () =>
                  supabase.auth.getSession()
                );
                if (!session.data.session)
                  throw new Error("Sign in to restore media.");
                const result = await claimAudio(
                  message,
                  session.data.session.access_token,
                  { wifiOnly: progress.wifiOnly }
                );
                if ("error" in result) throw new Error(result.error);
              } else if (message.media_url && /^https:/.test(message.media_url))
                await resolveMedia({
                  owner,
                  id: `media:${message.id}`,
                  kind: "attachment",
                  conversationId: message.conversation_id,
                  messageId: message.id,
                  wifiOnly: progress.wifiOnly,
                  source: async () => message.media_url!,
                });
            }
            after = saved.id;
            await setLocalValue(owner, "restore:media-after", after);
          }
        }
      }
      if (progress.media) {
        let imageAfter = await getLocalValue(
          owner,
          "restore:whisper-images-after",
          ""
        );
        for (;;) {
          await current();
          if (!(await allowedMediaNetwork(progress.wifiOnly))) return;
          const batch = await withAccountDb(owner, (db) =>
            db.getAllAsync<{ id: string; body: string }>(
              "SELECT id,body FROM whispers WHERE id>? ORDER BY id LIMIT 40",
              [imageAfter]
            )
          );
          if (!batch.length) break;
          for (const saved of batch) {
            let whisper: Whisper | null = null;
            try {
              whisper = JSON.parse(saved.body) as Whisper;
            } catch {
              /* Corrupt row: advance past it instead of wedging restore. */
            }
            if (!whisper) {
              imageAfter = saved.id;
              await setLocalValue(owner, "restore:whisper-images-after", imageAfter);
              continue;
            }
            if (whisper.image_url) {
              try {
                await resolveMedia({
                  owner,
                  id: `whisper-image:${whisper.id}`,
                  kind: "image",
                  messageId: whisper.id,
                  extension: "jpg",
                  wifiOnly: progress.wifiOnly,
                  source: async () => whisper.image_url!,
                });
              } catch (error) {
                if (
                  !/unavailable|not found|404|410/i.test(
                    error instanceof Error ? error.message : ""
                  )
                )
                  throw error;
              }
            }
            imageAfter = saved.id;
            await setLocalValue(
              owner,
              "restore:whisper-images-after",
              imageAfter
            );
          }
        }
      }
      await setLocalValue(owner, "restore", {
        ...progress,
        phase: "complete",
        category: "Complete",
        error: null,
      });
    } catch {
      if (localAccount() === owner) {
        const latest = await getRestoreState(owner);
        await setLocalValue(owner, "restore", {
          ...latest,
          error:
            "Restoration paused safely. Reconnect or tap Retry to continue.",
        });
      }
    }
  })();
  restoreTask = task;
  try {
    await task;
  } finally {
    if (restoreTask === task) restoreTask = null;
  }
}
