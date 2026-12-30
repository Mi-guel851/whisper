import { mapInboxReads, missingInboxRpc } from "./inboxReadCore";
import { coordinated } from "./localFirst/coordinator";
import { saveConversations, localConversation, revokeConversation } from "./localFirst/repository";
import { saveTranscript,readStoredMessages } from "./messageStore";
import { resolveMedia, localMedia, retainMedia } from "./localFirst/media";
import { localAccount,assertLocalAccount,accountGeneration } from "./localFirst/account";
import * as FileSystem from "expo-file-system/legacy";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { safeErrorMessage } from "./errors";
import { apiUrl } from "./publicUrls";
import { isOnline, isTransportError, reportReachable, reportUnreachable, withReachability } from "./net";
import { cached, dropCachePrefix, readCache, writeCache } from "./offlineCache";
import { authRequest, supabase } from "./supabase";
import { withAuthTimeout } from "./authTimeout";
import { publishCommittedMessage } from "./inboxLive";
import { acknowledgeMessages } from "./messageReceipts";
import { CLOUDINARY_FOLDERS, discardUpload, prepareImage, uploadImage, type LocalImage, type UploadedAsset } from "./uploads";
import { QUALITY_PROFILES, type PhotoQuality } from "./photoEdit";
import type { MessageCursor } from "./messageHistoryCore";
import type { ConversationRow, DirectMessage, VoiceRecording } from "./types";

/**
 * Direct messages — `conversations` + `direct_messages`.
 *
 * NAMING, BECAUSE IT IS THE EASIEST THING TO GET WRONG IN THIS APP
 *
 *   `messages`           anonymous whispers sent through a user's public link.
 *                        No conversation, no reply, no sender identity.
 *   `conversations`      a pair of users (`user_a`, `user_b`) with per-side
 *   `direct_messages`    read stamps and a last-message denormalisation.
 *
 * Everything in this file is the conversation side, and every query is the one
 * the web app's `app/inbox/page.tsx` and `app/chat/[conversationId]/page.tsx`
 * run — including the RPC-first-with-fallback shape, which exists because the
 * migrations are applied by hand.
 */

const CONVERSATION_COLUMNS =
  "id, user_a, user_b, user_a_last_read_at, user_b_last_read_at, last_message_at, last_message_sender_id";

/**
 * FALLBACK WARNINGS ARE SAID ONCE.
 *
 * Every RPC-first read in this file has a table fallback for a deployment
 * whose migrations have not been applied yet — and an inbox that repaints
 * on every realtime event would otherwise repeat the same "RPC unavailable"
 * warning forever, burying every real warning under it. Each fallback is
 * announced once per process; the read itself keeps working throughout.
 */
const fallbackWarned = new Set<string>();

function warnFallbackOnce(key: string, ...args: unknown[]): void {
  if (fallbackWarned.has(key)) return;
  fallbackWarned.add(key);
  console.warn(...args);
}

/** The deployment serving `/api/*`, same default as the web client's own base. */
function apiBase(): string {
  return apiUrl();
}

/** The message columns every read shares. */
const MESSAGE_COLUMNS =
  "id,conversation_id,sender_id,content,created_at,is_view_once,image_path,image_viewed_at," +
  "audio_path,audio_viewed_at,audio_duration_ms,audio_waveform,audio_mime,media_url,media_kind," +
  "media_width,media_height,delivered_at,read_at,reply_to_id";

/* ---------------------------------------------------------------------------
 * The conversation list
 * ------------------------------------------------------------------------ */

/**
 * The inbox, sorted by real activity.
 *
 * `inbox_conversations()` ranks by the true latest message before applying its
 * 300-row cap, which matters: a denormalised `last_message_at` can be stale if
 * an older client or an interrupted write left it behind, and a conversation
 * list sorted by a stale column puts the thread that just spoke to you below
 * one that went quiet last week. The table query stays as the deploy-order
 * fallback so an unmigrated project still opens the inbox.
 */
async function networkfetchConversations(userId: string): Promise<{ rows: ConversationRow[]; authoritative: boolean }> {
  /* `inbox_conversations` and the `conversations` table behind the fallback
     are both authenticated-only. The session gate awaits Supabase's restore
     (the account store can know the userId before the client has a token),
     so a cold start never fires them as anon into a permission-denied. */
  await ensureInboxSession();

  /* Paged table enumeration, used when the RPC's 300-row cap is full and
     by the no-RPC fallback: a single capped page would make every
     conversation past row 300 permanently invisible to a heavy account
     (they are never revoked — a full page proves nothing — but they also
     never sync). Pages run until a short page proves the list exhausted
     (then the result IS authoritative for revocation), capped at six
     pages so a pathological account cannot turn inbox sync into a scan. */
  const pageThroughConversations = async (): Promise<{ rows: ConversationRow[]; authoritative: boolean }> => {
    const PAGE = 300;
    const rows: ConversationRow[] = [];
    for (let page = 0; page < 6; page++) {
      const { data, error } = await supabase
        .from("conversations")
        .select(CONVERSATION_COLUMNS)
        .or(`user_a.eq.${userId},user_b.eq.${userId}`)
        .order("last_message_at", { ascending: false, nullsFirst: false })
        .order("id", { ascending: false })
        .range(page * PAGE, page * PAGE + PAGE - 1);
      if (error) throw error;
      rows.push(...((data || []) as ConversationRow[]));
      if ((data || []).length < PAGE) return { rows, authoritative: true };
    }
    return { rows, authoritative: false };
  };

  const { data: exact, error: exactError } = await supabase.rpc("inbox_conversations");

  if (!exactError && exact) {
    const rows = exact as ConversationRow[];
    /* Both the RPC and its fallback cap at 300. A shorter answer is the whole
       inbox, so the local index can revoke conversations the server omitted;
       a full page cannot prove anything about row 301 — page the rest
       through the table instead of leaving older threads unsynced. */
    if (rows.length < 300) return { rows, authoritative: true };
    return pageThroughConversations();
  }

  if (exactError) {
    warnFallbackOnce(
      "inbox_conversations",
      "[dms] inbox_conversations unavailable, using the table:",
      exactError.message
    );
  }

  return pageThroughConversations();
}

/**
 * How long a missing `inbox_message_previews` is remembered before the RPC
 * is tried again. The function arrives with a migration applied by hand, so
 * a deployment can gain it while the app is running — but until then every
 * inbox paint would pay a doomed RPC round trip (and, before this cache, a
 * console warning) before reaching the fallback that actually answers.
 */
const PREVIEW_RPC_RETRY_MS = 5 * 60_000;
let previewRpcUnavailableUntil = 0;

