import { localAccount, onLocalAccountChange } from "@/lib/localFirst/account";
import { PopupTextInput } from "@/components/PopupTextInput";
import { clearConversationUnread, localInboxByIds, localInboxWindow, saveInbox, saveInboxDelta, searchConversationIds, searchMessages, setLocalValue, tombstoneMessage } from "@/lib/localFirst/repository";
import { prewarmConversation } from "@/lib/messageStore";
import { scheduleIdleTask } from "@/lib/idleTask";
import { subscribeLocal, type LocalChange } from "@/lib/localFirst/database";
import { borderlessPopupStyle } from "@/lib/popupChrome";
import { MorphSheet } from "@/components/MorphSheet";
import Animated from "react-native-reanimated";
import { usePopupFade } from "@/lib/popupAnim";
import { MotionPresence } from "@/components/SpringModal";
import { PopupBackdrop } from "@/components/PopupBackdrop";
import { reuseSet } from "@/lib/stableCollections";
import { useScreenActive } from "@/lib/useScreenActive";
import { attachInboxReactions, createInboxReactionRefresh, fetchInboxReactions, inboxActivityAt, inboxPreviewText, latestInboxReaction } from "../../shared/inboxPreview";
import { scheduleUiWork } from "@/lib/uiWork";
import { subscribeInboxLive } from "@/lib/inboxLive";
import { sweepAndPurgeExpiredChats } from "@/lib/chatExpiry";
import { applyInboxEvent } from "@/lib/inboxLiveCore";
import { INBOX_PAGE_SIZE, applyInboxDelta, compareInboxCursor, inboxCursorOf, mergeInboxPage, reconcileInboxWindowRefresh, shouldEnterInboxWindow, sortVisibleInboxRows, type InboxCursor } from "@/lib/inboxDeltaCore";
import { activeConversationId } from "@/lib/activeConversation";
import { queueDelivered } from "@/lib/messageReceipts";
import { useTypingState } from "@/lib/useTypingState";
import Ionicons from "@expo/vector-icons/Ionicons";
import { ViewOnceMark } from "@/components/ViewOnceMark";
import { LinearGradient } from "expo-linear-gradient";
import { router, useFocusEffect } from "expo-router";
import React, { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AppState, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions, type GestureResponderEvent } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { SpringModal as Modal } from "@/components/SpringModal";
import { SafeAreaView } from "react-native-safe-area-context";

import { emojiSafeLineHeight } from "@/lib/emojiFit";
import { safeErrorMessage } from "@/lib/errors";
import { FlashList } from "@shopify/flash-list";
import { Avatar } from "@/components/Avatar";
import { Background } from "@/components/Background";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { useVerifiedSet } from "@/lib/verified";
import { ConfirmSheet } from "@/components/Sheet";
import { EmptyState } from "@/components/Screen";
import { TabSwipeYield } from "@/components/TabSwipeYield";
import { Shimmer } from "@/components/ui/Shimmer";
import { PlainPanel } from "@/components/PlainPanel";
import { blockUser, fetchBlockedIds, unblockUser } from "@/lib/blocks";
import { refreshBadges } from "@/lib/badges";
import { useChatListActions } from "@/lib/chatListActions";
import { fetchConversation, fetchConversationsPage, fetchPreviews, fetchUnreadCounts, otherParticipant } from "@/lib/dms";
import { cacheKey, readCache, useCacheHydrate, writeCacheDeferred } from "@/lib/offlineCache";
import { NetworkChip } from "@/components/NetworkChip";
import { chatListTime } from "@/lib/format";
import { startChatWithFriend } from "@/lib/friends";
import { vibrate } from "@/lib/haptics";
import { useAnonName } from "@/lib/identity";
import { presenceManager } from "@/lib/presence";
import { subscribePostgres } from "@/lib/realtimeDispatch";
import { createFocusGate } from "@/lib/focusGateCore";
import { useUserId } from "@/lib/session";
import { useObserveScreenReady } from "@/lib/useObserveScreenReady";
import { supabase } from "@/lib/supabase";
import { useToast } from "@/lib/toast";
import { isOnline, isTransportError, subscribeNetwork, useReconnect } from "@/lib/net";
import { COLORS, FILLS, GLASS, TAB_BAR_SPACE, popupShadow, useStyles } from "@/lib/theme";
import type { ConversationRow, DirectMessage } from "@/lib/types";
import { shouldRevalidate, SWR_TTL } from "@/lib/freshness";
import { ChatListSkeleton } from "@/components/skeleton/presets";

/**
 * INBOX — rebuilt to the 2026-09-24 visual reference, top to bottom:
 *
 *   1. Header — 48pt rounded-square (radius 14, `rgba(120,100,220,0.5)`) with a
 *      white chat-bubble glyph, "Chats" 20/700 and the 12pt 55%-white subtitle.
 *   2. Search — `rgba(255,255,255,0.09)` well, 0.5pt hairline, radius 12,
 *      10×14 padding, 15pt placeholder at 35% white.
 *   3. Friends — the 135° `#4a6fa5 → #5b7bc4 → #6a5acd` gradient panel, radius
 *      20, with a horizontal rail of 52pt ringed faces, each named on two lines
 *      ("DarkComet" / ".6596") with a 10pt presence dot bordered in the panel's
 *      own blue.
 *   4. "RECENT" — 12/600, 40% white, +0.5 tracking.
 *   5. The list — one matte card per chat: radius 18,
 *      a quiet half-point border and 14×16 padding. A 46pt generated
 *      anonymous avatar with a 10pt presence dot punched in the page black, then
 *      name 15/600 + stamp 12 at 35% white on the first line, preview / ticks /
 *      lock + the solid-blue unread badge on the second.
 *
 * The whole page scrolls as one surface: header, search and friends live in the
 * list's header, so the cards start under "RECENT" exactly as the reference
 * stacks them. The status bar is the device's own (`expo-status-bar`, light).
 *
 * Everything behind the pixels is unchanged: presence, pin / unread / block
 * long-press actions, the `chat_unlocks` coin gate, and pull-to-refresh.
 */

const PAGE_INSET = 16;
const ROW_AVATAR = 46;
/* The same hold the transcript uses (200 ms), measured the same way: the row
   takes its own frame on press-in (`MENU_ANCHOR_PREFETCH_MS`, with the touch
   point as a fallback), so this threshold is not paying for a measurement. */
const CHAT_ACTION_LONG_PRESS_MS = 200;
const MENU_ANCHOR_PREFETCH_MS = 48;
/* The chat popover's entrance, matched: snap into place rather than glide. */

/* Hoisted: a new `keyExtractor` identity makes the whole list re-key. */
const keyExtractor = (item: ConversationRow) => item.id;
const STRIP_AVATAR = 52;

/** 135° `#4a6fa5 → #5b7bc4 → #6a5acd`, exactly as specified. */
const STRIP_GRADIENT = ["rgba(74,111,165,0.62)", "rgba(91,123,196,0.52)", "rgba(106,90,205,0.62)"] as const;
const STRIP_DOT_BORDER = "#5b7bc4";
const OFFLINE_DOT = "#8a8aaa";
const ONLINE_DOT = "#22C55E";
const UNREAD_BLUE = "#3b9cff";
const LOCK_PURPLE = "#a78bfa";

/** "DarkComet.6596" → ["DarkComet", ".6596"]; a name without a numeric tag stays one line. */
function splitHandle(name: string): [string, string | null] {
  const match = /^(.*?)(\.\d+)$/.exec(name);
  return match ? [match[1], match[2]] : [name, null];
}

/** The inbox's cached bundle — everything one refresh produces. */
type InboxCache = {
  rows: ConversationRow[];
  previews: Record<string, DirectMessage>;
  unread: Record<string, number>;
  locked: string[];
  friendIds: string[];
};

/**
 * The chat row's measured frame, warmed while the finger is down so long-press
 * does not wait on a native measurement callback. If it is not ready in time,
 * the finite page coordinates from the gesture are a safe immediate fallback.
 */
type MenuAnchor = { x: number; y: number; height?: number };

type BlockPrompt = {
  userId: string;
  name: string;
  unblock: boolean;
};

/**
 * The Inbox (DM list), reused as the Inbox segment of the Whispers tab.
 * One component, one logic path: offline cache, realtime, search, menus
 * and chat-open all behave exactly as the old Inbox tab did. `embedded`
 * drops the page header/safe-area (the Whispers chrome provides them);
 * `active` gates live reconciliation to when the segment is visible, so
 * a hidden segment costs nothing while Whispers/Alerts are showing.
 */
export default function InboxScreen({ embedded = false, active = true }: { embedded?: boolean; active?: boolean }) {
  const userId = useUserId();
  return <Dms key={userId ?? "signed-out"} embedded={embedded} active={active} />;
}

