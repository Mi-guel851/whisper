"use client";

import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase/client";
import { getCachedSession, onSessionChange } from "@/lib/supabase/session";
import { presenceManager } from "@/lib/realtime/presence";
import { playNotificationSound } from "@/lib/sound";

/**
 * The bottom navigation's badge counts, held for the lifetime of the app rather
 * than the lifetime of a component.
 *
 * BottomNavigation is not in a layout — ten separate pages each mount their own copy.
 * So counts are kept here as a module singleton, same shape as presenceManager.
 *
 * NEW RULES per task 6:
 * - chats badge = number of conversations where there exists at least one direct_messages row
 *   with read=false (read_at IS NULL) AND recipient is current user (sender_id != current_user.id)
 * - Realtime subscription on direct_messages INSERT/UPDATE to increment/decrement live
 * - Badge only clears when conversation thread is opened (chat page marks read_at on mount)
 * - Tapping inbox icon alone must NOT clear badge
 */

export type NavBadges = {
  /** Unread anonymous whispers. */
  whispers: number;
  /** Conversations with unread replies. */
  chats: number;
  /** Unread public-feed notifications. */
  feed: number;
  /** Unread alerts (notifications table) — Whispers Alerts segment. */
  alerts: number;
  /** Whether any accepted friend is currently online. */
  friendOnline: boolean;
};

const EMPTY: NavBadges = { whispers: 0, chats: 0, feed: 0, alerts: 0, friendOnline: false };

let state: NavBadges = EMPTY;
const listeners = new Set<() => void>();

let started = false;
let userId: string | null = null;
let friendIds = new Set<string>();
let unreadChannel: RealtimeChannel | null = null;
let conversationChannel: RealtimeChannel | null = null; // now direct_messages channel
let dmChannel: RealtimeChannel | null = null;
let stopPresence: (() => void) | null = null;
let stopSessionWatch: (() => void) | null = null;

function emit() {
  listeners.forEach((listener) => listener());
}

function patch(next: Partial<NavBadges>) {
  const merged = { ...state, ...next };
  if (
    merged.whispers === state.whispers &&
    merged.chats === state.chats &&
    merged.feed === state.feed &&
    merged.alerts === state.alerts &&
    merged.friendOnline === state.friendOnline
  ) {
    return;
  }
  state = merged;
  emit();
}

// ---------------------------------------------------------------------------
// Loaders
// ---------------------------------------------------------------------------

const loaderInflight = new Map<string, { rerun: boolean }>();
async function singleFlight(name: string, run: () => Promise<void>): Promise<void> {
  const active = loaderInflight.get(name);
  if (active) { active.rerun = true; return; } // coalesce, never drop a recount
  const slot = { rerun: false };
  loaderInflight.set(name, slot);
  try {
    do { slot.rerun = false; await run(); } while (slot.rerun);
  } finally { loaderInflight.delete(name); }
}

const loadWhispers = (uid: string) => singleFlight("whispers", () => loadWhispersInner(uid));
async function loadWhispersInner(uid: string) {
  const { count, error } = await supabase
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("recipient_id", uid)
    .eq("is_read", false);
  if (error) return;
  if (uid === userId) patch({ whispers: count || 0 });
}

export async function refreshUnreadWhispers() {
  if (!userId) return;
  await loadWhispers(userId);
}

const loadAlerts = (uid: string) => singleFlight("alerts", () => loadAlertsInner(uid));
async function loadAlertsInner(uid: string) {
  const { count } = await supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("user_id", uid)
    .eq("is_read", false);
  if (uid === userId) patch({ alerts: count || 0 });
}

const loadFeed = (uid: string) => singleFlight("feed", () => loadFeedInner(uid));
async function loadFeedInner(uid: string) {
  const { count } = await supabase
    .from("public_feed_notifications")
    .select("id", { count: "exact", head: true })
    .eq("user_id", uid)
    .eq("is_read", false);
  if (uid === userId) patch({ feed: count || 0 });
}

/**
 * NEW IMPLEMENTATION per spec:
 * badge = count of distinct conversations where there exists a direct_messages row
 * with read_at IS NULL and sender_id != current_user (i.e. recipient is current user)
 *
 * Steps:
 * 1. Get conversation ids where user is participant (user_a or user_b) limit 300
 * 2. Query direct_messages where conversation_id IN ids, sender_id != uid, read_at IS NULL
 * 3. Count distinct conversation_id
 *
 * This ensures:
 * - badge reflects actual unread DMs, not last_message_at heuristic
 * - inbox icon tap (which doesn't touch direct_messages.read_at) does NOT clear
 * - thread mount (which does update read_at) DOES clear via realtime recount
 */