/* ---------------------------------------------------------------------------
 * One bounded page of the inbox (phase 2 pagination)
 *
 * The screen and background sync no longer enumerate up to 1,800
 * conversations to paint the first screenful. A page is keyset-cursored on
 * (activity stamp, id), newest first — see lib/inboxDeltaCore.ts.
 *
 * Deploy order, best first:
 *  1. `inbox_conversations_page(p_limit, p_after_at, p_after_id)` — exact
 *     activity, true keyset cursor (migration 202612300001; applied by
 *     hand like every other migration here).
 *  2. First page only: legacy `inbox_conversations()` (exact activity,
 *     300 cap, no cursor). The window is sliced from it and the remainder
 *     is still saved locally for offline paging/search; the next page
 *     continues through the table keyset below.
 *  3. Table keyset on (last_message_at, id). `last_message_at` is
 *     server-authoritative for new writes (202609100004), so this orders
 *     correctly except for rows a legacy interrupted write left stale;
 *     id-dedupe in the merge absorbs any overlap with an exact-activity
 *     page, and a stale row can only be delayed, never duplicated.
 * ------------------------------------------------------------------------ */

export type ConversationPage = {
  rows: ConversationRow[];
  /** True when no older conversation exists beyond this page. */
  exhausted: boolean;
};

let pageRpcUnavailableUntil = 0;

async function ensureInboxSession(): Promise<void> {
  let restored: { data: { session: { access_token?: string } | null } };
  try {
    restored = await withAuthTimeout("getSession for inbox", () => supabase.auth.getSession());
  } catch {
    throw new Error("Session validation is temporarily unavailable.");
  }
  if (!restored.data.session) throw new Error("Session validation is temporarily unavailable.");
}

async function networkFetchConversationsPage(
  userId: string,
  options: { limit: number; cursor?: { stamp: string; id: string } | null }
): Promise<ConversationPage & { prefetched: ConversationRow[]; authoritative: boolean }> {
  await ensureInboxSession();
  const limit = Math.max(1, Math.min(300, Math.floor(options.limit) || 80));
  const cursor = options.cursor ?? null;

  if (Date.now() >= pageRpcUnavailableUntil) {
    const { data, error } = await supabase.rpc("inbox_conversations_page", {
      p_limit: limit,
      p_after_at: cursor?.stamp || null,
      p_after_id: cursor?.id ?? null,
    });
    if (!error && data) {
      const rows = data as ConversationRow[];
      return {
        rows,
        prefetched: rows,
        exhausted: rows.length < limit,
        authoritative: !cursor && rows.length < limit,
      };
    }
    if (error && !missingInboxRpc(error)) throw error;
    if (error) {
      pageRpcUnavailableUntil = Date.now() + PREVIEW_RPC_RETRY_MS;
      warnFallbackOnce(
        "inbox_conversations_page",
        "[dms] inbox_conversations_page unavailable, paging via legacy reads:",
        error.message
      );
    }
  }

  if (!cursor) {
    const { data: exact, error: exactError } = await supabase.rpc("inbox_conversations");
    if (!exactError && exact) {
      const all = exact as ConversationRow[];
      return {
        rows: all.slice(0, limit),
        prefetched: all,
        exhausted: all.length <= limit,
        authoritative: all.length < 300,
      };
    }
    if (exactError) {
      warnFallbackOnce(
        "inbox_conversations",
        "[dms] inbox_conversations unavailable, using the table:",
        exactError.message
      );
    }
  }

  /* Table keyset. Null `last_message_at` sorts last, so the predicate must
     keep null rows reachable: after a stamped cursor they are all still
     ahead; after a null-stamp cursor only null rows with a smaller id are. */
  let query = supabase
    .from("conversations")
    .select(CONVERSATION_COLUMNS)
    .or(`user_a.eq.${userId},user_b.eq.${userId}`)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .order("id", { ascending: false })
    .limit(limit);
  if (cursor?.stamp) {
    query = query.or(
      `last_message_at.lt."${cursor.stamp}",and(last_message_at.eq."${cursor.stamp}",id.lt.${cursor.id}),last_message_at.is.null`
    );
  } else if (cursor) {
    query = query.or(`and(last_message_at.is.null,id.lt.${cursor.id})`);
  }
  const { data, error } = await query;
  if (error) throw error;
  const rows = (data || []) as ConversationRow[];
  return {
    rows,
    prefetched: rows,
    exhausted: rows.length < limit,
    authoritative: !cursor && rows.length < limit,
  };
}

/**
 * One inbox page, persisted locally (scoped notify) before it is returned.
 * `authoritative` is only claimed when a first page proves the whole inbox
 * was enumerated, which is the only licence to revoke omitted rows.
 */
export async function fetchConversationsPage(
  userId: string,
  options: { limit: number; cursor?: { stamp: string; id: string } | null }
): Promise<ConversationPage> {
  const cursor = options.cursor ?? null;
  return coordinated(
    `conversations-page:${userId}:${options.limit}:${cursor?.stamp ?? ""}:${cursor?.id ?? ""}`,
    async () => {
      const page = await networkFetchConversationsPage(userId, options);
      await saveConversations(userId, page.prefetched, page.authoritative).catch(() => {});
      return { rows: page.rows, exhausted: page.exhausted };
    }
  );
}

/**
 * The newest message in each conversation, keyed by conversation id.
 *
 * `inbox_message_previews` is one exact row per conversation. The fallback is
 * the old windowed read — 600 newest rows across every conversation — which is
 * correct unless one heavy thread fills the whole window, in which case the
 * quieter threads get no preview at all.
 */
async function networkFetchPreviews(
  conversationIds: string[]
): Promise<Record<string, DirectMessage>> {
  if (conversationIds.length === 0) return {};

  let rows: DirectMessage[] | null = null;

  if (Date.now() >= previewRpcUnavailableUntil) {
    const { data: rpcRows, error: rpcError } = await supabase.rpc("inbox_message_previews", {
      p_conversation_ids: conversationIds,
    });

    if (rpcError) {
      if (!missingInboxRpc(rpcError)) throw rpcError;
      previewRpcUnavailableUntil = Date.now() + PREVIEW_RPC_RETRY_MS;
      warnFallbackOnce(
        "inbox_message_previews",
        "[dms] preview RPC unavailable, windowing:",
        rpcError.message
      );
    } else {
      rows = (rpcRows as DirectMessage[] | null) ?? null;
    }
  }

  if (rows === null) {
    /* The windowed fallback takes the newest N messages across ALL asked
       conversations and keeps the first per conversation — so its limit
       must scale with the conversation count, or a busy few threads push
       quieter conversations' previews out of the window entirely (they
       then render with no preview until the RPC path recovers). 4x the
       conversation count (floor 600, cap 3000) keeps the window honest
       without turning the fallback into a table scan. */
    const { data, error } = await supabase
      .from("direct_messages")
      .select(MESSAGE_COLUMNS)
      .in("conversation_id", conversationIds)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(Math.min(3000, Math.max(600, conversationIds.length * 4)));

    if (error) throw error;
    rows = (data || []) as unknown as DirectMessage[];
    // A busy thread can fill the shared window. Resolve only the missing
    // previews with indexed LIMIT 1 reads; never invent an empty preview.
    const covered = new Set(rows.map(row => row.conversation_id));
    const missing = conversationIds.filter(id => !covered.has(id));
    const remaining = await mapInboxReads(missing, async id => {
      const result = await supabase.from("direct_messages").select(MESSAGE_COLUMNS)
        .eq("conversation_id", id).order("created_at", { ascending: false })
        .order("id", { ascending: false }).limit(1);
      if (result.error) throw result.error;
      return (result.data ?? []) as unknown as DirectMessage[];
    });
    rows.push(...remaining.flat());
  }

  const latest: Record<string, DirectMessage> = {};
  for (const message of rows || []) {
    if (!latest[message.conversation_id]) latest[message.conversation_id] = message;
  }
  return latest;
}