function Dms({ embedded, active }: { embedded: boolean; active: boolean }) {
  const screenActive = useScreenActive();
  const isScreenActive = useCallback(() => active && screenActive(), [active, screenActive]);
  /* Focus gate (phase 4): this tab stays mounted while blurred, and its
     live/local subscribers used to reconcile every event anyway. While
     blurred they only mark dirty; the focus effect below reconciles once.
     Persistence (sync engine) and badges (root watcher) are outside the
     gate, so nothing correct waits for this tab to be looked at. */
  const focusGateRef = useRef(createFocusGate());
  const reconcileRef = useRef<(() => void) | null>(null);
  const styles = useStyles(makeStyles);
  const userId = useUserId();
  const { showToast } = useToast();

  const [rows, setRows] = useState<ConversationRow[]>([]);
  const [previews, setPreviews] = useState<Record<string, DirectMessage>>({});
  const [unread, setUnread] = useState<Record<string, number>>({});
  const [locked, setLocked] = useState<Set<string>>(new Set());
  const [friendIds, setFriendIds] = useState<string[]>([]);
  const [onlineIds, setOnlineIds] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [localSearchMatches, setLocalSearchMatches] = useState<ReadonlySet<string>>(() => new Set());
  /* Newest matching message per conversation — the jump target when a search
     result is opened (the chat restores it via its scroll-anchor). */
  const [localSearchHits, setLocalSearchHits] = useState<Readonly<Record<string, string>>>(() => ({}));
  const [showArchived,setShowArchived]=useState(false);
  const [loading, setLoading] = useState(true);
  const localReady=useRef(false);
  const [localError,setLocalError]=useState<string|null>(null);
  const localRefresh=useRef<(()=>void)|null>(null);
  const [online, setOnline] = useState(isOnline());
  useEffect(() => subscribeNetwork(() => setOnline(isOnline())), []);
  useObserveScreenReady(Boolean(userId) && !loading);
  const [refreshing, setRefreshing] = useState(false);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [blockedIds, setBlockedIds] = useState<Set<string>>(new Set());
  const [menuConversation, setMenuConversation] = useState<ConversationRow | null>(null);
  const [menuPoint, setMenuPoint] = useState<MenuAnchor | null>(null);
  /* Visibility is separate from the anchor: a missing/invalid measurement
     still opens safely in the centered fallback rather than dropping the menu. */
  const [menuOpen, setMenuOpen] = useState(false);
  const [blockPrompt, setBlockPrompt] = useState<BlockPrompt | null>(null);
  const [blocking, setBlocking] = useState(false);
  const inboxSnapshotRef = useRef<InboxCache>({ rows: [], previews: {}, unread: {}, locked: [], friendIds: [] });
  const refreshReactionPreviewsRef = useRef<(() => void) | null>(null);
  const loadRequestRef = useRef(0);
  /* Focus, channel readiness and a live event can all ask for the same refresh
     in the same tick. Coalesce them into one network pass; the old code ran
     two full inbox reads and repainted the list twice on a normal open. */
  const loadInFlightRef = useRef(false);
  const loadQueuedRef = useRef(false);
  const loadStartedAtRef = useRef(0);
  const unreadRevisions = useRef(new Map<string, number>());
  const navLockUntil = useRef(0);
  const inboxOwner = useRef(userId); inboxOwner.current = userId;
  const unreadRefreshTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const {
    pinned,
    archived,
    toggleArchived,
    forcedUnread,
    togglePinned,
    markUnread,
    clearUnread,
  } = useChatListActions(userId);

  /* WINDOWED INBOX (phase 2). State holds one page of conversations
     (INBOX_PAGE_SIZE) plus any pinned/archived/search rows pulled in by id;
     older conversations page in on end-reached through a (stamp, id)
     keyset cursor shared by the local DB window and the server page.
     `pageExhaustedRef` means no older conversation is known to exist. */
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const pageCursorRef = useRef<InboxCursor | null>(null);
  const pageExhaustedRef = useRef(false);
  const loadMoreInFlightRef = useRef(false);
  /* Conversations a live event touched since the last full refresh; a
     window reconcile must never roll these back. */
  const liveChangedRef = useRef(new Set<string>());
  /* Keep-by-id fetches already attempted (pinned/archived/search rows that
     turned out to be absent locally must not refetch on every render). */
  const keepAttemptedRef = useRef(new Set<string>());
  const pullInFlightRef = useRef(new Set<string>());
  const pinnedRef = useRef(pinned); pinnedRef.current = pinned;
  const archivedRef = useRef(archived); archivedRef.current = archived;
  const showArchivedRef = useRef(showArchived); showArchivedRef.current = showArchived;
  const localSearchMatchesRef = useRef(localSearchMatches); localSearchMatchesRef.current = localSearchMatches;

  const publishSnapshot = useCallback((snapshot: InboxCache) => {
    const previous = inboxSnapshotRef.current;
    inboxSnapshotRef.current = snapshot;
    if (snapshot.rows !== previous.rows) setRows(snapshot.rows);
    if (snapshot.previews !== previous.previews) setPreviews(snapshot.previews);
    if (snapshot.unread !== previous.unread) setUnread(snapshot.unread);
    if (snapshot.friendIds !== previous.friendIds) setFriendIds(snapshot.friendIds);
  }, []);

  /* OFFLINE-FIRST.
     The inbox is the screen people open on a train, so it paints from disk
     before the radio is asked anything: rows, previews, unread counts and the
     paid-unlock set come back exactly as the last successful refresh left
     them. A failed refresh then changes nothing on screen — the list stays,
     the chip in the header says why, and the next reconnect re-runs this. */
  const inboxKey = userId ? cacheKey("inbox", userId) : null;
  useEffect(() => {
    if (!userId) return;
    let alive=true;
    const apply=(saved:InboxCache,exhausted:boolean)=>{if(!alive||inboxOwner.current!==userId)return;localReady.current=true;setLocalError(null);
    const fresh:InboxCache={
      rows: saved.rows ?? [],
      previews: saved.previews ?? {},
      unread: saved.unread ?? {},
      /* THE CACHED GATE IS DELIBERATELY NOT RESTORED. The rows, previews and
         unread counts are content and hydrate exactly as they were; the gate is
         a decision, and a decision made by an older rule (or made before an
         unlock that has since been bought) only tells lies the moment it is
         painted. It is recomputed by the refresh below, and an unknown gate
         shows no lock at all — never a price. */
      locked: [],
      friendIds: saved.friendIds ?? [],
    };
    /* Reconcile instead of replace: paged-in rows older than this window and
       live events newer than the disk copy survive, and unchanged rows keep
       their identity so the list does not repaint on a fallback refresh. */
    const current=inboxSnapshotRef.current;
    publishSnapshot(current.rows.length
      ? reconcileInboxWindowRefresh(fresh,current,liveChangedRef.current,{exhausted})
      : fresh);
    setLoading(false);
    };
    const hydrate=async()=>{
      /* Bounded window, never the whole local inbox. The limit grows with
         what is already on screen so a fallback refresh cannot shrink a
         list the reader has paged through. */
      const limit=Math.max(INBOX_PAGE_SIZE,inboxSnapshotRef.current.rows.length);
      let win=await localInboxWindow(userId,{limit});
      if(!win.inbox.rows.length&&inboxKey){const legacy=await readCache<InboxCache>(inboxKey);if(legacy?.data?.rows?.length){await saveInbox(userId,legacy.data);win=await localInboxWindow(userId,{limit});}}
      if(!alive||inboxOwner.current!==userId)return;
      pageCursorRef.current=win.nextCursor;
      pageExhaustedRef.current=win.exhausted;
      setHasMore(!win.exhausted);
      apply(win.inbox,win.exhausted);
    };
    let pending = false, again = false, lastDone = 0;
    let trailing: ReturnType<typeof setTimeout> | null = null;
    const refresh = () => {
      if (!alive || localAccount() !== userId) return;
      if (pending) { again = true; return; }
      /* TRAILING COALESCING for burst writes. The first hydrate is
         immediate; later unscoped notifies inside 120ms of the last one
         collapse into a single trailing window re-read. Scoped notifies
         never reach here — they take the delta path below. */
      const sinceDone = Date.now() - lastDone;
      if (lastDone && sinceDone < 120) {
        if (!trailing) trailing = setTimeout(() => { trailing = null; refresh(); }, 120 - sinceDone);
        return;
      }
      pending = true;
      void hydrate().catch(() => { if (alive) { localReady.current = true; setLocalError("Your saved chats could not be opened. Unlock your phone and retry, or restore from the cloud when connected."); setLoading(false); } })
        .finally(() => { pending = false; lastDone = Date.now(); if (again && alive) { again = false; refresh(); } });
    };
    /* SCOPED DELTAS. A write that names its conversations re-reads exactly
       those rows and applies them as a delta — identity preserved for
       every other row, no whole-window parse, no repaint. Ids are batched
       for 50ms because background sync saves conversation-by-conversation.
       An oversized scope (exhaustive refresh) or an unscoped notify is the
       full-window fallback above. */
    const pendingDeltaIds=new Set<string>();
    let deltaTimer: ReturnType<typeof setTimeout> | null = null;
    let deltaInFlight=false;
    const flushDelta=async()=>{
      deltaTimer=null;
      if(deltaInFlight)return;
      const ids=[...pendingDeltaIds];pendingDeltaIds.clear();
      if(!ids.length||!alive)return;
      deltaInFlight=true;
      try{
        const scoped=await localInboxByIds(userId,ids);
        if(!alive||inboxOwner.current!==userId)return;
        const current=inboxSnapshotRef.current;
        const currentIds=new Set(current.rows.map(row=>row.id));
        const present=new Set(scoped.rows.map(row=>row.id));
        const keep=new Set<string>([...pinnedRef.current,...localSearchMatchesRef.current]);
        if(showArchivedRef.current)for(const id of archivedRef.current)keep.add(id);
        const result=applyInboxDelta(current,{
          upserts:scoped.rows
            .filter(row=>shouldEnterInboxWindow(row,{present:currentIds.has(row.id),tailCursor:pageCursorRef.current,keepIds:keep}))
            .map(row=>{
              const stored=scoped.previews[row.id];
              const live=current.previews[row.id];
              return {id:row.id,row,
              /* A preview the DB does not have yet may be a live event whose
                 save is still in flight; only delete when nothing live is
                 known about the row. A stored preview for the same message
                 keeps its attached reaction, which is not persisted. */
              preview:stored
                ? (live?.id===stored.id&&live.inbox_reaction?{...stored,inbox_reaction:live.inbox_reaction}:stored)
                : (liveChangedRef.current.has(row.id)?undefined:null),
              unread:scoped.unread[row.id]??0,
              locked:scoped.locked.includes(row.id)};
            }),
          deletes:ids.filter(id=>!present.has(id)&&currentIds.has(id)),
          friendIds:scoped.friendIds.length?scoped.friendIds:undefined,
        });
        if(result.changed)publishSnapshot(result.snapshot);
      }catch{/* a failed delta read leaves the list as-is; the next refresh reconciles */}
      finally{
        deltaInFlight=false;
        if(pendingDeltaIds.size&&alive&&!deltaTimer)deltaTimer=setTimeout(()=>{void flushDelta();},50);
      }
    };
    let fullDirty=false;
    const onLocalChange=(change?:LocalChange)=>{
      if(!alive||localAccount()!==userId)return;
      if(change?.kind&&change.kind!=="inbox")return;
      const ids=change?.conversationIds;
      if(!focusGateRef.current.noteEvent()){
        /* Blurred: remember exactly what changed, reconcile on focus. */
        if(ids&&ids.length&&ids.length<=200)for(const id of ids)pendingDeltaIds.add(id);
        else fullDirty=true;
        return;
      }
      if(ids&&ids.length&&ids.length<=200){
        for(const id of ids)pendingDeltaIds.add(id);
        if(!deltaTimer)deltaTimer=setTimeout(()=>{void flushDelta();},50);
        return;
      }
      refresh();
    };
    reconcileRef.current=()=>{
      if(!alive)return;
      if(fullDirty){fullDirty=false;pendingDeltaIds.clear();refresh();}
      else if(pendingDeltaIds.size)void flushDelta();
      refreshReactionPreviewsRef.current?.();
    };
    localRefresh.current = refresh; refresh();
    const stop = subscribeLocal(userId, onLocalChange);
    const account = onLocalAccountChange(refresh);
    return () => { alive = false; if (trailing) clearTimeout(trailing); if (deltaTimer) clearTimeout(deltaTimer); stop(); account(); };
  }, [userId,inboxKey,publishSnapshot]);

  const load = useCallback(async () => {
    if (!userId) return;
    if (loadInFlightRef.current) { loadQueuedRef.current = true; return; }
    loadInFlightRef.current = true;
    loadStartedAtRef.current = Date.now();
    const request = ++loadRequestRef.current;
    const unreadAtStart = new Map(unreadRevisions.current);

    try {
      /* A known-offline refresh must not spend 25 seconds waiting for a radio
         that is already down. Hydration has painted the last good bundle; the
         reconnect listener below will refresh it when the network returns. */
      if (!isOnline()) return;

      /* The conversation index is the critical path. Paint/reconcile it as soon
         as it answers; previews, unread totals, blocks and friend/unlock metadata
         settle in parallel and never hold the inbox behind secondary queries.
         Only the first page is fetched: older conversations page in on
         end-reached, and rows already paged in survive this refresh. */
      const page = await fetchConversationsPage(userId, { limit: INBOX_PAGE_SIZE });
      const conversations = page.rows;
      if (request !== loadRequestRef.current || inboxOwner.current !== userId) return;

      const changedAtIndex = new Set([...unreadRevisions.current].filter(([id, revision]) => revision !== unreadAtStart.get(id)).map(([id]) => id));
      for (const id of liveChangedRef.current) changedAtIndex.add(id);
      const beforeIndex = inboxSnapshotRef.current;
      const partialSnapshot = reconcileInboxWindowRefresh<InboxCache>(
        { rows: conversations, previews: beforeIndex.previews, unread: beforeIndex.unread, locked: [], friendIds: beforeIndex.friendIds },
        beforeIndex, changedAtIndex, { exhausted: page.exhausted });
      publishSnapshot(partialSnapshot);
      /* Cursor: the page tail, unless the reader has already paged deeper —
         a head refresh must not rewind pagination into duplicate pages. */
      const pageTail = conversations.length ? inboxCursorOf(conversations[conversations.length - 1]) : null;
      if (page.exhausted) {
        pageCursorRef.current = pageTail;
        pageExhaustedRef.current = true;
      } else {
        if (!pageCursorRef.current || (pageTail && compareInboxCursor(pageCursorRef.current, pageTail) < 0))
          pageCursorRef.current = pageTail;
        /* A non-exhaustive head page proves older rows exist somewhere;
           loadMore rediscovers the true end even if an offline window
           previously reported exhaustion. */
        pageExhaustedRef.current = false;
      }
      setHasMore(!pageExhaustedRef.current);
      keepAttemptedRef.current.clear();
      setLoading(false);
      if (inboxKey) writeCacheDeferred<InboxCache>(inboxKey, partialSnapshot);

      const ids = conversations.map((row) => row.id);
      const [previewMap, unreadMap, blocked, friendshipResult] = await Promise.all([
        fetchPreviews(ids),
        fetchUnreadCounts(ids, userId),
        fetchBlockedIds(userId),
        supabase.from("friends").select("friend_id").eq("user_id", userId),
      ]);
      if (request !== loadRequestRef.current || inboxOwner.current !== userId) return;

      setBlockedIds(blocked);

      /* One read of `friends` answers what the screen still needs: which faces
         belong in the strip. A failed metadata read keeps the last known roster
         rather than emptying the strip over a transient error. */
      const friendshipError = friendshipResult.error;
      const roster = friendshipError
        ? inboxSnapshotRef.current.friendIds
        : (friendshipResult.data ?? []).map((row) => (row as any).friend_id as string);
      const friendSet = new Set(roster);
      setFriendIds(roster);

      /* NO ROW IS PRE-LOCKED ANY MORE (2026-11-18).
         The inbox used to mark a conversation as paywalled when its ten free
         texts were spent or its relationship offered no free tier. Neither
         exists: a conversation opens on its FIRST message out of the day's
         new-chat allowance, so a lock glyph here would quote a price that is
         usually not owed. The price is stated where a send is actually refused —
         in the thread, by the server's own answer. `locked` is kept (always
         empty) so the cached-snapshot shape and the row renderer keep working. */
      setLocked(new Set<string>());

      /* Keep events that arrived while the secondary reads were running: a
         realtime message newer than the fetched preview must not be rolled back
         by a slow inbox refresh. */
      const live = inboxSnapshotRef.current;
      const changed = new Set([...unreadRevisions.current].filter(([id, revision]) => revision !== unreadAtStart.get(id)).map(([id]) => id));
      for (const id of liveChangedRef.current) changed.add(id);
      const snapshot = reconcileInboxWindowRefresh<InboxCache>({ rows: conversations, previews: previewMap,
        unread: unreadMap, locked: [], friendIds: roster }, live, changed, { exhausted: page.exhausted });
      publishSnapshot(snapshot);
      liveChangedRef.current.clear();
      refreshReactionPreviewsRef.current?.();
      /* Persist exactly this page as a delta; paged-in older rows and their
         previews are already on disk and are not rewritten. */
      void saveInboxDelta(userId,{
        upserts: conversations.map((row) => ({ id: row.id, row, preview: previewMap[row.id], unread: unreadMap[row.id] ?? 0, locked: false })),
        friendIds: roster,
      }).catch(()=>{});
      if (inboxKey) writeCacheDeferred<InboxCache>(inboxKey, snapshot);

      /* THE INBOX WARMS THE THREADS ITS READER IS MOST LIKELY TO OPEN.
         Opening a chat used to start from an empty screen and wait for
         SQLCipher (and, on a bad connection, for the network) before showing
         anything. The newest few conversations are read into the RAM snapshot
         here, on the first idle slot after the list has painted, so the tap
         itself paints real messages on the next screen's first frame. Bounded
         on purpose: six threads, once per refresh, after the interaction. */
      const warm = snapshot.rows.slice(0, 6).map((row) => row.id);
      if (warm.length) {
        scheduleIdleTask(() => {
          if (inboxOwner.current !== userId) return;
          for (const id of warm) void prewarmConversation(userId, id);
          /* Warm the conversation ROUTE SHELL too: first tap used to pay
             module evaluation + mount of the whole chat screen inside the
             transition. Prefetching with the top chat mounts it behind
             the inbox at idle instead. */
          if (warm[0]) router.prefetch({ pathname: "/conversation", params: { conversationId: warm[0] } });
        });
      }
    } catch (error) {
      /* A transport failure is not an error state for this screen: cached rows
         stay on screen and the network chip explains why they may be stale. */
      if (request === loadRequestRef.current && inboxOwner.current === userId && inboxSnapshotRef.current.rows.length === 0 && !isTransportError(error)) {
        showToast("Couldn't load conversations.", { variant: "error" });
      }
    } finally {
      const current = request === loadRequestRef.current && inboxOwner.current === userId;
      if (current) {
        if(localReady.current||inboxSnapshotRef.current.rows.length||!isOnline())setLoading(false);
        if (!loadQueuedRef.current) setRefreshing(false);
      }
      loadInFlightRef.current = false;
      if (inboxOwner.current !== userId) loadQueuedRef.current = false;
      else if (loadQueuedRef.current) {
        loadQueuedRef.current = false;
        void load();
      }
    }
  }, [inboxKey, publishSnapshot, showToast, userId]);

  /* A reconnect re-runs the whole load rather than only the previews: the
     unread counts and the unlock set can both have moved while the radio was
     down, and one bundled refresh is cheaper than three targeted ones. */
  useReconnect(
    useCallback(() => {
      if (isScreenActive()) void load();
      else inboxLoadedAt.current = 0;
    }, [load, isScreenActive])
  );

/* PAGE IN OLDER CONVERSATIONS. Online, the server page is authoritative
     (fresh previews/unread, revoked rows simply absent); offline, the
     local DB window answers from the same keyset cursor. Single-flight;
     a page of pure duplicates (cursor drift between exact-activity and
     table ordering) chains to the next page instead of stalling, bounded
     so a pathological cursor cannot loop. */
  const loadMore = useCallback(async () => {
    if (!userId || loadMoreInFlightRef.current || pageExhaustedRef.current) return;
    loadMoreInFlightRef.current = true;
    setLoadingMore(true);
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const cursor = pageCursorRef.current;
        let merged;
        if (isOnline()) {
          const page = await fetchConversationsPage(userId, { limit: INBOX_PAGE_SIZE, cursor });
          if (inboxOwner.current !== userId) return;
          const ids = page.rows.map((row) => row.id);
          const [previewMap, unreadMap] = await Promise.all([
            fetchPreviews(ids),
            fetchUnreadCounts(ids, userId),
          ]);
          if (inboxOwner.current !== userId) return;
          merged = mergeInboxPage(inboxSnapshotRef.current,
            { rows: page.rows, previews: previewMap, unread: unreadMap },
            { limit: INBOX_PAGE_SIZE, previousCursor: cursor });
          pageExhaustedRef.current = page.exhausted;
          void saveInboxDelta(userId, {
            upserts: page.rows.map((row) => ({ id: row.id, row, preview: previewMap[row.id], unread: unreadMap[row.id] ?? 0 })),
          }).catch(() => {});
        } else {
          const win = await localInboxWindow(userId, { limit: INBOX_PAGE_SIZE, cursor });
          if (inboxOwner.current !== userId) return;
          merged = mergeInboxPage(inboxSnapshotRef.current,
            { rows: win.inbox.rows, previews: win.inbox.previews, unread: win.inbox.unread, locked: win.inbox.locked },
            { limit: INBOX_PAGE_SIZE, previousCursor: cursor });
          pageExhaustedRef.current = win.exhausted;
        }
        pageCursorRef.current = merged.cursor;
        setHasMore(!pageExhaustedRef.current);
        if (merged.snapshot !== inboxSnapshotRef.current) {
          publishSnapshot(merged.snapshot);
          refreshReactionPreviewsRef.current?.();
        }
        if (merged.addedIds.length || pageExhaustedRef.current) break;
      }
    } catch {
      /* Keep hasMore as-is: the next end-reached retries the same cursor. */
    } finally {
      loadMoreInFlightRef.current = false;
      setLoadingMore(false);
    }
  }, [publishSnapshot, userId]);

  /* Keep the event handler's snapshot aligned with local actions such as
     opening a chat (which clears its unread count) and pinning/unpinning. */
  useEffect(() => {
    inboxSnapshotRef.current = {
      ...inboxSnapshotRef.current,
      rows,
      previews,
      unread,
      locked: [...locked],
      friendIds,
    };
  }, [friendIds, locked, previews, rows, unread]);

  useEffect(() => () => {
    for (const timer of unreadRefreshTimersRef.current.values()) clearTimeout(timer);
    unreadRefreshTimersRef.current.clear();
  }, []);

  /* A new message reconciles the visible inbox immediately; waiting for a tab
     focus or a pull-to-refresh made the latest chat look stale. */
  useEffect(() => {
    if (!userId) return;
    let disposed = false;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    /* Full refresh is the fallback for delta uncertainty only, single-flight
       in load() and rate-limited here: at most one event-driven reload per
       750ms window, however chatty the channel gets. */
    const reload = () => {
      if (!isScreenActive()) { inboxLoadedAt.current = 0; return; }
      if (refreshTimer) return;
      const wait = Math.max(80, 750 - (Date.now() - loadStartedAtRef.current));
      refreshTimer = setTimeout(() => { refreshTimer = null; void load(); }, wait);
    };
    /* Channel readiness is not a second reason to fetch the same inbox that a
       focus refresh just started. Only a readiness signal after the opening
       burst gets its own catch-up read. */
    const readyReload = () => {
      if (Date.now() - loadStartedAtRef.current < 750) return;
      reload();
    };
    /* A conversation outside the loaded window just became active (brand
       new, or an old thread beyond the page). Pull exactly that row in as
       a delta instead of reloading the whole inbox for one message. */
    const pullConversation = async (cid: string, message: DirectMessage) => {
      if (pullInFlightRef.current.has(cid)) return;
      pullInFlightRef.current.add(cid);
      try {
        const row = await fetchConversation(cid);
        if (disposed || inboxOwner.current !== userId) return;
        if (!row) { reload(); return; }
        const counts = await fetchUnreadCounts([cid], userId).catch(() => ({} as Record<string, number>));
        if (disposed || inboxOwner.current !== userId) return;
        const preview = message?.id && message.created_at ? message : undefined;
        const unreadCount = counts[cid] ?? (message?.sender_id && message.sender_id !== userId ? 1 : 0);
        liveChangedRef.current.add(cid);
        const result = applyInboxDelta(inboxSnapshotRef.current, {
          upserts: [{ id: cid, row, preview, unread: unreadCount }],
        });
        if (result.changed) publishSnapshot(result.snapshot);
        void saveInboxDelta(userId, {
          upserts: [{ id: cid, row, preview, unread: unreadCount }],
        }).catch(() => {});
      } catch {
        reload();
      } finally {
        pullInFlightRef.current.delete(cid);
      }
    };
    /* The latest message was deleted: fetch this conversation's replacement
       preview/unread only, not the whole inbox. */
    const refreshConversationPreview = async (cid: string) => {
      try {
        const [previewMap, counts] = await Promise.all([
          fetchPreviews([cid]),
          fetchUnreadCounts([cid], userId),
        ]);
        if (disposed || inboxOwner.current !== userId) return;
        liveChangedRef.current.add(cid);
        const result = applyInboxDelta(inboxSnapshotRef.current, {
          upserts: [{ id: cid, preview: previewMap[cid] ?? null, unread: counts[cid] ?? 0 }],
        });
        if (result.changed) publishSnapshot(result.snapshot);
        void saveInboxDelta(userId, {
          upserts: [{ id: cid, preview: previewMap[cid], unread: counts[cid] ?? 0 }],
        }).catch(() => {});
      } catch {
        reload();
      }
    };
    const stop = subscribeInboxLive(userId, event => {
      if (disposed || inboxOwner.current !== userId || event.eventType === "typing") return;
      const message = event.new as DirectMessage;
      const cid = message.conversation_id ?? event.old.conversation_id;
      /* A deleted latest message must not be resurrected from the local
         messages table on the next offline hydration. */
      if (event.eventType === "DELETE" && cid && (message.id ?? event.old.id))
        void tombstoneMessage(userId, message.id ?? event.old.id!, cid).catch(() => {});
      if (event.eventType === "INSERT" && message.sender_id !== userId && message.id) queueDelivered([message.id]);
      if (!focusGateRef.current.noteEvent()) {
        /* Blurred tab: tombstone + delivered ack above are correctness and
           stay; the reconcile (apply/pull/publish/save) waits for focus,
           where the dirty gate + stale stamp force exactly one refresh.
           The sync engine persists the row meanwhile. */
        inboxLoadedAt.current = 0;
        return;
      }
      /* Outside the window: scoped pull, never a full reload. DELETE for an
         unloaded conversation needs nothing — it is not on screen. */
      if (cid && !inboxSnapshotRef.current.rows.some(row => row.id === cid)) {
        if (event.eventType !== "DELETE") void pullConversation(cid, message);
        return;
      }
      const result = applyInboxEvent(inboxSnapshotRef.current, event, userId, AppState.currentState === "active" ? activeConversationId() : null);
      if (cid && (result.changed || (event.eventType === "UPDATE" && message.read_at))) {
        liveChangedRef.current.add(cid);
        unreadRevisions.current.set(cid, (unreadRevisions.current.get(cid) ?? 0) + 1);
        if (unreadRevisions.current.size > 2000) for (const id of unreadRevisions.current.keys()) {
          if (unreadRevisions.current.size <= 1500) break;
          if (!inboxSnapshotRef.current.rows.some(row => row.id === id)) unreadRevisions.current.delete(id);
        }
      }
      if (result.changed && cid) {
        publishSnapshot(result.snapshot);
        if (!isScreenActive()) inboxLoadedAt.current = 0;
        /* One-row delta write. The old path rewrote the whole inbox to
           SQLite and the offline cache on every message, then re-read it. */
        const row = result.snapshot.rows.find(candidate => candidate.id === cid);
        void saveInboxDelta(userId, {
          upserts: [{ id: cid, row, preview: result.snapshot.previews[cid] ?? null, unread: result.snapshot.unread[cid] ?? 0 }],
        }).catch(() => {});
      }
      if (event.eventType === "UPDATE" && message.read_at && message.sender_id !== userId && cid && isScreenActive()) {
        const timers = unreadRefreshTimersRef.current;
        const old = timers.get(cid); if (old) clearTimeout(old);
        timers.set(cid, setTimeout(() => {
          timers.delete(cid);
          if (!isScreenActive()) { inboxLoadedAt.current = 0; return; }
          const version = unreadRevisions.current.get(cid);
          void fetchUnreadCounts([cid], userId).then(counts => {
            if (disposed || inboxOwner.current !== userId || unreadRevisions.current.get(cid) !== version) return;
            if (!isScreenActive()) { inboxLoadedAt.current = 0; return; }
            const result = applyInboxDelta(inboxSnapshotRef.current, {
              upserts: [{ id: cid, unread: counts[cid] ?? 0 }],
            });
            if (result.changed) publishSnapshot(result.snapshot);
            void saveInboxDelta(userId, { upserts: [{ id: cid, unread: counts[cid] ?? 0 }] }).catch(() => {});
          }).catch(() => {});
        }, 140));
      }
      if (result.reload) {
        if (cid && inboxSnapshotRef.current.rows.some(row => row.id === cid))
          void refreshConversationPreview(cid);
        else reload();
      }
    }, readyReload);
    return () => {
      disposed = true; stop(); if (refreshTimer) clearTimeout(refreshTimer);
      for (const timer of unreadRefreshTimersRef.current.values()) clearTimeout(timer);
      unreadRefreshTimersRef.current.clear();
    };
  }, [load, publishSnapshot, userId, isScreenActive]);

  /* BADGES FOR THE WHOLE LIST, FROM THE SHARED STORE.
   *
   * This used to fire a `verified_author_ids` request every time `rows`
   * changed — and `rows` changes on every incoming message, read receipt and
   * realtime event, so a busy inbox made a request per event. The store below
   * answers from cache, coalesces the ids these rows and friends need into one
   * batch, and costs nothing when nothing is stale. See lib/verified.ts. */
  const verifiedIds = useVerifiedSet(
    useMemo(
      () => [
        ...rows.map((row) => (userId ? otherParticipant(row, userId) : null)).filter((id): id is string => Boolean(id)),
        ...friendIds,
      ],
      [friendIds, rows, userId]
    )
  );

  useFocusEffect(useCallback(() => {
    if (focusGateRef.current.setFocused(true)) reconcileRef.current?.();
    return () => { focusGateRef.current.setFocused(false); };
  }, []));

  useFocusEffect(useCallback(() => {
    if (!userId) {
      setOnlineIds(new Set());
      return;
    }
    const unsubscribe = presenceManager.subscribeInterest(
      () => [
        ...inboxSnapshotRef.current.rows.map((row) => otherParticipant(row, userId)),
        ...inboxSnapshotRef.current.friendIds,
      ],
      (online) => setOnlineIds(previous => reuseSet(previous, new Set(online)))
    );
    const connectTask = scheduleUiWork(() => { void presenceManager.connect(userId); });
    return () => {
      connectTask.cancel();
      unsubscribe();
      // Let expo-image's native LRU manage memory. Clearing the global cache
      // here forces every other page to decode its visible images again.
    };
  }, [userId]));

  /* Focus is not a refresh signal on its own — a user moving between the
     inbox and a chat would otherwise re-read every conversation on each
     return, and the list would repaint under their thumb. */
  const inboxLoadedAt = useRef(0);
  useFocusEffect(
    useCallback(() => {
      if (!userId) return;
      const task = scheduleUiWork(() => {
        if (!isScreenActive()) return;
        const snapshot = inboxSnapshotRef.current;
        setRows(snapshot.rows); setPreviews(snapshot.previews); setUnread(snapshot.unread);
        void refreshBadges(userId);
        void sweepAndPurgeExpiredChats(userId);
        if (shouldRevalidate(inboxLoadedAt.current, SWR_TTL.volatile)) {
          inboxLoadedAt.current = Date.now();
          void load();
        }
      });
      return () => task.cancel();
    }, [isScreenActive, load, userId])
  );

  /* Segment activation is the embedded equivalent of tab focus: becoming
     the visible Whispers segment reconciles once if stale, exactly like
     returning to the old Inbox tab did. */
  const wasActiveRef = useRef(active);
  useEffect(() => {
    const becameActive = active && !wasActiveRef.current;
    wasActiveRef.current = active;
    if (!becameActive || !userId) return;
    if (focusGateRef.current.setFocused(true)) reconcileRef.current?.();
    void refreshBadges(userId);
    if (shouldRevalidate(inboxLoadedAt.current, SWR_TTL.volatile)) {
      inboxLoadedAt.current = Date.now();
      void load();
    }
  }, [active, load, userId]);

  /* Reactions do not write a DM. One focused subscription and one batched read
     keep them live without refreshing friendships, counts or the whole inbox. */
  useEffect(() => {
    if (!userId) return;
    const refresh = createInboxReactionRefresh(
      () => fetchInboxReactions(supabase, inboxSnapshotRef.current.rows.map(row => row.id)),
      reactions => {
        if (inboxOwner.current !== userId || !isScreenActive()) return;
        const current = inboxSnapshotRef.current;
        const next = { ...current, previews: attachInboxReactions(current.previews, reactions) };
        publishSnapshot(next);
      },
    );
    /* Shared dispatch binding: the same message_reactions channel the
       sync engine and open conversation hold (RLS scopes delivery to my
       conversations). Blurred events mark the focus gate dirty; the
       reconcile on focus refreshes reaction previews once. */
    const stop = subscribePostgres({ table: "message_reactions" }, () => {
      if (focusGateRef.current.noteEvent()) refresh.refresh();
    });
    refreshReactionPreviewsRef.current = refresh.refresh;
    refresh.refresh();
    return () => {
      if (refreshReactionPreviewsRef.current === refresh.refresh) refreshReactionPreviewsRef.current = null;
      refresh.dispose(); stop();
    };
  }, [publishSnapshot, userId]);

  /* Keep the field ahead of the list: typing must not wait for a 1,000-row
     filter. The deferred query settles into the same memoised pass, and the
     needle is normalised once instead of once per row. */
  const deferredSearch = useDeferredValue(search);
  const searchNeedle = deferredSearch.trim().toLowerCase();
  /* Search the encrypted transcript cache too, not only the latest preview.
     This is the difference between "find this chat" and "find this message"
     when the device is offline. */
  useEffect(() => {
    if (!userId || !searchNeedle) {
      setLocalSearchMatches((current) => (current.size ? new Set() : current));
      setLocalSearchHits((current) => (Object.keys(current).length ? {} : current));
      return;
    }
    let alive = true;
    const timer = setTimeout(() => {
      void searchConversationIds(userId, deferredSearch.trim())
        .then((ids) => { if (alive) setLocalSearchMatches(ids); })
        .catch(() => {});
      void searchMessages(userId, deferredSearch.trim(), 50)
        .then((hits) => {
          if (!alive) return;
          const byConversation: Record<string, string> = {};
          for (const hit of hits) byConversation[hit.conversation_id] ??= hit.message_id;
          setLocalSearchHits(byConversation);
        })
        .catch(() => {});
    }, 120);
    return () => { alive = false; clearTimeout(timer); };
  }, [deferredSearch, searchNeedle, userId]);
  const filtered = useMemo(() => {
    if (!searchNeedle) return rows;
    return rows.filter((row) => {
      const other = userId ? otherParticipant(row, userId) : null;
      const preview = previews[row.id];
      /* Chat anonymity is global: the search matches the anonymous handle
         and the message text. A peer's real display name is not part of
         the inbox and is never searched. */
      const haystack = `${other ?? ""} ${preview?.content ?? ""}`.toLowerCase();
      return haystack.includes(searchNeedle) || localSearchMatches.has(row.id);
    });
  }, [localSearchMatches, previews, rows, searchNeedle, userId]);

  /* Pinned chats stay above the rest of the inbox, while preserving the
     server's latest-message order inside each group. */
  const visibleRows = useMemo(() => {
    const kept = filtered.filter(row => showArchived ? archived.has(row.id) : !archived.has(row.id));
    /* Pinned first, then exact activity; timestamps parsed once per row in
       the core sort, never inside the comparator. */
    return sortVisibleInboxRows(kept, pinned,
      row => inboxActivityAt(previews[row.id], row.latest_message_at ?? row.last_message_at));
  }, [filtered, pinned, previews, archived, showArchived]);

  /* PINNED / ARCHIVED / SEARCH ROWS BEYOND THE WINDOW.
     Pagination must never hide a pinned chat, an archived chat in the
     archived view, or a search hit: those ids are fetched by id from the
     local DB and merged as a delta. Search text matches come from the
     local FTS index over every cached message (searchConversationIds), so
     a hit beyond the window is found and pulled in here; a conversation
     with no cached messages cannot match text search until it pages in. */
  useEffect(() => {
    if (!userId) return;
    const wanted = new Set<string>([...pinned, ...localSearchMatches]);
    if (showArchived) for (const id of archived) wanted.add(id);
    const present = new Set(inboxSnapshotRef.current.rows.map(row => row.id));
    const missing = [...wanted].filter(id => !present.has(id) && !keepAttemptedRef.current.has(id));
    if (!missing.length) return;
    for (const id of missing) keepAttemptedRef.current.add(id);
    let alive = true;
    void localInboxByIds(userId, missing).then(scoped => {
      if (!alive || inboxOwner.current !== userId || !scoped.rows.length) return;
      const result = applyInboxDelta(inboxSnapshotRef.current, {
        upserts: scoped.rows.map(row => ({ id: row.id, row, preview: scoped.previews[row.id] ?? null, unread: scoped.unread[row.id] ?? 0, locked: scoped.locked.includes(row.id) })),
      });
      if (result.changed) {
        publishSnapshot(result.snapshot);
        refreshReactionPreviewsRef.current?.();
      }
    }).catch(() => {});
    return () => { alive = false; };
  }, [userId, pinned, archived, showArchived, localSearchMatches, rows, publishSnapshot]);

  /* A first page that filters down to a handful of visible rows (most of
     it archived) may never reach the end-reached threshold; pull one more
     page so the screen fills. Capped to the first window so this can
     never page the whole inbox by itself. */
  useEffect(() => {
    if (hasMore && !loading && !searchNeedle && !showArchived &&
        visibleRows.length > 0 && visibleRows.length < 20 && rows.length <= INBOX_PAGE_SIZE)
      void loadMore();
  }, [hasMore, loading, searchNeedle, showArchived, visibleRows.length, rows.length, loadMore]);

  /* The strip's order is the web's: whoever is online first, everyone else in
     roster order (deduped, since `friends` stores both directions of a pair). */
  const stripFriends = useMemo(() => {
    const unique = Array.from(new Set(friendIds));
    return unique.sort((a, b) => Number(onlineIds.has(b)) - Number(onlineIds.has(a)));
  }, [friendIds, onlineIds]);

  /** Web `openFriend` — find-or-create the 1:1 conversation, then open it. */
  const openFriend = useCallback(
    async (friendId: string) => {
      if (!userId || openingId) return;
      vibrate("tap");
      setOpeningId(friendId);
      try {
        const result = await startChatWithFriend(userId, friendId);
        if (!result.ok || !result.conversationId) {
          showToast(safeErrorMessage(result.error, "Couldn't open that chat."), { variant: "error" });
          return;
        }
        void prewarmConversation(userId, result.conversationId);
        router.push({
          pathname: "/conversation",
          params: { conversationId: result.conversationId },
        });
      } finally {
        setOpeningId(null);
      }
    },
    [openingId, showToast, userId]
  );

  const openConversation = useCallback(
    (conversation: ConversationRow) => {
      /* Double-tap pushed two conversation screens; one push per gesture. */
      const now = Date.now();
      if (now < navLockUntil.current) return;
      navLockUntil.current = now + 600;
      vibrate("tap");
      const other = userId ? otherParticipant(conversation, userId) : null;
      /* NAVIGATE FIRST. Unread bookkeeping used to run before the push:
         state writes re-rendered the inbox in the navigation commit and
         DB writes queued on the serial local queue ahead of the chat's own
         hydration reads. Press-in already prewarmed the thread (single-
         flight now); a second prewarm here was pure queue pileup. */
      const open = () => {
        router.push({
          pathname: "/conversation",
          params: { conversationId: conversation.id, ...(other ? { otherId: other } : {}) },
        });
      };
      /* Opening a search result lands on the matching message: persist it
         as the thread's scroll anchor (the chat's hydration restores
         exactly that window) before navigating. */
      const hitId = localSearchHits[conversation.id];
      if (userId && hitId) {
        /* Navigate now: the anchor write and the chat's anchor read share
           the serial local DB queue, so ordering is preserved without
           making the tap wait on SQLite. */
        void setLocalValue(userId, `scroll-anchor:${conversation.id}`, hitId).catch(() => {});
      }
      open();
      /* Deferred to idle/transition-end: badge clears a beat later, the
         chat opens now. */
      scheduleUiWork(() => {
        clearUnread(conversation.id);
        unreadRevisions.current.set(conversation.id, (unreadRevisions.current.get(conversation.id) ?? 0) + 1);
        setUnread((current) => (current[conversation.id] ? { ...current, [conversation.id]: 0 } : current));
        if (userId) void clearConversationUnread(userId, conversation.id).catch(() => {});
      });
    },
    [clearUnread, localSearchHits, userId]
  );

  const closeMenu = useCallback(() => {
    /* Keep the selected row and anchor through the 90ms outro. Clearing either
       here made the still-mounted modal jump to its centered fallback mid-fade. */
    setMenuOpen(false);
  }, []);

  const clearMenuSelection = useCallback(() => {
    setMenuConversation(null);
    setMenuPoint(null);
  }, []);

  const openMenu = useCallback((conversation: ConversationRow, anchor: MenuAnchor | null) => {
    vibrate("select");
    setMenuPoint(anchor);
    setMenuConversation(conversation);
    setMenuOpen(true);
  }, []);

  const selectedOtherId = menuConversation && userId ? otherParticipant(menuConversation, userId) : null;
  const selectedDisplayName = useAnonName(selectedOtherId ?? "");
  const selectedName = selectedOtherId ? selectedDisplayName : "Chat options";
  const selectedIsUnread = menuConversation
    ? (unread[menuConversation.id] ?? 0) > 0 || forcedUnread.has(menuConversation.id)
    : false;

  const chooseBlockAction = useCallback(() => {
    if (!menuConversation || !selectedOtherId) return;
    const name = selectedName;
    const unblock = blockedIds.has(selectedOtherId);
    closeMenu();
    setBlockPrompt({ userId: selectedOtherId, name, unblock });
  }, [blockedIds, closeMenu, menuConversation, selectedName, selectedOtherId]);

  const confirmBlockAction = useCallback(async () => {
    if (!blockPrompt || blocking) return;
    setBlocking(true);
    const result = blockPrompt.unblock
      ? await unblockUser(blockPrompt.userId)
      : await blockUser(blockPrompt.userId);

    if (result.ok) {
      setBlockPrompt(null);
      setBlockedIds((current) => {
        const next = new Set(current);
        if (blockPrompt.unblock) next.delete(blockPrompt.userId);
        else next.add(blockPrompt.userId);
        return next;
      });
      showToast(
        blockPrompt.unblock
          ? result.friendshipRestored
            ? "Unblocked. Your friendship is live again."
            : "Account unblocked."
          : "Account blocked. Messages and calls are paused.",
        { variant: "success" }
      );
      void load();
    } else {
      showToast(safeErrorMessage(result.error), { variant: "error" });
    }
    setBlocking(false);
  }, [blockPrompt, blocking, load, showToast]);

  const showEmpty = !loading && visibleRows.length === 0;

  /* One row renderer for the life of the screen. Together with the memoised
     row and the stable `openConversation`/`openMenu` callbacks, a state change
     that does not touch the rows leaves every one of them alone. */
  const renderRow = useCallback(
    ({ item }: { item: ConversationRow }) => (
      <ChatCard
        conversation={item}
        myId={userId ?? ""}
        preview={previews[item.id]}
        unreadCount={unread[item.id] ?? 0}
        forcedUnread={forcedUnread.has(item.id)}
        locked={locked.has(item.id)}
        pinned={pinned.has(item.id)}
        verified={userId ? verifiedIds.has(otherParticipant(item, userId) ?? "") : false}
        online={userId ? onlineIds.has(otherParticipant(item, userId) ?? "") : false}
        held={menuOpen && menuConversation?.id === item.id}
        onOpen={openConversation}
        onLongPress={openMenu}
      />
    ),
    [forcedUnread, locked, menuConversation?.id, menuOpen, onlineIds, openConversation, openMenu, pinned, previews, unread, userId, verifiedIds]
  );

  return (
    <View style={styles.root}>
      <Background />
      <SafeAreaView style={styles.flex} edges={embedded ? ["left", "right"] : ["top", "left", "right"]}>
        <FlashList
          data={visibleRows}
          keyExtractor={keyExtractor}
          /* v2 default drawDistance (250dp ≈ 3 rows) is outrun by a fast
             fling; ~8 rows of runway keeps recycling ahead of the finger. */
          drawDistance={700}
          style={styles.flex}
          contentContainerStyle={[styles.list, { paddingBottom: TAB_BAR_SPACE + 24 }]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          /* FlashList recycling (added 2026-10): the inbox rows are uniform
             ChatCards, so a single recycle pool keeps flings cheap without
             FlatList's windowing bookkeeping. */
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              tintColor={COLORS.text}
              onRefresh={() => {
                setRefreshing(true);
                void load();
              }}
            />
          }
          ListHeaderComponent={
            <View>
              {/* 1. HEADER (standalone only; embedded, the Whispers chrome heads the page) */}
              {!embedded ? (
              <View style={styles.header}>
                <View style={styles.headerIcon}>
                  <Ionicons name="chatbubble-outline" size={22} color={COLORS.violet} />
                </View>
                <View style={styles.headerText}>
                  <Text style={styles.title} numberOfLines={1}>
                    Chats
                  </Text>
                  <Text style={styles.subtitle} numberOfLines={1}>
                    Your anonymous conversations
                  </Text>
                </View>
                <NetworkChip />
              </View>
              ) : null}

              {archived.size||showArchived?<Pressable onPress={()=>setShowArchived(value=>!value)} accessibilityRole="button" style={{paddingHorizontal:22,paddingVertical:10}}><Text style={{color:COLORS.muted,fontWeight:"700"}}>{showArchived?"Back to chats":`Archived · ${archived.size}`}</Text></Pressable>:null}
              {/* 2. SEARCH BAR */}
              <TabSwipeYield>
              <View style={styles.search}>
                <PlainPanel variant="subtle" pointerEvents="none" style={StyleSheet.absoluteFill} />
                <Ionicons name="search-outline" size={20} color={COLORS.subtle} />
                <PopupTextInput
                  value={search}
                  onChangeText={setSearch}
                  placeholder="Search chats..."
                  placeholderTextColor={COLORS.placeholder}
                  style={styles.searchInput}
                  returnKeyType="search"
                  autoCorrect={false}
                  autoCapitalize="none"
                  selectionColor={UNREAD_BLUE}
                  keyboardAppearance={"dark"}
                  accessibilityLabel="Search chats"
                />
                {search ? (
                  <Pressable
                    onPress={() => setSearch("")}
                    hitSlop={10}
                    accessibilityRole="button"
                    accessibilityLabel="Clear search"
                  >
                    <Ionicons name="close-circle" size={18} color={COLORS.subtle} />
                  </Pressable>
                ) : null}
              </View>
              </TabSwipeYield>

              {/* 3. FRIENDS */}
              <FriendsStrip
                friends={stripFriends}
                onlineIds={onlineIds}
                verifiedIds={verifiedIds}
                busyId={openingId}
                onSelect={(id) => void openFriend(id)}
              />

              {/* 4. SECTION LABEL */}
              {!showEmpty ? <Text style={styles.sectionLabel}>RECENT</Text> : null}
            </View>
          }
          renderItem={renderRow}
          /* Older conversations page in near the end. Search and archived
             views pull their rows in by id instead, so paging there would
             only append rows the filter then hides. */
          onEndReached={() => { if (hasMore && !searchNeedle && !showArchived) void loadMore(); }}
          onEndReachedThreshold={0.5}
          ListFooterComponent={loadingMore ? (
            <View style={{ paddingVertical: 16, alignItems: "center" }}>
              <Text style={{ color: COLORS.muted, fontSize: 12 }}>Loading older chats…</Text>
            </View>
          ) : null}
          ListEmptyComponent={
            loading ? (
              <ChatListSkeleton />

            ) : localError ? (<View style={styles.emptyWrap}><EmptyState icon="cloud-offline-outline" title="Saved chats unavailable" body={localError} actionLabel="Retry" onAction={()=>localRefresh.current?.()}/></View>) : !online && visibleRows.length === 0 ? (
              <View style={styles.emptyWrap}>
                <EmptyState icon="cloud-offline-outline" title="You're offline" body="Connect to the internet to load this content." />
              </View>
            ) : (
              <View style={styles.emptyWrap}>
                <EmptyState
                  icon={deferredSearch.trim() ? "search-outline" : "chatbubbles-outline"}
                  title={localError?"Saved chats unavailable":deferredSearch.trim() ? "No matches" : "No conversations yet"}
                  body={
                    deferredSearch.trim()
                      ? `Nothing here matches “${deferredSearch.trim()}”.`
                      : "Anyone who whispers you shows up here. Find someone active in Friends and start the first one."
                  }
                  actionLabel={localError?"Retry":deferredSearch.trim() ? undefined : "Find people"}
                  onAction={localError?()=>localRefresh.current?.():deferredSearch.trim() ? undefined : () => router.push("/friends")}
                />
              </View>
            )
          }
        />
      </SafeAreaView>

      {/* Long-press actions stay a compact anchored overlay beside the row. */}
      <InboxChatMenuOverlay
        visible={menuOpen && menuConversation !== null}
        point={menuPoint}
        archived={menuConversation?archived.has(menuConversation.id):false}
        onToggleArchived={()=>{if(menuConversation)toggleArchived(menuConversation.id);closeMenu()}}
        pinned={menuConversation ? pinned.has(menuConversation.id) : false}
        unread={selectedIsUnread}
        blocked={selectedOtherId ? blockedIds.has(selectedOtherId) : false}
        onClose={closeMenu}
        onExited={clearMenuSelection}
        onTogglePinned={() => {
          if (!menuConversation) return;
          togglePinned(menuConversation.id);
          closeMenu();
          vibrate("success");
        }}
        onToggleUnread={() => {
          if (!menuConversation) return;
          if (selectedIsUnread) {
            clearUnread(menuConversation.id);
            setUnread((current) => ({ ...current, [menuConversation.id]: 0 }));
          } else {
            markUnread(menuConversation.id);
          }
          closeMenu();
          vibrate("select");
        }}
        onBlock={chooseBlockAction}
      />

      <ConfirmSheet
        visible={blockPrompt !== null}
        title={blockPrompt?.unblock ? `Unblock ${blockPrompt.name}?` : `Block ${blockPrompt?.name ?? "this account"}?`}
        message={
          blockPrompt?.unblock
            ? "Messages and calls open again, and a paused friendship comes straight back."
            : "They can't whisper or call you while blocked. Your friendship is paused, not deleted — unblocking brings it back."
        }
        confirmLabel={blockPrompt?.unblock ? "Unblock" : "Block"}
        destructive={!blockPrompt?.unblock}
        busy={blocking}
        onConfirm={() => void confirmBlockAction()}
        onCancel={() => (blocking ? undefined : setBlockPrompt(null))}
      />

    </View>
  );
}