const loadChats = (uid: string) => singleFlight("chats", () => loadChatsInner(uid));
async function loadChatsInner(uid: string) {
  // Get my conversation ids
  const { data: convos, error: convoError } = await supabase
    .from("conversations")
    .select("id")
    .or(`user_a.eq.${uid},user_b.eq.${uid}`)
    .limit(300);

  if (convoError) return;
  if (uid !== userId) return;

  if (!convos || convos.length === 0) {
    patch({ chats: 0 });
    return;
  }

  const convoIds = convos.map((conversation) => conversation.id);

  // Prefer RPC unread_message_counts if available (single GROUP BY)
  // Fallback to distinct count query
  try {
    const { data: unread, error: unreadError } = await supabase.rpc("unread_message_counts", {
      conversation_ids: convoIds,
    });

    if (!unreadError && unread) {
      const distinct = (unread as { conversation_id: string; unread: number }[]).filter(
        (r) => (Number(r.unread) || 0) > 0
      ).length;
      if (uid === userId) patch({ chats: distinct });
      return;
    }
  } catch {
    // RPC not available, continue to manual query
  }

  // Manual: select conversation_id for unread messages where sender != me and read_at is null
  // Chunk to avoid URL length limits (PostgREST IN filter in query string)
  const chunks: string[][] = [];
  for (let i = 0; i < convoIds.length; i += 80) {
    chunks.push(convoIds.slice(i, i + 80));
  }

  const unreadConvoSet = new Set<string>();

  await Promise.all(
    chunks.map(async (chunk) => {
      const { data, error } = await supabase
        .from("direct_messages")
        .select("conversation_id")
        .in("conversation_id", chunk)
        .neq("sender_id", uid)
        .is("read_at", null)
        .limit(1000); // per chunk cap, enough for badge

      if (error) return;
      for (const row of (data || []) as { conversation_id: string }[]) {
        unreadConvoSet.add(row.conversation_id);
      }
    })
  );

  if (uid === userId) patch({ chats: unreadConvoSet.size });
}