/**
 * Unread counts, one row per conversation.
 *
 * The old shape fetched every unread message ROW and counted them in JS, so a
 * 10k-message backlog pulled 10k rows on every inbox paint. The RPC does the
 * count in the database; the fallback keeps an unmigrated project working.
 */
async function networkFetchUnreadCounts(
  conversationIds: string[],
  userId: string
): Promise<Record<string, number>> {
  if (conversationIds.length === 0) return {};

  const { data, error } = await supabase.rpc("unread_message_counts", {
    conversation_ids: conversationIds,
  });

  const counts: Record<string, number> = {};

  if (!error && data) {
    for (const row of data as { conversation_id: string; unread: number }[]) {
      counts[row.conversation_id] = Number(row.unread) || 0;
    }
    return counts;
  }

  if (error) {
    warnFallbackOnce(
      "unread_message_counts",
      "[dms] unread RPC unavailable, using exact counts:",
      error.message
    );
  }

  if (error && !missingInboxRpc(error)) throw error;
  // Count on the server even on the no-RPC deployment. Reading unread rows
  // silently truncated large backlogs at PostgREST's row limit.
  const totals = await mapInboxReads(conversationIds, async id => {
    const result = await supabase.from("direct_messages")
      .select("id", { count: "exact", head: true })
      .eq("conversation_id", id).neq("sender_id", userId).is("read_at", null);
    if (result.error) throw result.error;
    if (result.count == null) throw new Error("Unread count is unavailable.");
    return result.count;
  });
  conversationIds.forEach((id, index) => { counts[id] = totals[index]; });
  return counts;
}

/** The participant on the other side of a conversation. */
export function otherParticipant(conversation: ConversationRow, userId: string): string {
  return conversation.user_a === userId ? conversation.user_b : conversation.user_a;
}

/** Which read-stamp column belongs to this user. */
export function readColumnFor(
  conversation: ConversationRow,
  userId: string
): "user_a_last_read_at" | "user_b_last_read_at" {
  return conversation.user_a === userId ? "user_a_last_read_at" : "user_b_last_read_at";
}

/* ---------------------------------------------------------------------------
 * One conversation
 * ------------------------------------------------------------------------ */

async function networkfetchConversation(conversationId: string): Promise<ConversationRow | null> {
  const { data, error } = await supabase
    .from("conversations")
    .select(CONVERSATION_COLUMNS)
    .eq("id", conversationId)
    .maybeSingle();

  if (error) {
    if (error.code !== "PGRST116") console.warn("[dms] conversation fetch failed:", error.message);
    throw error;
  }
  return (data as ConversationRow) ?? null;
}

/**
 * The transcript, newest page first.
 *
 * Fetched descending so a long thread returns its most recent messages rather
 * than its oldest, then reversed for display. `limit` is the page; the caller
 * loads more by asking for the slice before the oldest it holds.
 */
let messageEditColumnAvailable = true;
async function networkfetchMessages(
  conversationId: string,
  limit = 60,
  before?: MessageCursor | null
): Promise<DirectMessage[]> {
  const request = (includeEdit: boolean) => {
    let query = supabase.from("direct_messages")
      .select(MESSAGE_COLUMNS + (includeEdit ? ",edited_at" : ""))
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false }).limit(limit);
    // UUID breaks ties where multiple messages share a timestamp.
    if (before) query = query.or(`created_at.lt."${before.created_at}",and(created_at.eq."${before.created_at}",id.lt.${before.id})`);
    return query;
  };
  let { data, error } = await request(messageEditColumnAvailable);
  if (error && ["42703", "PGRST204"].includes(error.code) && error.message.includes("edited_at")) {
    messageEditColumnAvailable = false;
    ({ data, error } = await request(false));
  }
  // An error is not an empty page. The caller keeps its cached transcript and
  // the retry affordance; otherwise a transient failure silently ends history.
  if (error) throw error;
  return ((data || []) as unknown as DirectMessage[]).reverse();
}

/** One message by id — used to reconcile a realtime insert. */
export async function fetchMessage(messageId: string): Promise<DirectMessage | null> {
  const { data } = await supabase.from("direct_messages").select(MESSAGE_COLUMNS).eq("id", messageId).maybeSingle();
  return (data as unknown as DirectMessage) ?? null;
}

/* ---------------------------------------------------------------------------
 * Sending
 * ------------------------------------------------------------------------ */

/**
 * A plain text DM. The notification row is written by the database trigger.
 *
 * `clientId` is the sender's own id for this message — the same id the outbox
 * entry carries, generated once per tap and kept across every retry, restart and
 * reconnect. It is sent so a retried insert cannot duplicate the message: the
 * unique index in 202610140002 refuses the second insert, and this function then
 * reads the message the first attempt actually wrote and reports success. That is
 * the difference between "the reply went out and we lost the receipt" and "the
 * recipient got it twice".
 *
 * A deployment that has not applied that migration yet has no `client_id`
 * column; the write then fails with 42703 / PGRST204 and is retried without it,
 * which is exactly the old behaviour rather than a broken send.
 */
export async function sendMessage(input: {
  conversationId: string;
  senderId: string;
  content: string;
  replyToId?: string | null;
  /** Stable per-message id from the sender. Retries reuse it. */
  clientId?: string | null;
}): Promise<{ ok: true; message: DirectMessage } | { ok: false; error: string }> {
  if (!isOnline()) return { ok: false, error: "You look offline. Check your connection and try again." };
  const row: Record<string, unknown> = {
    conversation_id: input.conversationId,
    sender_id: input.senderId,
    content: input.content,
    reply_to_id: input.replyToId ?? null,
  };
  const clientId = typeof input.clientId === "string" ? input.clientId.slice(0, 64) : null;
  if (clientId) {
    row.client_id = clientId;
    const Crypto = require("expo-crypto") as typeof import("expo-crypto");
    const hex = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `${input.senderId}:${clientId}`);
    row.id = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(clientId)?clientId:`${hex.slice(0,8)}-${hex.slice(8,12)}-5${hex.slice(13,16)}-a${hex.slice(17,20)}-${hex.slice(20,32)}`;
  }

  const insert = (payload: Record<string, unknown>) =>
    withReachability(() => supabase.from("direct_messages").insert(payload).select(MESSAGE_COLUMNS).single());

  let { data, error } = await insert(row);

  if (error && clientId && columnMissing(error)) {
    const withoutClientId = { ...row };
    delete withoutClientId.client_id;
    const retry = await insert(withoutClientId);
    data = retry.data;
    error = retry.error;
  }

  if (error && clientId && isDuplicate(error)) {
    /* The server already has this message: the first attempt committed and the
       answer was lost. Reading it back is how the caller learns the id and stops
       the outbox from sending anything else for this entry. */
    const existing = await supabase.from("direct_messages").select(MESSAGE_COLUMNS)
      .eq("conversation_id", input.conversationId).eq("sender_id",input.senderId).eq("id",row.id as string).maybeSingle();
    if (existing.data) {
      const message = { ...(existing.data as unknown as Record<string, unknown>), client_id: clientId } as unknown as DirectMessage;
      publishCommittedMessage(input.senderId, message);
      return { ok: true, message };
    }
    return { ok: false, error: safeErrorMessage(error, "Couldn't send that message.") };
  }

  if (error) {
    return { ok: false, error: safeErrorMessage(error, "Couldn't send that message.") };
  }
  if (!data || typeof data !== "object") return { ok: false, error: "Message delivery was not confirmed. Try again." };
  const message = { ...(data as Record<string, unknown>), client_id: clientId } as unknown as DirectMessage;
  publishCommittedMessage(input.senderId, message);
  return { ok: true, message };
}

