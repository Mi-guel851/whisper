"use client";

import { useEffect, useMemo, useState, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase/client";
import { sweepMyExpiredDirectMessages } from "@/shared/chatExpiry";
import { getCachedSession, peekSession } from "@/lib/supabase/session";
import BackButton from "@/components/BackButton";
import BottomNavigation from "@/components/BottomNavigation";
import GlassPanel from "@/components/GlassPanel";
import FriendsHeader from "@/components/FriendsHeader";
import CoinPill, { useCoinBalance } from "@/components/wallet/CoinPill";
import ChatRow from "@/components/inbox/ChatRow";
import InboxPreviewPane from "@/components/inbox/InboxPreviewPane";
import InboxSkeleton from "@/components/inbox/InboxSkeleton";
import InboxChatMenu from "@/components/inbox/InboxChatMenu";
import ConfirmDialog from "@/components/ConfirmDialog";
import { blockUser, fetchBlockedIds, unblockUser } from "@/lib/blocks";
import { useToast } from "@/components/ToastProvider";
import EmptyState from "@/components/ui/EmptyState";
import { useAnonNames } from "@/lib/anonNames";
import { useVerifiedUsers } from "@/lib/useVerifiedUsers";
import { attachInboxReactions, createInboxReactionRefresh, fetchInboxReactions, inboxActivityAt, inboxPreviewText, latestInboxReaction, type InboxReaction } from "@/shared/inboxPreview";
import { useChatListState } from "@/lib/chatListActions";
import { presenceManager } from "@/lib/realtime/presence";
import { typingManager } from "@/lib/realtime/typing";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { Search, X, MessagesSquare, SearchX } from "lucide-react";

type ConversationRow = {
  id: string;
  user_a: string;
  user_b: string;
  user_a_last_read_at: string | null;
  user_b_last_read_at: string | null;
  /* Legacy conversation rows can be null or stale when the ordering trigger has
     not been applied yet. The exact preview's `created_at` is preferred whenever
     it is available; these fields are the first-paint/fallback values. */
  last_message_at: string | null;
  last_message_sender_id: string | null;
  /** Supplied by `inbox_conversations`; absent on the legacy fallback. */
  latest_message_at?: string | null;
  latest_message_sender_id?: string | null;
};

type MessagePreview = {
  inbox_reaction?: InboxReaction;
  conversation_id: string;
  content: string | null;
  sender_id: string;
  is_view_once: boolean;
  image_path: string | null;
  /* Selected purely so a spent view-once photo can still be described. The view
     API nulls `image_path` the moment the photo is opened, so without this column
     the row arrives with no content, no image and no audio — nothing left to
     label — and the list rendered an empty line where a message used to be. */
  image_viewed_at: string | null;
  audio_path: string | null;
  audio_viewed_at: string | null;
  /* Sticker/GIF messages: `messagePreviewText` turns these into the
     "💟 Sticker" / "🎞️ GIF" row labels. */
  media_url: string | null;
  media_kind: string | null;
  created_at: string;
  delivered_at: string | null;
  read_at: string | null;
};

function uniqueChannelName(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * How long to wait for a burst of realtime events to finish before refetching.
 *
 * One message arriving fires a `conversations` update; a two-way exchange, a
 * read receipt, and a delivery receipt land within a few hundred milliseconds of
 * each other and each fired a full refresh — three queries apiece, one of them a
 * 600-row window. Long enough to collapse a burst, short enough that the list
 * still feels live: the row is already updated optimistically by the time this
 * fires, so this is reconciliation, not the visible update path.
 */
const REFRESH_COALESCE_MS = 250;

/**
 * WhatsApp's chat-list stamp, based on the message's timestamp rather than the
 * device's or the conversation row's possibly stale timestamp.
 *
 * Calendar keys are used instead of subtracting 24-hour periods. A daylight-saving
 * transition can make two adjacent local dates 23 or 25 hours apart, which made the
 * old `Math.round(milliseconds / 86400000)` label a message "Yesterday" or a
 * weekday incorrectly. The inbox should show the same date the chat transcript
 * shows on this device.
 */
function chatListTime(value: string | null | undefined, now = new Date()) {
  if (!value) return "";
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return "";

  const date = new Date(timestamp);
  const dateKey = (entry: Date) =>
    Date.UTC(entry.getFullYear(), entry.getMonth(), entry.getDate());
  const dayDiff = Math.floor((dateKey(now) - dateKey(date)) / 86_400_000);

  if (dayDiff === 0) {
    return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }
  if (dayDiff === 1) return "Yesterday";
  if (dayDiff >= 2 && dayDiff < 7) {
    return date.toLocaleDateString(undefined, { weekday: "short" });
  }

  /* An explicit month is easier to scan than an ambiguous 02/03/26, and the year
     is included whenever the message is not from the current calendar year. */
  return date.toLocaleDateString(
    undefined,
    date.getFullYear() === now.getFullYear()
      ? { day: "numeric", month: "short" }
      : { day: "numeric", month: "short", year: "numeric" }
  );
}

function activityAt(
  conversation: ConversationRow,
  previews: Record<string, MessagePreview>
) {
  return (
    previews[conversation.id]?.created_at ??
    conversation.latest_message_at ??
    conversation.last_message_at
  );
}

/**
 * Instant-open snapshot: the last painted inbox, kept module-level so
 * re-entering /inbox (header chat icon) paints rows on the first frame
 * — cache-first, no skeleton flash — while the network refresh runs
 * behind it. Keyed by account; a different signed-in user never sees
 * another account's rows.
 */
type InboxSnapshot = {
  userId: string;
  /** Last network validation; fresh (<20s, SWR "list") revisits skip the
      friends + conversations + previews + unread + missed queries. */
  at: number;
  conversations: ConversationRow[];
  previews: Record<string, MessagePreview>;
  unreadCounts: Record<string, number>;
  friendIds: string[];
};
let inboxSnapshot: InboxSnapshot | null = null;
function seedSnapshot(): InboxSnapshot | null {
  const uid = peekSession()?.user?.id;
  return uid && inboxSnapshot?.userId === uid ? inboxSnapshot : null;
}

/**
 * The Inbox (DM list) at /inbox, opened instantly from the header chat
 * icon. One component, one logic path — realtime, search, menus,
 * desktop two-pane and chat-open. `embedded` drops the page chrome;
 * `onUnreadChange` reports the unread-conversation count.
 */
export default function InboxScreen({
  embedded = false,
  onUnreadChange,
}: {
  embedded?: boolean;
  onUnreadChange?: (count: number) => void;
} = {}) {
  const router = useRouter();
  const [seed] = useState(seedSnapshot);
  const [conversations, setConversations] = useState<ConversationRow[]>(seed?.conversations ?? []);
  const [friendIds, setFriendIds] = useState<string[]>(seed?.friendIds ?? []);
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);
  const [typingConversationIds, setTypingConversationIds] = useState<string[]>([]);
  const [previews, setPreviews] = useState<Record<string, MessagePreview>>(seed?.previews ?? {});
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>(seed?.unreadCounts ?? {});
  /* Latest missed call per conversation (conversation_id → row), read from the
     `notifications` table (`type = 'message'`, title containing "Missed").
     When the missed call is newer than the latest message, the row advertises
     the call — red glyph, "Missed voice call", call timestamp — instead of
     a stale message preview, exactly like WhatsApp's call entries. */
  const [missedCalls, setMissedCalls] = useState<Record<string, { id: string; created_at: string }>>({});
  const [query, setQuery] = useState("");
  useEffect(() => {
    onUnreadChange?.(Object.values(unreadCounts).filter((count) => count > 0).length);
  }, [unreadCounts, onUnreadChange]);
  const [myId, setMyId] = useState(seed?.userId ?? "");
  /* Cache-first: seeded rows paint immediately; skeleton only cold. */
  const [loading, setLoading] = useState(!seed);
  /* Keep the instant-open snapshot current with every paint. */
  useEffect(() => {
    if (myId && conversations.length) {
      inboxSnapshot = {
        userId: myId,
        at: inboxSnapshot?.userId === myId ? inboxSnapshot.at : 0,
        conversations, previews, unreadCounts, friendIds,
      };
    }
  }, [myId, conversations, previews, unreadCounts, friendIds]);
  /* Desktop workspace (≥64rem): the conversation a row click loads into the
     right-hand preview pane instead of navigating away. `false` during SSR
     and hydration, so the phone behaviour is what the server renders and a
     desktop browser upgrades into the two-pane layout on the first client
     paint — the same safe-default contract lib/useMediaQuery documents. */
  const isDesktop = useMediaQuery("(min-width: 64rem)");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /* The long-press row menu (Pin / Mark as read), WhatsApp-style. `menuFor`
     is the conversation id whose row is held; `menuAnchor` is the press point
     the sheet anchors to. */
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<{ x: number; y: number } | null>(null);
  /* Who this user has blocked. Read from the server once, then kept exact
     locally — the menu has to say Block or Unblock, and guessing either way is
     a lie with consequences (offering "Unblock" to someone who is not blocked
     removes nothing and reports success). */
  const [blockedIds, setBlockedIds] = useState<Set<string>>(new Set());
  /** The row awaiting a block/unblock confirmation, plus which way it goes. */
  const [pendingBlock, setPendingBlock] = useState<{ userId: string; label: string; blocked: boolean } | null>(null);
  const [blocking, setBlocking] = useState(false);
  /** Bumped after a block so the list re-reads the server's view of it
      (the friendship is gone, so the row's gate and preview may differ). */
  const [reloadToken, setReloadToken] = useState(0);
  const { showToast } = useToast();
  const { pinned, forcedUnread, togglePinned, markUnread, clearUnread } = useChatListState(myId);
  /* The header pill's only query. `useCoinBalance` is shared with the coin store
     and the profile chest's pattern, including the realtime channel, so this
     screen's number moves on the same event as the store's. */
  const coinBalance = useCoinBalance(myId || null);
  /* A live ref to the loaded rows so the memoized open/mark-read callbacks can
     tell which participant the caller is (and therefore which read column to
     stamp) without taking `conversations` as a dependency. */
  const conversationsRef = useRef<ConversationRow[]>([]);
  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  /** Which `last_read_at` column belongs to this user for a given conversation. */
  const readColumnFor = useCallback(
    (id: string): "user_a_last_read_at" | "user_b_last_read_at" | null => {
      const row = conversationsRef.current.find((c) => c.id === id);
      if (!row) return null;
      return row.user_a === myId ? "user_a_last_read_at" : "user_b_last_read_at";
    },
    [myId]
  );

  useEffect(() => {
    /* Hard-delete expired 24-hour chats (throttled) when the inbox opens. */
    void sweepMyExpiredDirectMessages(supabase);
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let missedChannel: ReturnType<typeof supabase.channel> | null = null;
    let unsubscribePresence: (() => void) | undefined;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    const typingUnsubscribers = new Map<string, () => void>();
    const typingTimers = new Map<string, ReturnType<typeof setTimeout>>();
    let cancelled = false;
    const reactionRefresh = createInboxReactionRefresh(
      () => fetchInboxReactions(supabase, conversationsRef.current.map(row => row.id)),
      reactions => { if (!cancelled) setPreviews(current => attachInboxReactions(current, reactions)); },
    );

    async function init() {
      const session = await getCachedSession();


      if (!session?.user?.id) {
        setLoading(false);
        return;
      }

      const userId = session.user.id;
      if (!cancelled) setMyId(userId);

      void fetchBlockedIds(userId).then((ids) => {
        if (!cancelled) setBlockedIds(ids);
      });

      /* Listener first, then connect — and the connect isn't awaited. The manager
         rebuilds its channel on its own after a drop, so registering up front
         means a later rebuild still reaches these dots. Awaiting the handshake
         only delayed the conversation list behind a WebSocket. */
      unsubscribePresence = presenceManager.subscribe((users) => {
        if (!cancelled) setOnlineUserIds(users.map((user) => user.id));
      });
      void presenceManager.connect(userId);

      const freshSnapshot =
        reloadToken === 0 &&
        inboxSnapshot?.userId === userId &&
        Date.now() - inboxSnapshot.at < 20_000;
      if (freshSnapshot) { setLoading(false); subscribeToTyping(inboxSnapshot?.conversations ?? []); }

      const { data: friendRows, error: friendsError } = freshSnapshot
        ? { data: null, error: null }
        : await supabase
        .from("friends")
        .select("friend_id")
        .eq("user_id", userId)
        .order("created_at", { ascending: false });

      if (friendsError) console.error("Inbox friends fetch error:", friendsError);
      if (!cancelled && !freshSnapshot) setFriendIds((friendRows || []).map((row) => row.friend_id));

      // Last-message previews + unread counts, the two things a WhatsApp row shows.
      async function loadPreviews(rows: ConversationRow[]) {
        const ids = rows.map((row) => row.id);
        if (!ids.length) {
          setPreviews({});
          setUnreadCounts({});
          return;
        }

        /* One exact row per conversation, straight from the database
           (202609100004). The old windowed query — 600 newest rows across
           every conversation, first row per conversation wins — is correct
           unless one heavy thread fills the whole window, in which case the
           quieter threads get no preview at all and their rows read "Tap to
           open the conversation" instead of their last message. The windowed
           query stays as the fallback for an unmigrated database. */
        const { data: rpcPreviews, error: rpcError } = await supabase.rpc("inbox_message_previews", {
          p_conversation_ids: ids,
        });

        let recent: MessagePreview[] | null = rpcPreviews ?? null;
        /* An RPC can be present but return an empty array when an older project
           has the function's grants out of sync. A conversation list with rows
           should not then render every preview as missing, so the narrow legacy
           read gets one chance to recover the messages. */
        if (rpcError || recent === null || (rows.length > 0 && recent.length === 0)) {
          if (rpcError) console.warn("inbox_message_previews unavailable, using the windowed query:", rpcError.message);
          const { data: windowed, error: recentError } = await supabase
            .from("direct_messages")
            .select("conversation_id, content, sender_id, is_view_once, image_path, image_viewed_at, audio_path, audio_viewed_at, media_url, media_kind, created_at, delivered_at, read_at")
            .in("conversation_id", ids)
            .order("created_at", { ascending: false })
            .limit(600);
          if (recentError) console.error("Inbox preview fetch error:", recentError);
          recent = windowed;
        }

        const latest: Record<string, MessagePreview> = {};
        for (const message of recent || []) {
          if (!latest[message.conversation_id]) latest[message.conversation_id] = message;
        }

        /* Unread counts come from a single GROUP BY on the database. The old
           shape — `select conversation_id` for every unread row and count in
           JS — fetched one row per unread message, so a 10k-unread backlog
           pulled 10k rows on every inbox paint and on every coalesced
           read-receipt refresh. `unread_message_counts` returns one row per
           conversation (202609070001); the fallback keeps an unmigrated
           database working with the old query. */
        const { data: unread, error: unreadError } = await supabase.rpc("unread_message_counts", {
          conversation_ids: ids,
        });

        const counts: Record<string, number> = {};
        if (!unreadError && unread) {
          for (const row of unread as { conversation_id: string; unread: number }[]) {
            counts[row.conversation_id] = Number(row.unread) || 0;
          }
        } else if (unreadError) {
          console.warn("Inbox unread RPC unavailable, using the row fetch:", unreadError.message);
          const { data: rows } = await supabase
            .from("direct_messages")
            .select("conversation_id")
            .in("conversation_id", ids)
            .neq("sender_id", userId)
            .is("read_at", null);
          for (const message of rows || []) {
            counts[message.conversation_id] = (counts[message.conversation_id] || 0) + 1;
          }
        }

        if (cancelled) return;

        /* Reconcile the list row with the exact message we just selected. This is
           client state only — it does not write the conversation back — but it
           means an older database still immediately sorts and labels the inbox
           from the same server timestamp as the visible preview. */
        setConversations((current) =>
          current.map((row) => {
            const message = latest[row.id];
            return message
              ? {
                  ...row,
                  last_message_at: message.created_at,
                  last_message_sender_id: message.sender_id,
                }
              : row;
          })
        );
        setPreviews(latest);
        setUnreadCounts(counts);
        if (inboxSnapshot?.userId === userId) inboxSnapshot = { ...inboxSnapshot, at: Date.now() };
        // Preview rows paint first. Optional reaction reads never hold up DMs,
        // and this refresh supersedes an event read racing initial hydration.
        reactionRefresh.refresh();
      }

      /* Missed calls, one row per conversation. The server writes them as
         `notifications` (`type = 'message'`, title "Missed Voice Call 📞",
         conversation id in metadata) on every missed/expired transition, so
         the inbox reads them straight from that table — no new pipeline, no
         trigger changes, just a second read next to the message previews. */
      async function loadMissed(uid: string) {
        const { data: missed, error: missedError } = await supabase
          .from("notifications")
          .select("id,created_at,metadata")
          .eq("user_id", uid)
          .eq("type", "message")
          .ilike("title", "%Missed%")
          .order("created_at", { ascending: false })
          .limit(300);

        if (missedError) {
          console.error("Inbox missed-call fetch error:", missedError);
          return;
        }

        const latest: Record<string, { id: string; created_at: string }> = {};
        for (const row of missed || []) {
          const meta = (row.metadata ?? {}) as {
            conversation_id?: string;
            conversationId?: string;
          };
          const conversationId = meta.conversation_id ?? meta.conversationId;
          if (conversationId && !latest[conversationId]) {
            latest[conversationId] = { id: row.id, created_at: row.created_at };
          }
        }
        if (!cancelled) setMissedCalls(latest);
      }

      function subscribeToTyping(rows: ConversationRow[]) {
        /* One broadcast channel per conversation is realtime-socket state and
           it is open for the whole visit to this page. The list is capped at
           the 100 most recent conversations — typing dots are only visible for
           the threads near the top anyway, and an uncapped loop over a user
           with hundreds of conversations is exactly the runaway-subscription
           shape realtime servers do not forgive. */
        rows.slice(0, 100).forEach((row) => {
          if (typingUnsubscribers.has(row.id)) return;
          const unsubscribe = typingManager.subscribe(row.id, userId, (typing) => {
            if (typing) {
              setTypingConversationIds((current) => current.includes(row.id) ? current : [...current, row.id]);
              const existingTimer = typingTimers.get(row.id);
              if (existingTimer) clearTimeout(existingTimer);
              typingTimers.set(row.id, setTimeout(() => {
                setTypingConversationIds((current) => current.filter((id) => id !== row.id));
                typingTimers.delete(row.id);
              }, 2200));
            } else {
              const existingTimer = typingTimers.get(row.id);
              if (existingTimer) clearTimeout(existingTimer);
              typingTimers.delete(row.id);
              setTypingConversationIds((current) => current.filter((id) => id !== row.id));
            }
          });
          typingUnsubscribers.set(row.id, unsubscribe);
        });
      }

      /* The new RPC ranks by the true latest direct message before applying the
         300-row cap. The table query is kept as a deploy-order fallback, so an
         older production project still opens the inbox while the migration is
         rolling out. */
      async function loadConversationRows() {
        const { data: exact, error: exactError } = await supabase.rpc("inbox_conversations");
        if (!exactError && exact) {
          return { data: exact as ConversationRow[], error: null };
        }
        if (exactError) {
          console.warn("inbox_conversations unavailable, using the conversation fallback:", exactError.message);
        }
        const fallback = await supabase
          .from("conversations")
          .select("id, user_a, user_b, user_a_last_read_at, user_b_last_read_at, last_message_at, last_message_sender_id")
          .or(`user_a.eq.${userId},user_b.eq.${userId}`)
          .order("last_message_at", { ascending: false, nullsFirst: false })
          .limit(300);
        return { data: (fallback.data ?? []) as ConversationRow[], error: fallback.error };
      }

      /* Capped at 300 conversations, newest activity first. An unbounded list
         turns the preview/unread work beneath it into a function of the whole
         social graph, and no inbox is honestly browsed past a few hundred. */
      const { data, error } = freshSnapshot
        ? { data: inboxSnapshot?.conversations ?? [], error: null }
        : await loadConversationRows();

      if (!cancelled && !freshSnapshot) {
        if (error) console.error("Inbox fetch error:", error);
        setConversations(data || []);
        subscribeToTyping(data || []);
        setFriendIds((current) => [
          ...new Set([
            ...current,
            ...(data || []).map((row) => row.user_a === userId ? row.user_b : row.user_a),
          ]),
        ]);
        setLoading(false);
        void loadPreviews(data || []);
        void loadMissed(userId);
      }

      /* A refresh is three round trips: the conversation list, a 600-row preview
         window, and an unread scan. Realtime hands us one event per row change,
         and a single exchange produces several in quick succession — so the
         events are collapsed into one refresh rather than run per event.

         `refreshRunning` covers the case the timer can't: a burst spread wider
         than the coalesce window, where a second refresh would otherwise start
         while the first is still in flight and the two could land out of order.
         The later one is deferred and re-run once, so the final state always
         reflects the most recent event. */
      let refreshRunning = false;
      let refreshPending = false;

      async function refreshConversations() {
        if (cancelled) return;
        if (refreshRunning) {
          refreshPending = true;
          return;
        }
        refreshRunning = true;

        try {
          const { data: fresh, error: refreshError } = await loadConversationRows();

          if (refreshError) {
            console.error("Inbox refresh error:", refreshError);
          } else if (!cancelled) {
            setConversations(fresh || []);
            subscribeToTyping(fresh || []);
            setFriendIds((current) => [
              ...new Set([
                ...current,
                ...(fresh || []).map((row) => row.user_a === userId ? row.user_b : row.user_a),
              ]),
            ]);
            await loadPreviews(fresh || []);
          }
        } finally {
          refreshRunning = false;
        }

        if (refreshPending && !cancelled) {
          refreshPending = false;
          void refreshConversations();
        }
      }

      function scheduleRefresh() {
        if (refreshTimer) return;
        refreshTimer = setTimeout(() => {
          refreshTimer = null;
          void refreshConversations();
        }, REFRESH_COALESCE_MS);
      }

      channel = supabase
        .channel(uniqueChannelName(`inbox-${userId}`))
        .on("postgres_changes", { event: "*", schema: "public", table: "message_reactions" }, reactionRefresh.refresh)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "conversations",
            filter: `user_a=eq.${userId}`,
          },
          scheduleRefresh
        )
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "conversations",
            filter: `user_b=eq.${userId}`,
          },
          scheduleRefresh
        )
        .subscribe(status => { if (status === "SUBSCRIBED") reactionRefresh.refresh(); });

      /* Missed calls arrive as notification rows, not conversation writes, so
         the channel above never fires for them. This one folds each new
         missed-call row into the map directly — no full refresh for a single
         entry. */
      missedChannel = supabase
        .channel(uniqueChannelName(`inbox-missed-${userId}`))
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "notifications",
            filter: `user_id=eq.${userId}`,
          },
          (payload) => {
            const row = payload.new as {
              id: string;
              type: string;
              title: string;
              created_at: string;
              metadata?: { conversation_id?: string; conversationId?: string } | null;
            };
            if (row.type !== "message" || !row.title?.includes("Missed")) return;
            const conversationId = row.metadata?.conversation_id ?? row.metadata?.conversationId;
            if (!conversationId || cancelled) return;
            setMissedCalls((current) => ({
              ...current,
              [conversationId]: { id: row.id, created_at: row.created_at },
            }));
          }
        )
        .subscribe();
    }

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.user?.id && !cancelled) {
        init();
      }
    });

    init();

    return () => {
      cancelled = true;
      reactionRefresh.dispose();
      subscription.unsubscribe();
      unsubscribePresence?.();
      if (refreshTimer) clearTimeout(refreshTimer);
      typingUnsubscribers.forEach((unsubscribe) => unsubscribe());
      typingTimers.forEach((timer) => clearTimeout(timer));
      if (channel) supabase.removeChannel(channel);
      if (missedChannel) supabase.removeChannel(missedChannel);
    };
    /* `reloadToken` is the block action's handle: blocking changes server state
       the list was built from (friendship gone, request gone), so the honest
       thing is to re-read it rather than patch the row in place. */
  }, [reloadToken]);

  function otherUserId(c: ConversationRow) {
    return c.user_a === myId ? c.user_b : c.user_a;
  }

  /* Every row's counterpart in one array, so the whole list resolves its names
     in a single request instead of one per row. */
  const otherIds = useMemo(
    () => conversations.map((c) => (c.user_a === myId ? c.user_b : c.user_a)),
    [conversations, myId]
  );
  const nameOf = useAnonNames(otherIds);
  /* Same ids, one batch: the seal beside each row's name. The boolean
     below keeps the memoised row comparing cheaply. */
  const isVerified = useVerifiedUsers(otherIds);

  /* Chat anonymity is global: the inbox shows the anonymous handle and
     nothing else. A peer's real display name is never rendered here — not
     from the consent RPC (which no longer returns one) and not from any
     cached or optimistic source. */
  function labelFor(c: ConversationRow) {
    return nameOf(otherUserId(c));
  }

  function isUnread(c: ConversationRow) {
    /* "Mark as unread" wins over the database: the reader deliberately flipped
       this row back to bold, so it stays bold until they open the chat, even
       though `last_read_at` already says read. The override is cleared on open. */
    if (forcedUnread.has(c.id)) return true;
    const lastRead = c.user_a === myId ? c.user_a_last_read_at : c.user_b_last_read_at;
    /* A missed call newer than both the last message and the last read keeps
       the row bold on its own — the call is activity the user hasn't seen,
       even when every message is read. Opening the chat (or "mark as read")
       stamps `last_read_at`, which clears this the same way it clears
       message unreads. */
    const missed = missedCalls[c.id];
    if (missed && (!lastRead || new Date(missed.created_at) > new Date(lastRead))) {
      const latestMessageAt = activityAt(c, previews);
      if (!latestMessageAt || new Date(missed.created_at) > new Date(latestMessageAt)) {
        return true;
      }
    }
    const latestAt = activityAt(c, previews);
    const latestSender = previews[c.id]?.sender_id ?? c.latest_message_sender_id ?? c.last_message_sender_id;
    if (!latestAt) return false;
    if (latestSender === myId) return false; // you sent it — not unread for you
    if (!lastRead) return true;
    return new Date(latestAt) > new Date(lastRead);
  }

  /* Pinned chats float to the top of the list, WhatsApp-style. Within each
     group sort by the exact latest message, not by the order in which the
     conversation query happened to arrive. This corrects existing rows whose
     `last_message_at` drifted before the server trigger was installed. */
  const visibleConversations = useMemo(() => {
    const newestFirst = (left: ConversationRow, right: ConversationRow) => {
      const leftTime = Date.parse(inboxActivityAt(previews[left.id], activityAt(left, previews)) ?? "");
      const rightTime = Date.parse(inboxActivityAt(previews[right.id], activityAt(right, previews)) ?? "");
      const safeLeft = Number.isFinite(leftTime) ? leftTime : Number.MIN_SAFE_INTEGER;
      const safeRight = Number.isFinite(rightTime) ? rightTime : Number.MIN_SAFE_INTEGER;
      return safeRight - safeLeft || left.id.localeCompare(right.id);
    };
    const sorted = [...conversations].sort(newestFirst);
    const pinnedRows = sorted.filter((c) => pinned.has(c.id));
    const restRows = sorted.filter((c) => !pinned.has(c.id));
    return [...pinnedRows, ...restRows];
  }, [conversations, pinned, previews]);

  function previewText(c: ConversationRow) {
    const preview = previews[c.id];
    return inboxPreviewText(preview, myId, labelFor(c));
  }

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return visibleConversations;
    return visibleConversations.filter((c) => {
      return (
        labelFor(c).toLowerCase().includes(needle) ||
        (previews[c.id]?.content || "").toLowerCase().includes(needle) ||
        (missedCalls[c.id] ? "missed voice call".includes(needle) : false)
      );
    });
  }, [visibleConversations, myId, nameOf, previews, missedCalls, query]);

  /* Desktop workspace always has something to show without an effect-driven
     state update: an explicit selection wins while it still exists; otherwise
     the newest conversation is the effective selection. Falling back does not
     mark anything read — only an explicit row click calls markConversationRead. */
  const effectiveSelectedId =
    selectedId && visibleConversations.some((c) => c.id === selectedId)
      ? selectedId
      : visibleConversations[0]?.id ?? null;

  /* The row whose conversation the desktop pane is showing. */
  const selectedRow = useMemo(
    () => visibleConversations.find((c) => c.id === effectiveSelectedId) ?? null,
    [visibleConversations, effectiveSelectedId]
  );

  /* Sets for O(1) lookup inside the map. The arrays come from state and change
     often (presence, typing), but the check `array.includes(id)` is O(n) and
     runs once per row. Converting to a Set outside the map means the list pays
     the conversion cost once rather than once per row. */
  const onlineSet = useMemo(() => new Set(onlineUserIds), [onlineUserIds]);
  const typingSet = useMemo(() => new Set(typingConversationIds), [typingConversationIds]);

  /* Bound once so every `ChatRow` can share one function reference — an arrow
     created inside the map would be a new identity per row per render, which
     defeats the memo.

     It takes an id rather than the row, and both state updates are functional
     updaters, so `conversations` is deliberately NOT a dependency. Depending on
     it would give this callback a new identity on every realtime refresh and
     re-render the entire list for a change to one row's timestamp.

     THE READ RECEIPT IS PERSISTED. The old version only rewrote the row in
     local state, so the optimistic "read" look lived in memory and the next
     refetch — the realtime refresh this page fires on any conversation change,
     a reload, or coming back to the tab — showed the unread row again. The
     update below writes `user_x_last_read_at` to the database; the open chat
     also marks each `direct_messages.read_at`, so the inbox unread state and
     the per-message ticks cannot drift. Fire-and-forget: navigation must not
     wait on it, and the optimistic state above is what the user sees. */
  /* Persist a "mark as read" from the long-press menu without navigating:
     stamp the conversation read and zero the unread count, same write the open
     path makes. Declared before `handleOpenConversation` because the desktop
     workspace reuses it: selecting a row into the preview pane reads the
     conversation exactly the way the long-press "Mark as read" does. */
  const markConversationRead = useCallback(
    async (id: string) => {
      const now = new Date().toISOString();
      setConversations((prev) =>
        prev.map((row) =>
          row.id === id
            ? {
                ...row,
                user_a_last_read_at: row.user_a === myId ? now : row.user_a_last_read_at,
                user_b_last_read_at: row.user_b === myId ? now : row.user_b_last_read_at,
              }
            : row
        )
      );
      setUnreadCounts((prev) => ({ ...prev, [id]: 0 }));
      clearUnread(id);
      const column = readColumnFor(id);
      if (!column) return;

      /* Two writes, because the row bold and the count badge read different
         sources. `user_x_last_read_at` drives the bold row; the count badge is
         `direct_messages.read_at is null` (unread_message_counts). Marking only
         the conversation would clear the bold and then the next refetch would
         bring the number badge back. The chat page proves this client update is
         permitted by RLS. Both are fire-and-forget. */
      const { error: convoError } = await supabase
        .from("conversations")
        .update({ [column]: now })
        .eq("id", id);
      if (convoError) console.error("Inbox: could not mark conversation read:", convoError.message);

      const { error: msgsError } = await supabase
        .from("direct_messages")
        .update({ read_at: now })
        .eq("conversation_id", id)
        .neq("sender_id", myId)
        .is("read_at", null);
      if (msgsError) console.error("Inbox: could not mark messages read:", msgsError.message);
    },
    [myId, clearUnread, readColumnFor]
  );

  const handleOpenConversation = useCallback(
    (id: string) => {
      /* Desktop workspace: a row click loads the conversation into the
         preview pane instead of navigating. The click still reads the
         conversation for real — same optimistic row/badge update and same
         persisted writes the long-press "Mark as read" makes — so the rail
         and the pane never disagree about what has been seen. */
      if (isDesktop) {
        setSelectedId(id);
        void markConversationRead(id);
        return;
      }

      const now = new Date().toISOString();

      setConversations((prev) =>
        prev.map((row) =>
          row.id === id
            ? {
                ...row,
                user_a_last_read_at: row.user_a === myId ? now : row.user_a_last_read_at,
                user_b_last_read_at: row.user_b === myId ? now : row.user_b_last_read_at,
              }
            : row
        )
      );
      setUnreadCounts((prev) => ({ ...prev, [id]: 0 }));
      /* Opening a chat always clears a "marked unread" override. */
      clearUnread(id);

      /* Stamp only THIS user's read column — touching both would mark the
         other participant's inbox read too. The open chat page performs the
         same write as a backstop, so a failure here still self-heals. */
      const column = readColumnFor(id);
      if (myId && column) {
        void supabase
          .from("conversations")
          .update({ [column]: now })
          .eq("id", id)
          .then(({ error }) => {
            if (error) console.error("Inbox: could not persist read receipt:", error.message);
          });
      }

      router.push(`/chat/${id}`);
    },
    [isDesktop, markConversationRead, myId, router, clearUnread, readColumnFor]
  );

  const handleLongPress = useCallback((id: string, anchor: { x: number; y: number }) => {
    setMenuFor(id);
    setMenuAnchor(anchor);
  }, []);

  const closeMenu = useCallback(() => {
    setMenuFor(null);
    setMenuAnchor(null);
  }, []);

  /* Menu actions. "Mark as unread" is a device-level flag; "Mark as read"
     stamps the database so the badge clears for real. Plain functions rather
     than memoized callbacks — the menu isn't a memoized component, and reading
     the freshest `forcedUnread`/`unreadCounts` matters more than identity. */
  function handleMenuPin() {
    if (menuFor) togglePinned(menuFor);
  }

  function handleMenuToggleRead() {
    if (!menuFor) return;
    const row = conversations.find((c) => c.id === menuFor);
    const currentlyUnread = row ? isUnread(row) : false;
    if (currentlyUnread) {
      /* Bold at the moment of the action → mark read. If it is only unread
         because of a forced-unread override with zero real unread messages,
         clearing the override is enough; otherwise also stamp the database. */
      const count = unreadCounts[menuFor] || 0;
      clearUnread(menuFor);
      if (count > 0) void markConversationRead(menuFor);
    } else {
      markUnread(menuFor);
    }
  }

  /* Block / unblock. The menu item asks; this decides. Both directions are
     confirmed because both change what the other person can do to you — the
     RPC swallows friendships, pending requests and ringing calls, and an
     accidental tap on a sheet that sits under a finger must not do that. */
  function askBlock() {
    if (!menuFor) return;
    const row = conversations.find((c) => c.id === menuFor);
    if (!row) return;
    const userId = otherUserId(row);
    if (!userId) return;
    setPendingBlock({ userId, label: labelFor(row), blocked: blockedIds.has(userId) });
  }

  async function confirmBlock() {
    if (!pendingBlock) return;
    const { userId, blocked, label } = pendingBlock;
    setBlocking(true);
    const result = blocked ? await unblockUser(userId) : await blockUser(userId);
    setBlocking(false);

    if (!result.ok) {
      /* Close the sheet either way: a dialog left sitting open under a toast
         that already explains the failure reads as a second, unanswered tap. */
      setPendingBlock(null);
      showToast(result.error);
      return;
    }

    /* The local set mirrors the server's answer; the list itself is re-read
       because a block also removes the friendship, which is what the row's
       gate and its call button were built on. */
    setBlockedIds((current) => {
      const next = new Set(current);
      if (blocked) next.delete(userId);
      else next.add(userId);
      return next;
    });
    setPendingBlock(null);
    /* The RPC is idempotent and says which of the two outcomes it reached;
       repeating the user's own words back when nothing changed would be a
       small lie about what the tap did. */
    const message = blocked
      ? result.status === "not_blocked"
        ? `${label} wasn't blocked.`
        : `Unblocked ${label}. They can message you again.`
      : result.status === "already_blocked"
        ? `${label} is already blocked.`
        : `Blocked ${label}. They can't message or call you.`;
    showToast(message, { variant: "subtle" });
    setReloadToken((token) => token + 1);
  }

  function openConversation(c: ConversationRow) {
    handleOpenConversation(c.id);
  }

  async function openFriend(friendId: string) {
    const conversation = conversations.find((row) => otherUserId(row) === friendId);
    if (conversation) {
      openConversation(conversation);
      return;
    }

    const userA = myId < friendId ? myId : friendId;
    const userB = myId < friendId ? friendId : myId;
    const { data: existing, error: existingError } = await supabase
      .from("conversations")
      .select("id")
      .eq("user_a", userA)
      .eq("user_b", userB)
      .maybeSingle();

    if (existingError) {
      console.error("Friend conversation lookup error:", existingError);
      return;
    }

    if (existing) {
      router.push(`/chat/${existing.id}`);
      return;
    }

    const { data: created, error: createError } = await supabase
      .from("conversations")
      .insert({
        user_a: userA,
        user_b: userB,
        user_a_label: "Anonymous Friend",
        user_b_label: "Anonymous Friend",
        last_message_at: new Date().toISOString(),
      })
      .select("id")
      .single();

    if (createError) {
      if (createError.code === "23505") {
        const { data: raceConversation } = await supabase
          .from("conversations")
          .select("id")
          .eq("user_a", userA)
          .eq("user_b", userB)
          .maybeSingle();
        if (raceConversation) router.push(`/chat/${raceConversation.id}`);
      } else {
        console.error("Friend conversation creation error:", createError);
      }
      return;
    }

    if (created) router.push(`/chat/${created.id}`);
  }

  /* The loading state keeps the page shell — heading, search, friends strip —
     and swaps only the list for its skeleton. The previous version replaced the
     entire screen with a centered "Loading...", so arriving at the inbox meant
     watching the layout appear twice: once as bare text, then again as the real
     thing somewhere else entirely. Holding the chrome still and filling in the
     list is what makes the same wait read as fast. */
  return (
    <main className={embedded ? "inbox-page" : "inbox-page min-h-screen theme-bg-gradient"} style={{ color: "var(--theme-text)" }}>
      {/* One shell for both layouts: the phone column keeps its max-w-2xl,
          and at lg the same shell opens up into the two-pane workspace. The
          workspace is the full viewport there — WhatsApp's split, not a
          rounded card floating in the page — so the shell drops its side
          padding at lg and lets the panes run edge to edge (see the
          "desktop inbox goes edge-to-edge" block in globals.css). */}
      <div className={embedded ? "inbox-shell w-full" : "inbox-shell mx-auto w-full max-w-2xl px-4 py-6 pb-32 sm:px-6 lg:max-w-none lg:px-0"}>
        {!embedded ? <BackButton className="inbox-back mb-2" /> : null}

        {/* Heading: a real SVG mark in an accent well — the emoji this
            replaced was the last icon on the page that wasn't an icon. */}
        {!embedded ? (
        <div className="inbox-page-heading mb-5 mt-4 flex items-center gap-3">
          <span className="inbox-heading-icon" aria-hidden>
            <MessagesSquare size={22} strokeWidth={2.1} />
          </span>
          <div className="min-w-0">
            <h1 className="page-title mb-0.5">Chats</h1>
            <p className="page-subtitle mb-0">Your anonymous conversations</p>
          </div>
        </div>
        ) : null}

        <div className="inbox-workspace lg:grid lg:grid-cols-[minmax(340px,27rem)_minmax(0,1fr)]">
          <section className="inbox-list-pane min-w-0">
            <div className="inbox-list-controls">
        {/* Search stays connected to the existing query/filter state. The
            larger glass touch target and focus ring are presentation only. */}
        <div className="inbox-search mb-5" role="search">
          <Search size={19} className="inbox-search-icon" aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search chats..."
            aria-label="Search chats"
            autoComplete="off"
            className="inbox-search-input"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="inbox-search-clear"
              aria-label="Clear search"
            >
              <X size={17} />
            </button>
          )}
        </div>

        <FriendsHeader
          friendIds={friendIds}
          onlineUserIds={onlineUserIds}
          onSelect={openFriend}
          /* The wallet pill rides the one sticky bar this screen has, so the
             balance is a tap away while reading chats — the coin spend that
             happens most often is the one inside a conversation. */
          accessory={<CoinPill balance={coinBalance} loading={coinBalance === null} />}
        />
            </div>

            {/* The chat rows own this scrollport on desktop. The controls above
                and the conversation on the right never move with it. */}
            <div className="inbox-list-scroll">
        {loading ? (
          <InboxSkeleton />
        ) : conversations.length === 0 ? (
          <GlassPanel className="rounded-3xl">
            <EmptyState
              icon={<MessagesSquare size={26} />}
              title="No conversations yet"
              description="Anyone who whispers you shows up here. Find someone active in Friends and start the first one."
              action={{ label: "Find people", href: "/friends" }}
            />
          </GlassPanel>
        ) : filtered.length === 0 ? (
          <GlassPanel className="rounded-3xl">
            <EmptyState
              icon={<SearchX size={26} />}
              title="No matches"
              description={<>Nothing here matches &ldquo;{query}&rdquo;.</>}
              className="py-8"
            />
          </GlassPanel>
        ) : (
          /* A small, deliberate gap gives each glass conversation row its own
             tap/hover surface while leaving all row behavior in ChatRow. */
          <ul className="inbox-conversation-list">
            {filtered.map((c) => {
              const unread = isUnread(c);
              const unreadCount = unreadCounts[c.id] || 0;
              const other = otherUserId(c);
              const active = onlineSet.has(other);
              const typing = typingSet.has(c.id);
              const preview = previews[c.id];
              const sentByMe = preview ? preview.sender_id === myId : false;
              /* A missed call newer than the latest message takes over the
                 row: the red entry, its own timestamp, no ticks — the message
                 preview returns the moment a newer message lands. */
              const missed = missedCalls[c.id];
              const latestMessageAt = inboxActivityAt(preview, activityAt(c, previews));
              const missedIsLatest = Boolean(
                missed &&
                  (!latestMessageAt || new Date(missed.created_at) > new Date(latestMessageAt))
              );

              /* Everything the row needs is flattened to a primitive here.
                 Passing the conversation object plus the previews map would
                 hand every row a reference that changes whenever any row's
                 data changes, and the memo would never hit. */
              return (
                <ChatRow
                  key={c.id}
                  conversationId={c.id}
                  avatarUserId={other}
                  label={labelFor(c)}
                  timestamp={
                    missedIsLatest && missed
                      ? chatListTime(missed.created_at)
                      : chatListTime(latestMessageAt)
                  }
                  previewText={missedIsLatest ? "Missed voice call" : previewText(c)}
                  unread={unread}
                  unreadCount={unreadCount}
                  active={active}
                  typing={typing}
                  showTicks={!typing && !missedIsLatest && !latestInboxReaction(preview) && sentByMe && !!preview && !preview.is_view_once}
                  deliveredAt={preview?.delivered_at ?? null}
                  readAt={preview?.read_at ?? null}
                  pinned={pinned.has(c.id)}
                  missedCall={missedIsLatest}
                  verified={isVerified(other)}
                  selected={menuFor === c.id}
                  open={isDesktop && effectiveSelectedId === c.id}
                  onOpen={handleOpenConversation}
                  onLongPress={handleLongPress}
                />
              );
            })}
          </ul>
        )}
            </div>
          </section>

          {/* ── Desktop preview pane ────────────────────────────────────
              The right half of the workspace: a live, read-only glance at
              the selected conversation (real rows from `direct_messages`,
              realtime tail), with the full chat page one click away. Below
              lg it is not rendered at all — the phone keeps the
              list-navigates-to-chat flow it has always had. */}
          <div className="inbox-preview-slot hidden lg:block">
            {selectedRow ? (
              <InboxPreviewPane
                conversationId={selectedRow.id}
                otherUserId={otherUserId(selectedRow)}
                label={labelFor(selectedRow)}
                myId={myId || null}
                online={onlineSet.has(otherUserId(selectedRow))}
                verified={isVerified(otherUserId(selectedRow))}
              />
            ) : (
              <div className="inbox-pane inbox-preview flex min-h-0 flex-col items-center justify-center gap-3 p-10 text-center">
                <span className="empty-medallion" aria-hidden>
                  <MessagesSquare size={26} />
                </span>
                <p className="text-[15px] font-bold" style={{ color: "var(--theme-text)" }}>
                  {conversations.length === 0 ? "No conversations yet" : "Select a conversation"}
                </p>
                <p className="max-w-[38ch] text-[13px]" style={{ color: "var(--theme-text-muted)" }}>
                  {conversations.length === 0
                    ? "Anyone who whispers you shows up here. Find someone active in Friends and start the first one."
                    : "Pick a chat from the list and its latest messages appear here."}
                </p>
              </div>
            )}
          </div>
        </div>
      </div>

      <InboxChatMenu
        open={menuFor !== null}
        anchor={menuAnchor}
        isPinned={menuFor ? pinned.has(menuFor) : false}
        isUnread={
          menuFor
            ? isUnread(
                conversations.find((c) => c.id === menuFor) ??
                  ({ id: menuFor } as ConversationRow)
              )
            : false
        }
        isBlocked={
          menuFor
            ? blockedIds.has(
                otherUserId(
                  conversations.find((c) => c.id === menuFor) ?? ({ id: menuFor } as ConversationRow)
                )
              )
            : false
        }
        onPin={handleMenuPin}
        onToggleRead={handleMenuToggleRead}
        onBlock={askBlock}
        onClose={closeMenu}
      />

      {pendingBlock && (
        <ConfirmDialog
          title={pendingBlock.blocked ? `Unblock ${pendingBlock.label}?` : `Block ${pendingBlock.label}?`}
          description={
            pendingBlock.blocked
              ? "They will be able to message you again and send a new friend request. Your chat history stays where it is."
              : "They won't be able to message or call you, their pending friend request is withdrawn, and any call ringing right now is cancelled. You can unblock them from this menu later."
          }
          confirmLabel={pendingBlock.blocked ? "Unblock" : "Block"}
          tone={pendingBlock.blocked ? "default" : "danger"}
          onConfirm={confirmBlock}
          onCancel={() => setPendingBlock(null)}
          loading={blocking}
        />
      )}
      {!embedded ? <BottomNavigation /> : null}
    </main>
  );
}