/**
 * Match the web's InboxChatMenu: a solid 192pt, three-row menu by the finger,
 * with a dimmed dismiss surface, 16pt icons beside one-line labels, and a
 * separated destructive action. No blur is painted over its interactive rows.
 */
function InboxChatMenuOverlay({
  visible,
  point,
  pinned,
  archived,
  onToggleArchived,
  unread,
  blocked,
  onClose,
  onExited,
  onTogglePinned,
  onToggleUnread,
  onBlock,
}: {
  visible: boolean;
  point: MenuAnchor | null;
  pinned: boolean;
  archived:boolean;
  onToggleArchived:()=>void;
  unread: boolean;
  blocked: boolean;
  onClose: () => void;
  onExited: () => void;
  onTogglePinned: () => void;
  onToggleUnread: () => void;
  onBlock: () => void;
}) {
  const styles = useStyles(makeStyles);
  const { width, height } = useWindowDimensions();
  /* Compact web card: w-48, anchored beside the row the finger is on, and it
     flips above the row when there is not enough room below. An anchor that
     never arrived — or one that is not a finite pair — centres the card rather
     than placing it off screen. */
  const menuWidth = 192;
  const menuHeight = 204;
  const anchored = Boolean(point && Number.isFinite(point.x) && Number.isFinite(point.y));
  const flipUp = anchored && point!.y + (point!.height ?? 48) + menuHeight > height - 8;
  const left = anchored
    ? Math.max(8, Math.min(point!.x, Math.max(8, width - menuWidth - 8)))
    : Math.max(8, Math.round((width - menuWidth) / 2));
  const top = anchored && !flipUp
    ? Math.max(8, Math.min(point!.y, height - menuHeight - 8))
    : anchored
      ? undefined
      : Math.max(8, Math.round(height * 0.28));
  const bottom = anchored && flipUp ? Math.max(8, height - point!.y + 6) : undefined;
  const { mounted, backdropStyle, finishExit } = usePopupFade(visible, true);
  const wasShown = useRef(visible);
  useEffect(() => {
    if (wasShown.current && !visible && !mounted) onExited();
    wasShown.current = visible || mounted;
  }, [visible, mounted, onExited]);

  /* Mount in the same render that receives `visible`; waiting for the opening
     effect to set state left a blank native frame before every long-press menu. */
  const shouldMount = visible || mounted;
  if (!shouldMount) return <MotionPresence>{null}</MotionPresence>;

  return <MotionPresence>{(
    <Modal motion="none" transparent visible={shouldMount} animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <View style={borderlessPopupStyle(styles.menuRoot)}>
        <PopupBackdrop active={visible} />
        <Animated.View style={borderlessPopupStyle([StyleSheet.absoluteFill, backdropStyle])}>
          <View style={borderlessPopupStyle(StyleSheet.absoluteFill)} />
          <Pressable
            style={borderlessPopupStyle([StyleSheet.absoluteFill, styles.menuScrim])}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Dismiss chat actions"
          />
        </Animated.View>
        <MorphSheet visible={visible} radius={16} onExitComplete={finishExit}
          style={[styles.menuCard, { left, top, bottom, width: menuWidth }]}>
          <View accessibilityViewIsModal>
          {/* Shadow the opaque backing only, never the menu's labels or actions. */}
          <View pointerEvents="none" style={borderlessPopupStyle([styles.menuDepth, popupShadow()])} />
          <View style={borderlessPopupStyle(styles.menuSurface)}>
            <InboxMenuOption
              icon={pinned ? "pin" : "pin-outline"}
              label={pinned ? "Unpin chat" : "Pin chat"}
              onPress={onTogglePinned}
            />
            <InboxMenuOption icon="archive-outline" label={archived?"Unarchive chat":"Archive chat"} onPress={onToggleArchived}/>
            <InboxMenuOption
              icon={unread ? "mail-open-outline" : "mail-unread-outline"}
              label={unread ? "Mark as read" : "Mark as unread"}
              onPress={onToggleUnread}
            />
            <View style={borderlessPopupStyle(styles.menuDivider)} />
            <InboxMenuOption
              icon={blocked ? "shield-checkmark-outline" : "shield-outline"}
              label={blocked ? "Unblock" : "Block"}
              danger={!blocked}
              onPress={onBlock}
            />
          </View>
          </View>
        </MorphSheet>
      </View>
    </Modal>
  )}</MotionPresence>;
}