/** True when the database (or PostgREST's schema cache) has no `client_id` yet. */
function columnMissing(error: { code?: string | null; message?: string | null }): boolean {
  return (
    error.code === "42703" ||
    error.code === "PGRST204" ||
    /could not find the 'client_id' column|column "client_id" of relation/i.test(error.message ?? "")
  );
}

/** True for the unique-index violation the client id exists to cause. */
function isDuplicate(error: { code?: string | null; message?: string | null }): boolean {
  return error.code === "23505" || /duplicate key/i.test(error.message ?? "");
}

/**
 * Sends a view-once photo, in the order the web client sends one.
 *
 *   1. Upload to `view-once/<sender id>/…`. That owner segment is what
 *      `/api/cloudinary/destroy` reads to decide who may delete the asset, which
 *      is why the rollback below can clean up after a failed send and nobody
 *      else can.
 *   2. `send_chat_photo` atomically grants the permanent chat receipt, uses
 *      the included photo on Premium/Gold or charges Free ten coins, and
 *      inserts the message and ledger entry together.
 *   3. The server always stores `is_view_once: true`; a client cannot turn
 *      a chat photo into a permanent photo. `/api/photos/view` consumes it.
 *
 * A failed send discards the upload. A lost-response retry uses the same
 * client id and asset URL, so it cannot insert or charge twice.
 */
export async function sendPhotoMessage(input: {
  conversationId: string;
  senderId: string;
  image: LocalImage;
  accessToken: string;
  caption?: string | null;
  replyToId?: string | null;
  /** Editor-chosen upload tier (lib/photoEdit). Default stays the fast tier. */
  quality?: PhotoQuality;
  /** Stable across retries of the same picked photo; server-side idempotency. */
  clientId?: string;
  uploadedAsset?: UploadedAsset;
  onUploaded?: (asset: UploadedAsset)=>Promise<void>;
}): Promise<{ ok: true; message: DirectMessage } | { ok: false; error: string }> {
  const version=accountGeneration();
  const guard=()=>assertLocalAccount(input.senderId,version);
  guard();
  let uploaded: UploadedAsset;
  if(input.uploadedAsset) uploaded=input.uploadedAsset;
  else {

  /* The editor's quality toggle lands here: standard keeps the historical
     fast view-once tier (1280px, 0.65); HD keeps up to 2048px at 0.88 for
     senders who picked detail over speed. Same pipeline either way. */
  const profile = QUALITY_PROFILES[input.quality ?? "standard"];
  let imageToUpload: LocalImage;
  try { imageToUpload = await prepareImage(input.image, { maxDim: profile.maxWidth, quality: profile.compress }); }
  catch (error) { return { ok: false, error: safeErrorMessage(error, "Couldn't prepare this photo safely.") }; }


  try {
    uploaded = await uploadImage(imageToUpload, `${CLOUDINARY_FOLDERS.viewOnce}/${input.senderId}`, input.accessToken, { prepared: true });
  } catch (cause) {
    return { ok: false, error: safeErrorMessage(cause, "Couldn't upload that photo.") };
  } finally {
    if (imageToUpload.uri !== input.image.uri) {
      void FileSystem.deleteAsync(imageToUpload.uri, { idempotent: true }).catch(() => {});
    }
  }

  }
  guard();
  await input.onUploaded?.(uploaded);
  /* One atomic server transaction: permanent chat receipt, membership photo
     allowance or 10-coin Free charge, message row and ledger. The client id
     makes a lost-response retry replay the same message instead of charging or
     inserting twice. */
  const { data, error } = await supabase.rpc("send_chat_photo", {
    p_conversation_id: input.conversationId,
    p_asset_url: uploaded.url,
    p_client_id: input.clientId ?? randomId(),
    p_caption: input.caption?.trim() ? input.caption.trim() : null,
    p_reply_to: input.replyToId ?? null,
  });

  if (error) {
    if(!isTransportError(error)) await discardUpload(uploaded.url, input.accessToken);
    return { ok: false, error: safeErrorMessage(error, "Couldn't send that photo.") };
  }
  const result = data as { success?: boolean; message?: DirectMessage; error?: string } | null;
  if (!result?.success || !result.message) {
    await discardUpload(uploaded.url, input.accessToken);
    return { ok: false, error: result?.error ?? "Couldn't send that photo." };
  }
  return { ok: true, message: result.message };
}

/** A sticker or GIF — an ordinary DM carrying `media_url` + `media_kind`. */
export async function sendMediaMessage(input: {
  conversationId: string;
  senderId: string;
  kind: "gif" | "sticker";
  clientId?: string;
  url: string;
  width?: number | null;
  height?: number | null;
  replyToId?: string | null;
}): Promise<{ ok: true; message: DirectMessage | null } | { ok: false; error: string }> {
  const row={...(input.clientId?{id:input.clientId,client_id:input.clientId}:{}),conversation_id:input.conversationId,sender_id:input.senderId,content:null,reply_to_id:input.replyToId??null,media_url:input.url,media_kind:input.kind,media_width:input.width??null,media_height:input.height??null};
  const insert=(value:Record<string,unknown>)=>supabase.from("direct_messages").insert(value).select("*").single();
  let {data,error}=await insert(row);
  if(error&&input.clientId&&columnMissing(error)){const legacy={...row};delete legacy.client_id;({data,error}=await insert(legacy));}
  if(error&&input.clientId&&isDuplicate(error)){const old=await supabase.from("direct_messages").select(MESSAGE_COLUMNS).eq("id",input.clientId).eq("sender_id",input.senderId).maybeSingle();if(old.data)return{ok:true,message:old.data as unknown as DirectMessage};}
  if(error)return{ok:false,error:safeErrorMessage(error,"Couldn't send that.")};
  return {ok:true,message:(data as unknown as DirectMessage|null)??null};
}

/**
 * Uploads and sends a voice note, in the order the database insists on.
 *
 *  1. The object goes into the private `voice-messages` bucket at
 *     `<conversation_id>/<uuid>.<ext>`. That first path segment is not
 *     decorative: the bucket's storage policies parse it back out to decide
 *     whether the caller is a participant, so a note uploaded under a different
 *     prefix is refused.
 *  2. `send_voice_note` creates the free message row and stores the waveform
 *     in one transaction, defaulting to view-once. Doing it as "upload,
 *     then insert" from the client is what used to charge for a note that never
 *     arrived.
 *
 * A failed RPC removes the object again, so the bucket does not accumulate
 * orphans nobody can see.
 */