const loadFriends = (uid: string) => singleFlight("friends", () => loadFriendsInner(uid));
async function loadFriendsInner(uid: string) {
  const { data } = await supabase.from("friends").select("friend_id").eq("user_id", uid);
  if (uid !== userId) return;
  friendIds = new Set((data || []).map((friend) => friend.friend_id as string));
  patch({ friendOnline: presenceManager.getUsers().some((user) => friendIds.has(user.id)) });
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

function teardown() {
  if (unreadChannel) {
    supabase.removeChannel(unreadChannel);
    unreadChannel = null;
  }
  if (conversationChannel) {
    supabase.removeChannel(conversationChannel);
    conversationChannel = null;
  }
  if (dmChannel) {
    supabase.removeChannel(dmChannel);
    dmChannel = null;
  }
  stopPresence?.();
  stopPresence = null;
  friendIds = new Set();
}

/* Volatile TTL (lib/swrCache.ts): focus/visibility bounces inside the
   window issue zero badge queries; realtime keeps counts live between
   revalidations, so nothing goes stale on screen. */
let lastRefetchAt = 0;
function refetchAll() {
  if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
  if (!userId) return;
  const now = Date.now();
  if (now - lastRefetchAt < 10_000) return;
  lastRefetchAt = now;
  void loadWhispers(userId);
  void loadChats(userId);
  void loadFeed(userId);
  void loadAlerts(userId);
}

async function arm(uid: string) {
  userId = uid;

  void loadWhispers(uid);
  void loadFeed(uid);
  void loadAlerts(uid);
  void loadChats(uid);
  void loadFriends(uid);

  unreadChannel = supabase
    .channel(`nav-unread-${uid}`)
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "messages", filter: `recipient_id=eq.${uid}` },
      () => {
        playNotificationSound();
        void loadWhispers(uid);
      }
    )
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "public_feed_notifications",
        filter: `user_id=eq.${uid}`,
      },
      () => void loadFeed(uid)
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "notifications", filter: `user_id=eq.${uid}` },
      () => void loadAlerts(uid)
    )
    .subscribe((status) => {
      if (status === "SUBSCRIBED") void loadWhispers(uid);
    });

  // NEW: Realtime on direct_messages for chat badge
  // We cannot filter by recipient_id in the realtime filter (no such column in filter semantics for !=),
  // so we subscribe to all INSERT/UPDATE on direct_messages and filter client-side by sender_id != uid
  // and then recount. We also keep a dedicated channel for this user's conversations via two filtered
  // conversation channels previously, but now we need direct_messages.
  // To avoid fanout of all DMs in the app, we subscribe with conversation_id filters derived from
  // the user's conversation list? That would require dynamic resubscription. Simpler: subscribe to
  // direct_messages with no filter but with client-side check and debounce recount. The payload is small
  // (one row) and count query is indexed.
  // However to reduce fanout, we create a channel that listens for INSERT where sender_id != uid is not filterable,
  // so we listen to all INSERTs and check.
  // For better efficiency, we also listen via conversation ids? We'll do both: a broad channel for INSERT/UPDATE
  // that triggers recount, and the old conversationChannel kept for compatibility but now also triggers recount.

  let dmDebounce: ReturnType<typeof setTimeout> | null = null;
  const scheduleChatRecount = () => {
    if (dmDebounce) return;
    dmDebounce = setTimeout(() => {
      dmDebounce = null;
      void loadChats(uid);
    }, 300);
  };

  // Channel for direct_messages changes — real-time increment
  dmChannel = supabase
    .channel(`nav-dms-${uid}`)
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "direct_messages" },
      (payload) => {
        const row = payload.new as { sender_id?: string | null };
        // Only care if this message is FOR me (sender != me) — recipient is implied by conversation membership
        // We can't know conversation membership from row alone without query, but we can optimistically
        // recount only if sender != uid (otherwise it's my own message, not unread for me)
        if (row?.sender_id && row.sender_id !== uid) {
          // Play sound for new DM? Keep whisper sound only for whispers; chat has its own presence
          scheduleChatRecount();
        }
      }
    )
    .on(
      "postgres_changes",
      { event: "UPDATE", schema: "public", table: "direct_messages" },
      (payload) => {
        const newRow = payload.new as { read_at?: string | null };
        const oldRow = payload.old as { read_at?: string | null };
        // If read_at went from null to set, this could clear a badge
        // If read_at changed, recount
        if (newRow?.read_at && !oldRow?.read_at) {
          scheduleChatRecount();
        }
        // Also if delivered etc — but read is main
        if (newRow?.read_at !== oldRow?.read_at) {
          scheduleChatRecount();
        }
      }
    )
    .subscribe();

  // Keep conversationChannel for when conversations are created/deleted (new thread)
  // Previously it watched conversations table; we keep it but now it also just triggers recount
  conversationChannel = supabase
    .channel(`nav-conversations-${uid}`)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "conversations", filter: `user_a=eq.${uid}` },
      () => scheduleChatRecount()
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "conversations", filter: `user_b=eq.${uid}` },
      () => scheduleChatRecount()
    )
    .subscribe();

  stopPresence = presenceManager.subscribe((users) => {
    patch({ friendOnline: users.some((user) => friendIds.has(user.id)) });
  });
  void presenceManager.connect(uid);
}

async function start() {
  if (started) return;
  started = true;

  stopSessionWatch = onSessionChange((session) => {
    const nextId = session?.user?.id ?? null;
    if (nextId === userId) return;
    teardown();
    userId = nextId;
    state = EMPTY;
    emit();
    if (nextId) void arm(nextId);
  });

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", refetchAll);
    window.addEventListener("focus", refetchAll);
  }

  const session = await getCachedSession();
  const uid = session?.user?.id;
  if (!uid || userId === uid) return;
  await arm(uid);
}

export function resetNavBadges() {
  teardown();
  stopSessionWatch?.();
  stopSessionWatch = null;
  if (typeof document !== "undefined") {
    document.removeEventListener("visibilitychange", refetchAll);
    window.removeEventListener("focus", refetchAll);
  }
  userId = null;
  started = false;
  state = EMPTY;
  emit();
}

export function subscribeNavBadges(listener: () => void) {
  listeners.add(listener);
  void start();
  return () => {
    listeners.delete(listener);
  };
}

export function getNavBadges(): NavBadges {
  return state;
}
export function getNavBadgesServerSnapshot(): NavBadges {
  return EMPTY;
}