function InboxMenuOption({
  icon,
  label,
  danger = false,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  danger?: boolean;
  onPress: () => void;
}) {
  const styles = useStyles(makeStyles);
  return (
    /* Fixed icon column + explicit label space. Unlike a gap-only row, these
       dimensions cannot collapse and paint the icon over the label on Android.
       The web menu uses a 16px icon, 12px gap and a 44px minimum tap row. */
    <Pressable
      style={({ pressed }) => [styles.menuOption, pressed && styles.menuOptionPressed]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      android_ripple={{ color: GLASS.buttonSecondary.border }}
    >
      <View style={styles.menuIconSlot} pointerEvents="none">
        <Ionicons name={icon} size={16} color={danger ? COLORS.danger : COLORS.text} style={styles.menuIcon} />
      </View>
      <Text
        numberOfLines={1}
        ellipsizeMode="tail"
        style={[styles.menuOptionLabel, danger && styles.menuOptionLabelDanger]}
      >
        {label}
      </Text>
    </Pressable>
  );
}


/* ── 3. FRIENDS CONTAINER ─────────────────────────────────────────────────── */

function FriendsStrip({
  friends,
  onlineIds,
  verifiedIds,
  busyId,
  onSelect,
}: {
  friends: string[];
  onlineIds: Set<string>;
  verifiedIds: Set<string>;
  busyId: string | null;
  onSelect: (friendId: string) => void;
}) {
  const styles = useStyles(makeStyles);

  return (
    <View style={styles.strip}>
      <PlainPanel variant="regular" pointerEvents="none" style={StyleSheet.absoluteFill} />
      <LinearGradient
        pointerEvents="none"
        colors={STRIP_GRADIENT}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />

      <View style={styles.stripHead}>
        <Text style={styles.stripTitle}>Friends</Text>
        <Text style={styles.stripCount}>
          {friends.length} {friends.length === 1 ? "friend" : "friends"}
        </Text>
      </View>

      {friends.length === 0 ? (
        <View style={styles.stripEmpty}>
          <Text style={styles.stripEmptyText}>No friends yet</Text>
        </View>
      ) : (
        <TabSwipeYield>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.stripRail}>
          {friends.map((id) => (
            <FriendItem key={id} friendId={id} online={onlineIds.has(id)} verified={verifiedIds.has(id)} busy={busyId === id} onSelect={onSelect} />
          ))}
        </ScrollView>
        </TabSwipeYield>
      )}
    </View>
  );
}