export async function sendVoiceNote(input: {
  conversationId: string;
  recording: VoiceRecording;
  storagePath?: string;
  senderId?: string;
  beforeCommit?: () => Promise<void>;
  onDefinitiveRefusal?: () => Promise<void>;
  caption?: string | null;
  replyToId?: string | null;
}): Promise<{ ok: true; message: DirectMessage | null } | { ok: false; error: string }> {
  const version=accountGeneration();
  const assertSender=()=>{if(input.senderId)assertLocalAccount(input.senderId,version)};
  assertSender();
  const durationMs = Math.round(input.recording.durationMs);
  if (!input.conversationId || !input.recording.uri) {
    return { ok: false, error: "That recording is no longer available. Please record it again." };
  }
  if (!Number.isFinite(durationMs) || durationMs < 250) {
    return { ok: false, error: "That recording is too short to send." };
  }

  const extension = input.recording.extension.replace(/[^a-z0-9]/gi, "").toLowerCase() || "m4a";
  const path = input.storagePath ?? `${input.conversationId}/${randomId()}.${extension}`;
  if (!path.startsWith(`${input.conversationId}/`) || !/^[a-zA-Z0-9_./-]+$/.test(path)) return {ok:false,error:"Invalid saved recording path."};
  if (input.storagePath) {
    const existing = await supabase.from("direct_messages").select(MESSAGE_COLUMNS).eq("conversation_id",input.conversationId).eq("audio_path",path).maybeSingle();
    if(existing.error) return {ok:false,error:existing.error.message};
    if(existing.data)return {ok:true,message:existing.data as unknown as DirectMessage};
  }
  let uploaded = false;
  let committed = false;

  try {
    /* Browsers can hand Storage a Blob. A native Expo recording is a private
       file:// URI, though; passing a browser Blob-shaped value here is not
       reliable on Android or iOS. Read the file as base64 and hand Storage an
       ArrayBuffer, which is one of its explicitly supported upload bodies. */
    const body = input.recording.blob ?? (await uriToArrayBuffer(input.recording.uri));
    assertSender();
    const { error: uploadError } = await supabase.storage
      .from("voice-messages")
      .upload(path, body, {
        contentType: input.recording.mimeType || "audio/mp4",
        upsert: false,
      });

    if (uploadError && !(input.storagePath && /already exists|duplicate|409/i.test(uploadError.message))) {
      if (isTransportError(uploadError)) reportUnreachable(uploadError);
      else reportReachable();
      return { ok: false, error: describeVoiceFailure(uploadError.message) };
    }
    reportReachable();
    uploaded = true;

    assertSender();
    await input.beforeCommit?.();
    assertSender();
    const { data: sent, error: sendError } = await supabase.rpc("send_voice_note", {
      target_conversation_id: input.conversationId,
      storage_path: path,
      duration_ms: durationMs,
      waveform: input.recording.waveform,
      mime_type: input.recording.mimeType || "audio/mp4",
      caption: input.caption?.trim() ? input.caption.trim() : null,
      reply_to: input.replyToId ?? null,
      // Explicit review choice; missing mode remains view-once.
      view_once: input.recording.viewOnce !== false,
    });

    if (sendError) {
      if (!isTransportError(sendError)) await input.onDefinitiveRefusal?.();
      if (isTransportError(sendError)) reportUnreachable(sendError);
      else reportReachable();
      return { ok: false, error: describeVoiceFailure(sendError.message) };
    }

    reportReachable();
    committed = true;
    const row = Array.isArray(sent) ? sent[0] : sent;
    return { ok: true, message: (row as unknown as DirectMessage | null) ?? null };
  } catch (cause) {
    if (isTransportError(cause)) reportUnreachable(cause);
    else reportReachable();
    const message = cause instanceof Error ? cause.message : String(cause);
    return { ok: false, error: message.startsWith("Delivery confirmation is pending") ? message : describeVoiceFailure(message) };
  } finally {
    /* Upload and RPC are one client-side unit. If either fails, do not leave a
       private object that can never be referenced by a message row. */
    if (uploaded && !committed && !input.storagePath) {
      try {
        await supabase.storage.from("voice-messages").remove([path]);
      } catch {
        /* Cleanup is best effort; the original send error is more useful. */
      }
    }
  }
}

/** Turns the storage layer's failures into sentences. Ported from the chat page. */
export function describeVoiceFailure(message: string): string {
  const text = message.toLowerCase();
  if (text.includes("send_voice_note") || text.includes("pgrst202") || text.includes("could not find the function")) {
    return "Voice notes aren't available on this server yet. Please update the app.";
  }
  if (text.includes("row-level security") || text.includes("permission")) {
    return "You don't have permission to send a voice note in this chat.";
  }
  if (text.includes("maximum allowed size") || text.includes("too large")) {
    return "That voice note is too long to upload.";
  }
  if (text.includes("insufficient")) {
    return "You don't have enough coins to send a voice note.";
  }
  return "Couldn't send that voice note. Please try again.";
}

/** A UUID v4 without pulling a dependency: crypto.randomUUID when available. */
export function randomId(): string {
  const globalCrypto = globalThis.crypto as { randomUUID?: () => string } | undefined;
  if (globalCrypto?.randomUUID) return globalCrypto.randomUUID();

  /* RFC 4122 shape, and only used as a storage object name — uniqueness within
     one bucket path is the entire requirement. */
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (char) => {
    const random = (Math.random() * 16) | 0;
    const value = char === "x" ? random : (random & 0x3) | 0x8;
    return value.toString(16);
  });
}

/**
 * Reads an Expo recording into bytes that Supabase Storage can upload on both
 * platforms. `fetch(file://...).blob()` works in some development clients but
 * produces an unusable body in others, especially on Android; the native file
 * system's base64 reader is consistent there.
 */
async function uriToArrayBuffer(uri: string): Promise<ArrayBuffer> {
  if (!uri.startsWith("file://") && !uri.startsWith("content://")) {
    const response = await fetch(uri);
    if (!response.ok) throw new Error(`Couldn't read recording (${response.status}).`);
    return response.arrayBuffer();
  }

  const info = await FileSystem.getInfoAsync(uri);
  if (!info.exists) throw new Error("The temporary recording file is missing.");

  const base64 = await FileSystem.readAsStringAsync(uri, {
    encoding: FileSystem.EncodingType.Base64,
  });
  return decodeBase64(base64);

}