function FriendItem({
  friendId,
  online,
  verified,
  busy,
  onSelect,
}: {
  friendId: string;
  online: boolean;
  verified: boolean;
  busy: boolean;
  onSelect: (friendId: string) => void;
}) {
  const styles = useStyles(makeStyles);
  const name = useAnonName(friendId);
  const [handle, tag] = splitHandle(name);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open chat with ${name}${verified ? ", verified" : ""}`}
      disabled={busy}
      onPress={() => onSelect(friendId)}
      style={({ pressed }) => [styles.friendItem, pressed && styles.pressedDim]}
    >
      <View style={styles.friendAvatarWrap}>
        <View style={styles.friendAvatar}>
          <Avatar timeline authorId={friendId} size={STRIP_AVATAR - 4} ring={false} />
        </View>
        <View style={[styles.friendDot, { backgroundColor: online ? ONLINE_DOT : OFFLINE_DOT }]} />
      </View>
      {/* The seal sits beside the name, the way it does beside every other
          name in the app — never pinned to the corner of the face, where it
          reads as part of the avatar instead of part of the identity. */}
      <View style={styles.friendNameBlock}>
        <View style={styles.friendNameRow}>
          <Text style={styles.friendName} numberOfLines={1}>
            {handle}
          </Text>
          {verified ? <VerifiedBadge size={12} userId={friendId} /> : null}
        </View>
        {tag ? (
          <Text style={styles.friendName} numberOfLines={1}>
            {tag}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

/* ── 5. CHAT CARD ─────────────────────────────────────────────────────────── */

function ChatCardBase({
  conversation,
  myId,
  preview,
  unreadCount,
  forcedUnread,
  locked,
  pinned,
  verified,
  online,
  held,
  onOpen,
  onLongPress,
}: RowProps) {
  const styles = useStyles(makeStyles);
  const rowRef = useRef<View>(null);
  const rowAnchorRef = useRef<MenuAnchor | null>(null);
  const anchorMeasureRequestRef = useRef(0);
  const anchorMeasureTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const warmedRef = useRef<{ id: string; at: number } | null>(null);
  const other = otherParticipant(conversation, myId) ?? "";

  const clearMenuAnchor = () => {
    anchorMeasureRequestRef.current += 1;
    if (anchorMeasureTimerRef.current) clearTimeout(anchorMeasureTimerRef.current);
    anchorMeasureTimerRef.current = null;
    rowAnchorRef.current = null;
  };

  const premeasureMenuAnchor = () => {
    clearMenuAnchor();
    const request = anchorMeasureRequestRef.current;
    /* Warm the thread the instant the finger lands: every millisecond of
       press-in is head start for the transcript snapshot to reach RAM
       before onPress navigates, and prewarm is a deduped read — a press
       that turns into a scroll costs one cached read, not a render.
       Deduped per row so repeat taps on a just-warmed chat don't queue
       redundant SQLite reads. Only the anchor measurement keeps its
       delay below (it is native work a scroll would waste). */
    const warmed = warmedRef.current;
    if (!warmed || warmed.id !== conversation.id || Date.now() - warmed.at > 5000) {
      warmedRef.current = { id: conversation.id, at: Date.now() };
      void prewarmConversation(myId, conversation.id);
      router.prefetch({ pathname: "/conversation", params: { conversationId: conversation.id } });
    }
    anchorMeasureTimerRef.current = setTimeout(() => {
      anchorMeasureTimerRef.current = null;
      if (request !== anchorMeasureRequestRef.current) return;
      const node = rowRef.current;
      if (!node) return;
      try {
        node.measureInWindow((x, y, rowWidth, rowHeight) => {
          if (request !== anchorMeasureRequestRef.current) return;
          const valid = [x, y, rowWidth, rowHeight].every(Number.isFinite) && rowWidth > 0 && rowHeight > 0;
          if (valid) rowAnchorRef.current = { x, y, height: rowHeight };
        });
      } catch {
        /* The long-press event has a finite-coordinate fallback below. */
      }
    }, MENU_ANCHOR_PREFETCH_MS);
  };

  useEffect(() => () => {
    anchorMeasureRequestRef.current += 1;
    if (anchorMeasureTimerRef.current) clearTimeout(anchorMeasureTimerRef.current);
  }, []);
  const anonymousName = useAnonName(other);
  const typing = useTypingState(conversation.id, myId);
  const typingNow = typing.typing || typing.recording;
  /* Chat anonymity is global: the row shows the anonymous handle only. A
     peer's real display name is never rendered in the inbox. */
  const name = anonymousName;
  const body = typingNow ? (typing.recording ? "recording voice message…" : "typing…") : inboxPreviewText(preview, myId, name);
  const reaction = latestInboxReaction(preview);
  const mine = !reaction && preview?.sender_id === myId;
  const when = inboxActivityAt(preview, conversation.latest_message_at ?? conversation.last_message_at ?? null);
  const unread = unreadCount > 0 || forcedUnread;

  return (
    /* `collapsable={false}` keeps the wrapper measurable. Its frame is
       prefetched while the user holds, with the press point as a safe fallback. */
    <View ref={rowRef} style={styles.cardSlot} collapsable={false}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name}${verified ? ", verified" : ""}${when ? `, ${chatListTime(when)}` : ""}${unread ? ", unread" : ""}`}
        accessibilityHint="Double tap to open. Long press for chat actions."
        recordOrigin
        onPressIn={premeasureMenuAnchor}
        onPress={() => onOpen(conversation)}
        onPressOut={clearMenuAnchor}
        onLongPress={(event: GestureResponderEvent) => {
          const measuredAnchor = rowAnchorRef.current;
          clearMenuAnchor();
          const { pageX, pageY } = event.nativeEvent;
          const touchAnchor = Number.isFinite(pageX) && Number.isFinite(pageY) ? { x: pageX, y: pageY } : null;
          onLongPress(conversation, measuredAnchor ?? touchAnchor);
        }}
        delayLongPress={CHAT_ACTION_LONG_PRESS_MS}
        style={({ pressed }) => [(pressed || held) && styles.pressedDim]}
      >
        <View style={styles.card}>
          <PlainPanel variant="subtle" pointerEvents="none" style={StyleSheet.absoluteFill} />
          <View style={styles.cardInner}>
            {/* LEFT: generated avatar + presence dot */}
            <View style={styles.rowAvatarWrap}>
              <View style={styles.rowAvatar}>
                <Avatar timeline authorId={other} size={ROW_AVATAR} ring={false} />
              </View>
              <View style={[styles.rowDot, { backgroundColor: online ? ONLINE_DOT : OFFLINE_DOT }]} />
            </View>

            {/* RIGHT */}
            <View style={styles.rowText}>
              <View style={styles.rowLine}>
                <View style={styles.rowNameWrap}>
                  <Text style={styles.rowName} numberOfLines={1}>
                    {name}
                  </Text>
                  {verified ? <VerifiedBadge size={16} userId={other} /> : null}
                  {pinned ? <Ionicons name="pin" size={12} color={COLORS.muted} /> : null}
                </View>
                {when ? <Text style={styles.rowWhen} numberOfLines={1}>{chatListTime(when)}</Text> : null}
              </View>

              <View style={styles.rowLine}>
                <View style={styles.rowPreviewWrap}>
                  {locked ? (
                    <Ionicons name="lock-closed-outline" size={15} color={LOCK_PURPLE} />
                  ) : mine && !typingNow ? (
                    <DeliveryTicks deliveredAt={preview?.delivered_at ?? null} readAt={preview?.read_at ?? null} />
                  ) : null}
                  {/* THE MESSAGE, ALWAYS.
                      This used to be `locked ? \`Unlock for 40 coins\` : body`,
                      which hid a preview the thread itself shows for free behind
                      a price that was usually not even owed — the free tier pays
                      for the first 100 messages, and reading was never gated at
                      all. Coins are marked by the glyph above and explained in
                      the chat's own banner; the list states no price it cannot
                      stand behind. */}
                  {/* A view-once latest message carries the same circled 1
                      here as it does in the thread — the list is where the
                      mode is first promised. */}
                  {!typingNow && !locked && !reaction && preview?.is_view_once && (preview.audio_path || preview.image_path || preview.audio_viewed_at || preview.image_viewed_at) ? (
                    <ViewOnceMark size={13} color={unread ? COLORS.text : COLORS.muted} />
                  ) : null}
                  <Text
                    style={[styles.rowPreview, unread && styles.rowPreviewUnread, typingNow && { color: ONLINE_DOT }]}
                    numberOfLines={1}
                    accessibilityLabel={undefined}
                  >
                    {body}
                  </Text>
                </View>
                {unread ? (
                  <View style={styles.unreadBadge}>
                    {unreadCount > 0 ? (
                      <Text style={styles.unreadText}>{unreadCount > 99 ? "99+" : unreadCount}</Text>
                    ) : (
                      <View accessibilityLabel="Unread" style={styles.unreadDot} />
                    )}
                  </View>
                ) : null}
              </View>
            </View>
          </View>
        </View>
      </Pressable>
    </View>
  );
}

/** One stroke while sent, double once delivered, blue once read — only on your own latest message. */
function DeliveryTicks({ deliveredAt, readAt }: { deliveredAt: string | null; readAt: string | null }) {
  if (readAt) return <Ionicons name="checkmark-done" size={16} color={UNREAD_BLUE} />;
  if (deliveredAt) return <Ionicons name="checkmark-done" size={16} color={COLORS.subtle} />;
  return <Ionicons name="checkmark" size={16} color={COLORS.subtle} />;
}

type RowProps = {
  conversation: ConversationRow;
  myId: string;
  preview?: DirectMessage;
  unreadCount: number;
  forcedUnread: boolean;
  locked: boolean;
  pinned: boolean;
  verified: boolean;
  online: boolean;
  held: boolean;
  /* The handlers are the screen's stable callbacks, not per-row closures: a new
     closure every render would defeat the memo below and re-render all twenty
     rows on every keystroke in the search field. */
  onOpen: (conversation: ConversationRow) => void;
  onLongPress: (conversation: ConversationRow, anchor: MenuAnchor | null) => void;
};

/**
 * One row, memoised.
 *
 * Every prop is a primitive or a stable callback, so a state change that does
 * not touch a row (the search field, a toast, the refresh spinner) re-renders
 * nothing. That is the difference between an inbox that answers a tap
 * immediately and one that drops frames first.
 */