/** Cooperative decoder so a long local recording cannot monopolize the JS/UI thread. */
async function decodeBase64(value: string): Promise<ArrayBuffer> {
  const input = value.replace(/\s/g, "");
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const lookup = new Uint8Array(128);
  lookup.fill(255);
  for (let index = 0; index < alphabet.length; index += 1) {
    lookup[alphabet.charCodeAt(index)] = index;
  }

  const outputLength = Math.max(0, Math.floor((input.length * 3) / 4) - (input.endsWith("==") ? 2 : input.endsWith("=") ? 1 : 0));
  const bytes = new Uint8Array(outputLength);
  let outputIndex = 0;

  for (let index = 0; index < input.length; index += 4) {
    const a = lookup[input.charCodeAt(index)] ?? 0;
    const b = lookup[input.charCodeAt(index + 1)] ?? 0;
    const c = lookup[input.charCodeAt(index + 2)] ?? 0;
    const d = lookup[input.charCodeAt(index + 3)] ?? 0;
    const first = (a << 2) | (b >> 4);
    const second = ((b & 15) << 4) | (c >> 2);
    const third = ((c & 3) << 6) | d;

    if (outputIndex < bytes.length) bytes[outputIndex++] = first;
    if (outputIndex < bytes.length) bytes[outputIndex++] = second;
    if (outputIndex < bytes.length) bytes[outputIndex++] = third;

    /* Yield every ~192 KB of decoded audio. The upload can take its time, but
       scrolling, typing and animations keep getting JS turns while it prepares. */
    if (index > 0 && index % 262_144 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  return bytes.buffer;
}

/* ---------------------------------------------------------------------------
 * Read receipts, delivery ticks, unlocks
 * ------------------------------------------------------------------------ */

/** Stamps this user's read column on the conversation row. */
export async function stampConversationRead(
  conversationId: string,
  userId: string,
  conversation: ConversationRow | null
): Promise<void> {
  const readColumn = conversation
    ? readColumnFor(conversation, userId)
    : "user_a_last_read_at";

  const { error } = await supabase
    .from("conversations")
    .update({ [readColumn]: new Date().toISOString() })
    .eq("id", conversationId);

  if (error) console.warn("[dms] conversation stamp failed:", error.message);
}

/** Marks incoming messages delivered. */
export async function markDelivered(messageIds: string[]): Promise<void> {
  if (!await acknowledgeMessages(messageIds, false)) console.warn("[dms] delivery receipt deferred");
}

/** Marks incoming messages read, and stamps the conversation. */
export async function markRead(messageIds: string[]): Promise<void> {
  if (!await acknowledgeMessages(messageIds, true)) console.warn("[dms] read receipt deferred");
}

/* ---------------------------------------------------------------------------
 * THE UNLOCK — the three-state read, and why it has to be three
 * ------------------------------------------------------------------------ */

/**
 * Has this user bought this conversation?
 *
 * `true` / `false` / `null`, where `null` means "nobody could tell us".
 *
 * The old version was `return Boolean(data)` with `error` discarded. A query
 * that failed returned `Boolean(null)` — `false` — so a dropped connection read
 * as "you have not paid", the screen locked a conversation the user had already
 * bought, and the header said "Locked · 40 coins" over their own messages. The
 * web chat page avoids exactly this by recording `unlockResult.error` separately
 * (see `app/chat/[conversationId]/page.tsx`, `gateFailure`) so that a verification
 * failure can never masquerade as a paywall.
 *
 * The answer is cached per user+conversation. `chat_unlocks` rows are permanent
 * — the RPC inserts one and nothing deletes it — so a cached `true` stays true,
 * and it is what makes an unlocked thread stay unlocked across a restart, an
 * offline launch and a reconnect.
 */
export async function isChatUnlocked(conversationId: string, userId: string): Promise<boolean | null> {
  const key = unlockCacheKey(userId, conversationId);
  const result = await cached<boolean>({
    key,
    loader: async () => {
      const { data, error } = await supabase
        .from("chat_unlocks")
        .select("id")
        .eq("user_id", userId)
        .eq("conversation_id", conversationId)
        .maybeSingle();
      if (error) throw error;
      return Boolean(data);
    },
  });

  // A cached "yes" is authoritative even when the refresh failed: the row is
  // permanent server-side, so a failed check must never revoke it.
  if (result.data === true) return true;
  if (result.data === false && !result.stale) return false;
  if (result.data === false && result.stale) return null;
  return null;
}

function unlockCacheKey(userId: string, conversationId: string) {
  return `chat-unlock:${userId}:${conversationId}`;
}

/**
 * What this DEVICE already knows about the paid unlock, with no network call at
 * all: `true` only when a cached `true` exists.
 *
 * The inbox needs this because its own unlock check is a bulk read that can be
 * stale or can fail; a conversation bought a minute ago must not keep wearing a
 * price tag in the list until that read happens to succeed. A miss answers
 * `false` — meaning "this device knows nothing", which the caller must treat as
 * not-locked, never as locked.
 */
export async function readCachedUnlock(userId: string, conversationId: string): Promise<boolean> {
  const entry = await readCache<boolean>(unlockCacheKey(userId, conversationId));
  return entry?.data === true;
}

/**
 * Records an unlock locally the instant the server grants it.
 *
 * Called from `unlockChat` below, so every path that spends the coins also
 * primes the cache — the screen, a notification deep link, a retry after an
 * app restart.
 */
export async function primeUnlockCache(userId: string, conversationId: string): Promise<void> {
  await writeCache(unlockCacheKey(userId, conversationId), true);
}

/**
 * Are these two accounts friends?
 *
 * Both row directions, because that is what the database asks:
 * `can_send_free_message` in 202609170001 matches
 * `(f.user_id = me and f.friend_id = them) OR (f.user_id = them and f.friend_id = me)`.
 * This used to query one direction only, so a friendship stored the other way
 * round read as "not friends" — which, on a screen that locks non-friends, is a
 * paywall shown to two people who are already friends.
 *
 * Three-state for the same reason as `isChatUnlocked`.
 */
export async function areFriends(userId: string, otherId: string): Promise<boolean | null> {
  const key = `friendship:${userId}:${otherId}`;
  const result = await cached<boolean>({
    key,
    loader: async () => {
      const { data, error } = await supabase
        .from("friends")
        .select("id")
        .or(
          `and(user_id.eq.${userId},friend_id.eq.${otherId}),and(user_id.eq.${otherId},friend_id.eq.${userId})`
        )
        .limit(1);
      if (error) throw error;
      return (data ?? []).length > 0;
    },
  });

  if (result.data === true) return true;
  if (result.data === false && !result.stale) return false;
  return null;
}

/**
 * The third arm of the server's free-tier predicate: the sender of a
 * still-pending friend request may write in their own thread for free
 * (`can_send_free_message`, 202609170001), which is what makes the first
 * message of a new whisper free rather than immediately paywalled.
 */
export async function hasPendingRequestTo(userId: string, otherId: string): Promise<boolean | null> {
  const key = `pending-request:${userId}:${otherId}`;
  const result = await cached<boolean>({
    key,
    loader: async () => {
      const { data, error } = await supabase
        .from("friend_requests")
        .select("id")
        .eq("sender_id", userId)
        .eq("receiver_id", otherId)
        .eq("status", "pending")
        .maybeSingle();
      if (error) throw error;
      return Boolean(data);
    },
  });

  if (result.data === true) return true;
  if (result.data === false && !result.stale) return false;
  return null;
}

/**
 * Everything the composer's lock state is allowed to depend on, in one call.
 *
 * `unlocked` and `canSendFree` are the only inputs; when either is `null` the
 * caller must NOT lock (see `app/conversation.tsx`). The database enforces the
 * real rule in the `direct_messages` INSERT policy, so a client that is
 * momentarily unsure loses nothing by staying optimistic — it gets a refusal on
 * the send, which is a recoverable state — while a client that guesses "locked"
 * blocks someone from a conversation they own.
 */
export async function chatGate(input: {
  conversationId: string;
  userId: string;
  otherId: string;
}): Promise<{ unlocked: boolean | null; isFriend: boolean | null; canSendFree: boolean | null }> {
  const [unlocked, isFriend] = await Promise.all([
    isChatUnlocked(input.conversationId, input.userId),
    areFriends(input.userId, input.otherId),
  ]);
  /* There is no free-text trial any more (2026-11-18). A locked conversation
     opens on its FIRST message when the day's new-chat allowance has room — the
     insert trigger grants the unlock before it admits the row — so a locked
     thread is not a closed composer. `canSendFree` therefore mirrors the unlock
     read: only an unknown answer stays `null`, and the caller keeps the composer
     open either way and lets the server refuse with `daily_chat_limit`. */
  const canSendFree = unlocked === null ? null : true;

  return { unlocked, isFriend, canSendFree };
}

/**
 * Spends the 40 coins that open a conversation. Returns the new balance.
 *
 * The unlock is written to the local cache on success, because `chat_unlocks`
 * rows are permanent and every surface that reads the gate — the thread, the
 * inbox row, the header — should agree without three round trips.
 */
export async function unlockChat(conversationId: string): Promise<{ balance: number }> {
  const { data, error } = await supabase.rpc("unlock_chat_with_coins", {
    target_conversation_id: conversationId,
  });
  if (error) throw error;

  let userId: string | undefined;
  try {
    const { data } = await authRequest("getSession", () => supabase.auth.getSession());
    userId = data.session?.user?.id;
  } catch (sessionError) {
    /* The server has already committed the unlock. A transient local session
       read must not turn a successful purchase into a failed UI action. */
    console.warn("[dms] unlock succeeded, but the local session could not be read:", sessionError);
  }
  if (userId) {
    await primeUnlockCache(userId, conversationId);
    // The thread is now permanently writable, so every other arm of the gate is
    // moot: drop this user's relationship caches so the next read starts clean
    // rather than carrying a stale "not friends" from before the request was
    // accepted.
    await dropCachePrefix(`pending-request:${userId}:`);
    await dropCachePrefix(`friendship:${userId}:`);
  }

  return { balance: Number(data ?? 0) };
}

/** Clears expired pins on chat open — the lazy sweep the schema documents. */
export async function sweepExpiredPins(conversationId: string): Promise<void> {
  await supabase.rpc("sweep_expired_pins", { target_conversation_id: conversationId });
}

/* --------------------------------------------------------------------------- *
 * Pins — `pinned_messages` (migration 202608070001).
 *
 * One row per pinned message per conversation, written with who pinned it and
 * an optional `expires_at`; the sweep above reaps expired rows when a thread
 * opens. The web chat overlays a bar under the header cycling through them —
 * the native screen does the same.
 * -------------------------------------------------------------------------- */

/** How long a pin can live. `null` is "until I remove it" — no expiry. */
export const PIN_DURATIONS: { label: string; hours: number | null }[] = [
  { label: "24 hours", hours: 24 },
  { label: "7 days", hours: 24 * 7 },
  { label: "30 days", hours: 24 * 30 },
  { label: "until I remove it", hours: null },
];

export async function fetchPinnedMessageIds(conversationId: string): Promise<Set<string>> {
  const { data, error } = await supabase
    .from("pinned_messages")
    .select("message_id")
    .eq("conversation_id", conversationId);

  if (error) {
    console.warn("[dms] pinned fetch failed:", error.message);
    return new Set();
  }
  return new Set((data || []).map((row) => (row as { message_id: string }).message_id));
}

export async function pinMessage(
  conversationId: string,
  messageId: string,
  pinnedBy: string,
  durationHours: number | null
): Promise<{ ok: boolean; error?: string }> {
  const expiresAt = durationHours === null ? null : new Date(Date.now() + durationHours * 3_600_000).toISOString();

  const { error } = await supabase.from("pinned_messages").insert({
    conversation_id: conversationId,
    message_id: messageId,
    pinned_by: pinnedBy,
    expires_at: expiresAt,
  });

  return error ? { ok: false, error: safeErrorMessage(error, "Couldn't pin that message.") } : { ok: true };
}

export async function unpinMessage(
  conversationId: string,
  messageId: string
): Promise<{ ok: boolean; error?: string }> {
  const { error } = await supabase
    .from("pinned_messages")
    .delete()
    .eq("conversation_id", conversationId)
    .eq("message_id", messageId);

  return error ? { ok: false, error: safeErrorMessage(error, "Couldn't unpin that message.") } : { ok: true };
}

/* ---------------------------------------------------------------------------
 * View-once media
 * ------------------------------------------------------------------------ */

/**
 * Claims a view-once photo.
 *
 * Through `/api/photos/view` under the caller's JWT, not a storage URL: the
 * route records the view, deletes the object and nulls `image_path` in the same
 * breath. A direct download would leave the photo retrievable forever, which is
 * the opposite of what "view once" promised the person who sent it.
 */
export async function claimPhoto(
  messageId: string,
  accessToken: string
): Promise<{ uri: string } | { error: string }> {
  return claimViewOnce("/api/photos/view", { messageId }, accessToken, "photo");
}

/** Claims a voice note's audio bytes. Same route rules as the photo. */
/** Claims a voice note's audio bytes. Same route rules as the photo. */
export async function claimAudio(
  message: DirectMessage,
  accessToken: string,
  options?:{wifiOnly?:boolean},
): Promise<{ uri: string } | { error: string }> {
  if (!message.audio_path && !message.media_url) {
    return { error: "That voice note is no longer available." };
  }
  const owner=localAccount();
  if (message.is_view_once || message.audio_viewed_at || !owner) return claimViewOnce("/api/audio/view", { messageId: message.id }, accessToken, "voice note");
  try {
    const uri=await resolveMedia({owner,id:`voice:${message.id}`,kind:"voice",conversationId:message.conversation_id,messageId:message.id,durationMs:message.audio_duration_ms??undefined,extension:"m4a",wifiOnly:options?.wifiOnly,source:async(signal)=>{
      const claimed=await claimViewOnce("/api/audio/view",{messageId:message.id},accessToken,"voice note",signal);
      if("error" in claimed)throw new Error(claimed.error);return claimed.uri;
    }});return {uri};
  }catch(error){return {error:error instanceof Error?error.message:"Couldn't load this voice note."};}
}

/**
 * The one claim request, shared by both view-once kinds.
 *
 * The route answers with the bytes on success and with `{ error }` JSON on
 * every refusal — expired, already viewed, not a participant, missing — and the
 * distinction matters to the user: "you already viewed this" is not a network
 * failure. Both shapes are parsed here so the screens only ever see one.
 */
async function claimViewOnce(
  path: string,
  body: Record<string, unknown>,
  accessToken: string,
  label: string,
  signal?:AbortSignal,
): Promise<{ uri: string } | { error: string }> {
  const controller=new AbortController();
  const abort=()=>controller.abort();signal?.addEventListener("abort",abort,{once:true});if(signal?.aborted)controller.abort();
  const timer=setTimeout(()=>controller.abort(),20_000);
  try {
    const res = await fetch(`${apiBase()}${path}`, {
      method: "POST", signal: controller.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      return { error: json.error || `That ${label} is no longer available.` };
    }

    const contentType = res.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const json = (await res.json()) as { url?: string; error?: string };
      if (json.error) return { error: json.error };
      if (json.url) return { uri: json.url };
      return { error: `That ${label} is no longer available.` };
    }

    // Fast path: if server streams bytes, write to cache file instead of huge data URI
    // This is much faster to render and avoids memory bloat on large view-once photos
    const blob = await res.blob();
    try {
      const dataUri = await blobToDataUri(blob, contentType || undefined);
      // Extract base64 part
      const commaIndex = dataUri.indexOf(",");
      const base64 = commaIndex >= 0 ? dataUri.slice(commaIndex + 1) : "";
      if (base64 && FileSystem.cacheDirectory) {
        const ext = contentType.includes("audio") ? "m4a" : contentType.includes("png") ? "png" : "jpg";
        const fileName = `${FileSystem.cacheDirectory}viewonce-${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
        await FileSystem.writeAsStringAsync(fileName, base64, {
          encoding: FileSystem.EncodingType.Base64,
        });
        return { uri: fileName };
      }
      // Fallback to data URI if file write fails
      return { uri: dataUri };
    } catch {
      // Fallback to data URI on any file error
      return { uri: await blobToDataUri(blob, contentType || undefined) };
    }
  } catch {
    return { error: controller.signal.aborted ? "This download took too long. Tap to retry." : "Couldn't open that. Check your connection." };
  } finally { clearTimeout(timer);signal?.removeEventListener("abort",abort); }
}

/** A `data:` URI fallback for a blob when a cached file cannot be written. */
export async function blobToDataUri(blob: Blob, mimeType?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result ?? `data:${mimeType};base64,`));
    reader.readAsDataURL(blob);
  });
}

/* ===========================================================================
 * Delete for me
 *
 * The web chat only knows "delete for everyone" (the sender taking a message
 * back through /api/chat/delete-message). A per-account hide has no column on
 * `direct_messages`, so the native "Delete for me" is a device-local tombstone:
 * the message id is recorded here and filtered from the thread before it is
 * built. Honest scope: it survives app restarts on this phone, and the other
 * person — like a web session of the same account — keeps the message. The
 * set is capped so a chat-hoarder cannot grow AsyncStorage without bound.
 * ======================================================================== */

const HIDDEN_MESSAGES_CAP = 1000;
const hiddenMessagesKey = (userId: string) => `whisper:hidden-messages:v1:${userId}`;

async function readHiddenMessages(userId: string): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(hiddenMessagesKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === "string")
      : [];
  } catch {
    return [];
  }
}

/** Every message this device has "deleted for me", newest first. */
export async function fetchHiddenMessageIds(userId: string): Promise<Set<string>> {
  return new Set(await readHiddenMessages(userId));
}

/** Tombstones one message for this device; a repeated hide is a no-op. */
export async function hideMessageForMe(userId: string, messageId: string): Promise<Set<string>> {
  const current = await readHiddenMessages(userId);
  if (current.includes(messageId)) return new Set(current);
  const next = [messageId, ...current].slice(0, HIDDEN_MESSAGES_CAP);
  try {
    await AsyncStorage.setItem(hiddenMessagesKey(userId), JSON.stringify(next));
  } catch {
    /* Storage refusing the tombstone only means the message reappears on the
       next launch; the in-memory hide for this session still stands. */
  }
  return new Set(next);
}

export async function fetchConversations(userId:string):Promise<ConversationRow[]> {
 return coordinated(`conversations:${userId}`,async()=>{const {rows,authoritative}=await networkfetchConversations(userId);await saveConversations(userId,rows,authoritative).catch(()=>{});return rows;});
}

export async function fetchConversation(conversationId:string):Promise<ConversationRow|null> {
 const owner=localAccount();if(!isOnline())return owner?localConversation(owner,conversationId):null;
 return coordinated(`conversation:${owner}:${conversationId}`,async()=>{const row=await networkfetchConversation(conversationId);if(owner){if(row)await saveConversations(owner,[row]);else await revokeConversation(owner,conversationId);}return row;});
}

export async function fetchMessages(conversationId:string,limit=60,before?:MessageCursor|null):Promise<DirectMessage[]> {
 const owner=localAccount();return coordinated(`messages:${owner}:${conversationId}:${limit}:${before?.created_at??''}:${before?.id??''}`,async()=>{
 const rows=await networkfetchMessages(conversationId,limit,before);if(owner){await saveTranscript(owner,conversationId,rows);const saved=await readStoredMessages(owner,conversationId,rows.map(row=>row.id));if(saved.length||!rows.length)return saved;}return rows;
 });
}

/**
 * Only the server messages NEWER than a local cursor, oldest first.
 *
 * This is the incremental half of the before-cursor paging above: a chat
 * whose transcript is already local must never re-download its newest page
 * just to learn nothing changed. One narrow query (usually zero rows)
 * replaces the 60-row refetch on every open/reconnect, and the rows are
 * persisted through the same saveTranscript path before they are returned.
 */
async function networkfetchMessagesAfter(
  conversationId: string,
  after: MessageCursor,
  limit = 60
): Promise<DirectMessage[]> {
  const request = (includeEdit: boolean) => {
    let query = supabase.from("direct_messages")
      .select(MESSAGE_COLUMNS + (includeEdit ? ",edited_at" : ""))
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true }).limit(limit);
    query = query.or(`created_at.gt."${after.created_at}",and(created_at.eq."${after.created_at}",id.gt.${after.id})`);
    return query;
  };
  let { data, error } = await request(messageEditColumnAvailable);
  if (error && ["42703", "PGRST204"].includes(error.code) && error.message.includes("edited_at")) {
    messageEditColumnAvailable = false;
    ({ data, error } = await request(false));
  }
  if (error) throw error;
  return (data || []) as unknown as DirectMessage[];
}

export async function fetchMessagesAfter(conversationId:string,after:MessageCursor,limit=60):Promise<DirectMessage[]> {
 const owner=localAccount();return coordinated(`messages-after:${owner}:${conversationId}:${after.created_at}:${after.id}:${limit}`,async()=>{
 const rows=await networkfetchMessagesAfter(conversationId,after,limit);if(owner&&rows.length){await saveTranscript(owner,conversationId,rows);const saved=await readStoredMessages(owner,conversationId,rows.map(row=>row.id));if(saved.length)return saved;}return rows;
 });
}

/** The runtime and screen share these reads, including fallback queries. */
export function fetchPreviews(conversationIds: string[]): Promise<Record<string, DirectMessage>> {
  const ids = [...new Set(conversationIds)].sort();
  return coordinated(`previews:${localAccount()}:${ids.join(',')}`, () => networkFetchPreviews(ids));
}
export function fetchUnreadCounts(conversationIds: string[], userId: string): Promise<Record<string, number>> {
  const ids = [...new Set(conversationIds)].sort();
  return coordinated(`unread:${userId}:${ids.join(',')}`, () => networkFetchUnreadCounts(ids, userId));
}