const ChatCard = React.memo(ChatCardBase);

/* ── STYLES ───────────────────────────────────────────────────────────────── */

const makeStyles = () =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: COLORS.background },
    flex: { flex: 1 },
    list: { width: "100%" },
    pressedDim: { opacity: 0.8 },

    /* 1. header — padding 8 20 16, gap 14 */
    header: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      paddingTop: 8,
      paddingHorizontal: 20,
      paddingBottom: 16,
    },
    headerIcon: {
      width: 44,
      height: 44,
      borderRadius: 14,
      backgroundColor: COLORS.cyanSoft,
      borderWidth: 1,
      borderColor: GLASS.border,
      alignItems: "center",
      justifyContent: "center",
    },
    headerText: { flex: 1, gap: 2 },
    title: { color: COLORS.text, fontSize: 20, fontWeight: "700", letterSpacing: -0.3 },
    subtitle: { color: COLORS.muted, fontSize: 12 },

    /* 2. search */
    search: {
      marginHorizontal: PAGE_INSET,
      marginBottom: 14,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingVertical: 10,
      paddingHorizontal: 14,
      borderRadius: 12,
      overflow: "hidden",
      backgroundColor: GLASS.input.bg,
      borderWidth: 0.5,
      borderColor: GLASS.input.border,
    },
    searchInput: { flex: 1, color: COLORS.text, fontSize: 15, paddingVertical: 4, minHeight: 24 },

    /* 3. friends container */
    strip: {
      marginHorizontal: PAGE_INSET,
      marginBottom: 18,
      borderRadius: 20,
      overflow: "hidden",
      paddingTop: 16,
      paddingBottom: 18,
      backgroundColor: "transparent",
    },
    stripHead: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      marginBottom: 14,
    },
    stripTitle: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
    stripCount: { color: "rgba(255,255,255,0.7)", fontSize: 12 },
    stripRail: { flexDirection: "row", gap: 12, paddingHorizontal: 16 },
    stripEmpty: {
      marginHorizontal: 16,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.2)",
      backgroundColor: "rgba(255,255,255,0.1)",
      paddingVertical: 18,
      alignItems: "center",
    },
    stripEmptyText: { color: "rgba(255,255,255,0.8)", fontSize: 12, fontWeight: "600" },

    friendItem: { minWidth: 60, alignItems: "center", gap: 6 },
    friendAvatarWrap: { width: STRIP_AVATAR, height: STRIP_AVATAR },
    /* The name block is the badge's home now: a centred stack whose first row
       is the handle with the seal one gap beside it. Capped so a long handle
       truncates instead of stretching one chip out of the rail. */
    friendNameBlock: { alignItems: "center", gap: 1, maxWidth: 96 },
    friendNameRow: { flexDirection: "row", alignItems: "center", gap: 3, maxWidth: "100%" },
    friendAvatar: {
      width: STRIP_AVATAR,
      height: STRIP_AVATAR,
      borderRadius: STRIP_AVATAR / 2,
      backgroundColor: "rgba(255,255,255,0.15)",
      borderWidth: 2,
      borderColor: "rgba(255,255,255,0.3)",
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    friendDot: {
      position: "absolute",
      right: 0,
      bottom: 0,
      width: 10,
      height: 10,
      borderRadius: 5,
      borderWidth: 1.5,
      borderColor: STRIP_DOT_BORDER,
    },
    friendName: { color: "#FFFFFF", fontSize: 10, textAlign: "center", lineHeight: 13 },

    /* 4. section label — padding 0 20 10 */
    sectionLabel: {
      color: COLORS.subtle,
      fontSize: 12,
      fontWeight: "600",
      letterSpacing: 0.5,
      textTransform: "uppercase",
      paddingHorizontal: 20,
      paddingBottom: 10,
    },

    /* 5. chat cards — gap 10, padding 0 16 */
    cardSlot: { paddingHorizontal: PAGE_INSET, marginBottom: 10 },
    card: {
      borderRadius: 18,
      overflow: "hidden",
      borderWidth: 0.5,
      borderColor: GLASS.card.border,
    },
    cardInner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 13,
      paddingVertical: 14,
      paddingHorizontal: 16,
    },
    rowAvatarWrap: { width: ROW_AVATAR, height: ROW_AVATAR, flexShrink: 0 },
    /* The generated anonymous face on a soft plate, ringed like the reference disc. */
    rowAvatar: {
      width: ROW_AVATAR,
      height: ROW_AVATAR,
      borderRadius: ROW_AVATAR / 2,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: FILLS[1],
      borderWidth: 1,
      borderColor: GLASS.border,
      overflow: "hidden",
    },
    rowDot: {
      position: "absolute",
      right: -1,
      bottom: -1,
      width: 12,
      height: 12,
      borderRadius: 6,
      borderWidth: 2,
      borderColor: COLORS.background,
    },
    rowText: { flex: 1, minWidth: 0, gap: 5 },
    rowLine: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, minWidth: 0 },
    rowNameWrap: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6 },
    rowName: { color: COLORS.text, fontSize: 15, lineHeight: emojiSafeLineHeight(15), fontWeight: "600", flexShrink: 1 },
    rowWhen: { color: COLORS.subtle, fontSize: 12, lineHeight: emojiSafeLineHeight(12), flexShrink: 0 },
    rowPreviewWrap: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6 },
    rowPreview: { color: COLORS.muted, fontSize: 14, lineHeight: emojiSafeLineHeight(14), flexShrink: 1 },
    rowPreviewUnread: { color: COLORS.textSoft },
    unreadBadge: {
      minWidth: 24,
      minHeight: 24,
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 999,
      backgroundColor: COLORS.purple,
      alignItems: "center",
      justifyContent: "center",
    },
    unreadText: { color: COLORS.contrast, fontSize: 12, lineHeight: emojiSafeLineHeight(12), fontWeight: "600" },
    unreadDot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: "#FFFFFF" },

    /* loading / empty */
    skeletonWrap: { paddingHorizontal: PAGE_INSET, gap: 10 },
    skeletonCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 13,
      paddingVertical: 14,
      paddingHorizontal: 16,
      borderRadius: 18,
      borderWidth: 0.5,
      borderColor: GLASS.border,
      backgroundColor: FILLS[1],
    },
    skeletonText: { flex: 1, gap: 8 },
    emptyWrap: { paddingTop: 8, paddingHorizontal: PAGE_INSET },

    /* long-press menu — web InboxChatMenu card (w-48, p-1, min-h-44 rows) */
    menuRoot: { flex: 1 },
    menuScrim: { backgroundColor: "transparent" },
    menuCard: { position: "absolute", borderRadius: 16 },
    menuDepth: { ...StyleSheet.absoluteFill, borderRadius: 16, backgroundColor: COLORS.surfaceSolid },
    menuSurface: {
      width: "100%",
      borderRadius: 16,
      borderWidth: 1,
      borderColor: COLORS.borderStrong,
      padding: 4,
      overflow: "hidden",
      backgroundColor: COLORS.surfaceSolid,
    },
    /* Same row geometry as the web. The icon keeps its own 16pt column, and
       the text takes the remaining width instead of shrinking under it. */
    menuOption: {
      minHeight: 44,
      width: "100%",
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 12,
    },
    menuIconSlot: { width: 16, height: 16, flexShrink: 0, alignItems: "center", justifyContent: "center" },
    menuIcon: { opacity: 0.8 },
    menuDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: GLASS.border,
      marginVertical: 4,
      marginHorizontal: 0,
    },
    menuOptionPressed: { backgroundColor: GLASS.buttonSecondary.bg },
    menuOptionLabel: {
      flex: 1,
      minWidth: 0,
      marginLeft: 12,
      color: COLORS.text,
      fontSize: 13.5,
      fontWeight: "600",
      lineHeight: 18,
      includeFontPadding: false,
      textAlign: "left",
    },
    menuOptionLabelDanger: { color: COLORS.danger },
  });

