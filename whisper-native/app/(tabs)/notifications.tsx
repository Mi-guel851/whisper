import { LocalWhisperImage } from "@/components/LocalWhisperImage";
import { borderlessPopupStyle } from "@/lib/popupChrome";
import { MotionPresence } from "@/components/SpringModal";
import { emojiSafeLineHeight } from "@/lib/emojiFit";
import { DeviceEventEmitter } from "react-native";
import { readLatestWhispers, syncWhisperPage, archiveWhispers, readOlderWhispers, deleteArchivedWhispers } from "@/lib/privateSnapshotStore";
import { fetchOlderWhispers,fetchWhispers } from "@/lib/whispers";
import { scheduleUiWork } from "@/lib/uiWork";
import { useScreenActive } from "@/lib/useScreenActive";
import { ActivityPane } from "@/components/ActivityPane";
import { writeCacheDeferred } from "@/lib/offlineCache";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { LoadingImage } from "@/components/LoadingImage";
import * as FileSystem from "expo-file-system/legacy";
    /* `Asset.create` is the current expo-media-library API. The old
       `createAssetAsync` re-export at the package root is deprecated and throws
       in SDK 57, which is what the Save chip surfaced as a deprecation error. */
import { Asset, requestPermissionsAsync } from "expo-media-library";
import { router, useFocusEffect, useLocalSearchParams, usePathname } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, RefreshControl, StyleSheet, Text, View } from "react-native";
import { FlashList } from "@shopify/flash-list";
import { flattenSections, sectionRowType, type SectionRow } from "@/lib/sectionRows";
import { maxViewableIndex, shouldPrefetchNextPage } from "@/lib/paginationCore";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { IconButton } from "@/components/GradientButton";
import { BackButton } from "@/components/ui/BackButton";
import { NotificationGhost } from "@/components/NotificationGhost";
import ShareMessageCard from "@/components/ShareMessageCard";
import { ConfirmSheet, Sheet, SheetRow } from "@/components/Sheet";
import { EmptyState, ErrorState, Screen } from "@/components/Screen";
import { Shimmer } from "@/components/ui/Shimmer";
import { refreshBadges, useBadges } from "@/lib/badges";
import InboxScreen from "@/screens/InboxScreen";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { MOTION } from "@/lib/motion";
import { useReducedMotion } from "@/lib/reducedMotion";
import {
  WHISPERS_SEGMENT_STORAGE_KEY,
  parseWhispersSegment,
  smartDefaultSegment,
  type WhispersSegment,
} from "../../../shared/whispersSegments";
import { subscribePostgres } from "@/lib/realtimeDispatch";
import { createFocusGate } from "@/lib/focusGateCore";
import { cacheKey, peekCacheSync, useCacheHydrate, writeCache } from "@/lib/offlineCache";
import { isOnline, isTransportError, subscribeNetwork, useReconnect } from "@/lib/net";
import { NetworkChip } from "@/components/NetworkChip";
import {
  fetchNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  notificationTarget,
  notificationVisual,
  type NotificationTarget,
} from "@/lib/notifications";
import { HINT_UNLOCK_COST } from "@/lib/coins";
import { HintUnlockCeremony } from "@/components/hint/HintUnlockCeremony";
import { HintRevealRows } from "@/components/WhisperCard";
import { COLORS, FILLS, GLASS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, PALETTE_ID, RADIUS, TAB_BAR_SPACE, useStyles, withAlpha } from "@/lib/theme";
import { authRequest, supabase } from "@/lib/supabase";
import { useUserId } from "@/lib/session";
import { useToast } from "@/lib/toast";
import { vibrate } from "@/lib/haptics";
import { fetchHintAvailabilityDetailed, fetchHintUnlocks, fetchHints, markAllWhispersRead, unlockHint, deleteWhispers } from "@/lib/whispers";
import type { NotificationRow, Whisper, WhisperHint } from "@/lib/types";
import { openTab } from "@/lib/navigationActions";
import { safeErrorMessage } from "@/lib/errors";
import { NotificationsSkeleton } from "@/components/skeleton/presets";

/**
 * Activity — the two inboxes this account has, in one screen.
 *
 * THE SHAPE, AND WHY
 *
 * A segmented control splits the page in two, and each half answers a different
 * question:
 *
 *   WHISPERS   the anonymous messages people sent to your link. This is the
 *              inbox the product exists for, so it is the default segment and
 *              the one that carries the richer card: who it might be (Hint), and
 *              what you can do with it (Reply, Save, Delete).
 *   ALERTS     everything the server decided to tell you — a friend replied to
 *              your post, coins landed, a call went unanswered, a request was
 *              accepted. `public.notifications` is the durable record; the
 *              pushes are only its delivery, so nothing is lost by closing a
 *              banner. Clearing marks them read; the rows are server-written and
 *              cannot be forged or edited by a client.
 *
 * The alternative — the previous layout — stacked "Recent alerts" above the
 * whispers and made the alerts read as a preface to something else. They are not
 * a preface, they are a second inbox, and a reader arriving to find one of them
 * should not have to scroll past the other. Hence the tabs.
 *
 * ICONS, NOT EMOJI
 *
 * Every glyph here is a React Native icon or the app's own vector mark
 * (`NotificationGhost`), so they inherit the theme's colours and stay crisp at
 * any density. The reference mock's 👻 / 🔔 / 💡 were replaced one-for-one:
 * ghost mark, `notifications`, `bulb`.
 *
 * THE MARK HERE IS THE VECTOR SILHOUETTE, NOT THE BRAND BITMAP (2026-12-28).
 * Row glyphs are tinted by state — pink for a highlight, muted for read,
 * `contrast` for the selected segment — and a two-colour gradient cannot be
 * tinted. `assets/brand-mark.png` is used everywhere the mark stands as the
 * brand (auth, headers, loaders); here the ghost is a
 * *glyph*, so it is the same ghost drawn as geometry.
 */

/**
 * The same hold as the chat bubble menu and the inbox row (200 ms): one
 * press-and-hold vocabulary for the native app. Held to the transcript's
 * threshold rather than its own, so a longer press never means something
 * different in the list next door.
 */
const LONG_PRESS_MS = 200;
const RAIL_COLORS = ["#22D3EE", "#8B5CF6"] as const;
const NEW_BADGE_COLORS = ["#22D3EE", "#8B5CF6"] as const;
const AVATAR_COLORS = ["#EC4899", "#EF4444"] as const;
const REPLY_COLORS = ["#38BDF8", "#8B5CF6"] as const;

/** Everything one Activity refresh produces, cached as one bundle. */
type ActivityCache = {
  whispers: Whisper[];
  alerts: NotificationRow[];
  hintUnlocks: string[];
  hints: WhisperHint[];
};

type ActivityTab = WhispersSegment;
type WhisperFilter = "all" | "unread" | "today" | "week";
type Viewer = Whisper | null;

/** Web `app/notifications/page.tsx`: the heading's second line, word for word. */
const ACTIVITY_SELECT_HINT = "Press and hold a whisper to select several, then delete them together.";

/* Whispers | Inbox | Alerts — Inbox merged in from its old dock tab. */
const TABS: { key: ActivityTab; label: string; icon: "ghost" | "chat" | "bell" }[] = [
  { key: "whispers", label: "Whispers", icon: "ghost" },
  { key: "inbox", label: "Inbox", icon: "chat" },
  { key: "alerts", label: "Alerts", icon: "bell" },
];

const FILTERS: { key: WhisperFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "unread", label: "Unread" },
  { key: "today", label: "Today" },
  { key: "week", label: "This week" },
];

/* Hoisted: an inline keyExtractor is a new function identity on every
   render of a screen that re-renders on every realtime whisper. */
const rowKey = (item: { id: string }) => item.id;

export default function NotificationsAccountRoute() {
  const userId = useUserId();
  return <Notifications key={userId ?? "signed-out"} />;
}

function Notifications() {
  const styles = useStyles(makeStyles);
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const userId = useUserId();
  const isScreenActive = useScreenActive();
  const { showToast } = useToast();
  const activityKey = userId ? cacheKey("activity:trusted-hints:v2", userId) : null;
  const [online, setOnline] = useState(isOnline());
  useEffect(() => subscribeNetwork(() => setOnline(isOnline())), []);

  /* FRAME-ONE SEGMENTS: the whole activity bundle seeds from MMKV in the
     useState initializers, so switching Whispers/Alerts - even on the very
     first open - paints cached rows instantly instead of an empty list
     waiting on hydration; the async hydrate and refresh land on top. */
  /* Peek+parse ONCE, in the initializer: this line used to run in the render
     body, so every re-render (each realtime whisper, selection tap, filter
     change) re-read MMKV and re-parsed the whole activity bundle only to
     seed useState initializers that ignore it after mount. The route
     wrapper keys this component by userId, so one seed per account is exact. */
  const [seededActivity] = useState<ActivityCache | null>(() =>
    activityKey ? peekCacheSync<ActivityCache>(activityKey)?.data ?? null : null
  );
  const [whispers, setWhispers] = useState<Whisper[]>(seededActivity?.whispers ?? []);
  const [alerts, setAlerts] = useState<NotificationRow[]>(seededActivity?.alerts ?? []);
  const [hintUnlocks, setHintUnlocks] = useState<Set<string>>(() => new Set(seededActivity?.hintUnlocks ?? []));
  const [hints, setHints] = useState<WhisperHint[]>(seededActivity?.hints ?? []);
  const [hintAvailability, setHintAvailability] = useState<Record<string, boolean>>({});
  const [hintCosts, setHintCosts] = useState<Record<string, number>>({});
  /* Rows used to find their hint with a linear scan — O(rows x hints) on
     every render of the busiest list in the app. One Map, built once per
     hints change. */
  const hintByMessageId = useMemo(
    () => new Map(hints.map((hint) => [hint.message_id, hint])),
    [hints]
  );
  const [expandedHintId, setExpandedHintId] = useState<string | null>(null);
  const [unlockingHintId, setUnlockingHintId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [deleteTarget, setDeleteTarget] = useState<Whisper[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [viewer, setViewer] = useState<Viewer>(null);
  const [replyTo, setReplyTo] = useState<Viewer>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const params = useLocalSearchParams<{ tab?: string }>();
  const badges = useBadges();
  const reducedMotion = useReducedMotion();
  /* Smart default, decided once per mount: explicit ?tab= (deep link /
     legacy /inbox alias) wins; else the segment with the newest unread
     (seeded rows carry timestamps; inbox recency is unknown until it
     mounts, so it ranks by count only); else last-used; else Whispers. */
  const [tab, setTabState] = useState<ActivityTab>(() => {
    const explicit = parseWhispersSegment(params.tab);
    if (explicit) return explicit;
    const lastUsed = parseWhispersSegment(
      peekCacheSync<string>(WHISPERS_SEGMENT_STORAGE_KEY)?.data
    );
    const newest = (rows: { is_read: boolean; created_at: string }[]) => {
      const times = rows.filter((r) => !r.is_read).map((r) => Date.parse(r.created_at)).filter(Number.isFinite);
      return times.length ? Math.max(...times) : null;
    };
    return smartDefaultSegment({
      unread: {
        whispers: (seededActivity?.whispers ?? []).filter((r) => !r.is_read).length,
        inbox: 0,
        alerts: (seededActivity?.alerts ?? []).filter((r) => !r.is_read).length,
      },
      newestUnreadAt: {
        whispers: newest(seededActivity?.whispers ?? []),
        alerts: newest(seededActivity?.alerts ?? []),
      },
      lastUsed,
    });
  });
  const setTab = useCallback((next: ActivityTab) => {
    setTabState(next);
    writeCacheDeferred<string>(WHISPERS_SEGMENT_STORAGE_KEY, next);
  }, []);
  /* A deep link arriving while the tab is already mounted switches segment. */
  const paramTab = parseWhispersSegment(params.tab);
  const lastParamTab = useRef<string | undefined>(params.tab);
  useEffect(() => {
    if (params.tab !== lastParamTab.current) {
      lastParamTab.current = params.tab;
      if (paramTab) setTab(paramTab);
    }
  }, [params.tab, paramTab, setTab]);
  /* Inbox mounts lazily on first visit (its list/offline machinery is the
     heaviest here) and stays mounted after, like the other panes. */
  const [inboxMounted, setInboxMounted] = useState(tab === "inbox");
  useEffect(() => { if (tab === "inbox") setInboxMounted(true); }, [tab]);
  const [filter, setFilter] = useState<WhisperFilter>("all");
  const [menuOpen, setMenuOpen] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [clearingAlerts, setClearingAlerts] = useState(false);
  /* Read by `load` instead of the state arrays: depending on their *lengths*
     would rebuild the callback every time a whisper arrives and refetch on
     each one. */
  const hasRows = React.useRef(false);
  hasRows.current = whispers.length > 0 || alerts.length > 0;

  /* Each of the three secondary lists keeps a ref beside its state. A refresh
     that fails halfway — alerts down, whispers fine — must keep the rows it
     could not replace instead of blanking a tab, and the cache write must
     record the last known truth rather than an empty failure. */
  type HintRun = {
    runId: number; messageId: string; owner: string;
    backend: "preparing" | "pending" | "success" | "error";
    hint?: WhisperHint; balance?: number; error?: string; presented?: boolean;
  };
  const hintRun = useRef<HintRun | null>(null);
  const alertsRef = React.useRef<NotificationRow[]>([]);
  const unlocksRef = React.useRef<string[]>([]);
  const hintsRef = React.useRef<WhisperHint[]>([]);
  const activityCacheRef = React.useRef<ActivityCache>({ whispers: [], alerts: [], hintUnlocks: [], hints: [] });
  const loadedRef = React.useRef(false);
  const focusLoadedAt = React.useRef(0);
  /* Focus gate (phase 4): blurred events mark dirty instead of
     reconciling this keep-alive tab; focus loads exactly once. */
  const focusGateRef = useRef(createFocusGate());
  const activityOwner = useRef(userId); activityOwner.current = userId;
  const activityRequest = useRef(0);
  const removedWhisperIds = useRef(new Set<string>());
  const olderBusy = useRef(false);
  const olderEnd = useRef(false);
  const [olderLoading, setOlderLoading] = useState(false);
  useEffect(() => {
    activityOwner.current = userId;
    return () => { activityOwner.current = null; activityRequest.current += 1; };
  }, [userId]);
  useEffect(() => {
    if (!userId) return;
    let active = true;
    void readLatestWhispers(userId).then(rows => {
      if (!active || loadedRef.current || activityOwner.current !== userId || !rows.length) return;
      if (!activityCacheRef.current.whispers.length) {
        activityCacheRef.current = { ...activityCacheRef.current, whispers: rows };
        setWhispers(rows); setLoading(false);
      }
    }).catch(() => {});
    return () => { active = false; };
  }, [userId]);

  const setAlertsTracked = useCallback((rows: NotificationRow[]) => {
    alertsRef.current = rows;
    setAlerts(rows);
  }, []);
  const setUnlocksTracked = useCallback((incoming: string[]) => {
    const run = hintRun.current;
    const ids = incoming.filter(id => !run || run.presented || id !== run.messageId);
    unlocksRef.current = ids;
    setHintUnlocks(new Set(ids));
  }, []);
  const setHintsTracked = useCallback((incoming: WhisperHint[]) => {
    const run = hintRun.current;
    const rows = incoming.filter(row => !run || run.presented || row.message_id !== run.messageId);
    hintsRef.current = rows;
    setHints(rows);
  }, []);
  /** Read-state changes go through the ref too, so a later fallback write is not stale. */
  const setAlertsAndCache = useCallback((rows: NotificationRow[]) => {
    alertsRef.current = rows;
    setAlerts(rows);
    activityCacheRef.current = { ...activityCacheRef.current, alerts: rows };
    if (activityKey) writeCacheDeferred<ActivityCache>(activityKey, activityCacheRef.current);
  }, [activityKey]);

  /** Read-state changes and realtime rows share one ref/cache reconciliation path. */
  const patchAlerts = useCallback((patch: (row: NotificationRow) => NotificationRow) => {
    setAlertsAndCache(alertsRef.current.map(patch));
  }, [setAlertsAndCache]);

  /* OFFLINE-FIRST. Whispers, alerts and the hint-unlock set all hydrate from
     the last successful read, so the Activity page is readable with no signal;
     the refresh then updates it in place, and a transport failure leaves the
     cached rows alone instead of replacing them with an error card. */
  useCacheHydrate<ActivityCache>(activityKey, (saved) => {
    /* The read resolves asynchronously, so on a fast connection the network can
       land first — and the cache must never then overwrite it with older rows. */
    if (loadedRef.current) return;
    activityCacheRef.current = {
      whispers: saved.whispers ?? [],
      alerts: saved.alerts ?? [],
      hintUnlocks: saved.hintUnlocks ?? [],
      hints: saved.hints ?? [],
    };
    if (saved.whispers?.length) setWhispers(saved.whispers);
    if (saved.alerts?.length) setAlertsTracked(saved.alerts);
    if (saved.hintUnlocks?.length) setUnlocksTracked(saved.hintUnlocks);
    if (saved.hints?.length) setHintsTracked(saved.hints);
    setLoading(false);
  });

  const load = useCallback(async () => {
    if (!userId) {
      setLoading(false);
      return;
    }

    const request = ++activityRequest.current;
    const current = () => activityOwner.current === userId && activityRequest.current === request;
    setLoadError(null);
    if (!isOnline()) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    try {
      const [messagesResult, alertRows, unlockIds] = await Promise.all([
        fetchWhispers(userId).then(data=>({data,error:null})).catch(error=>({data:null,error})),

        /* Optional reads: a failure here leaves the tab as it was. */
        fetchNotifications(userId).catch(() => null),
        fetchHintUnlocks(userId).catch(() => null),
      ]);

      if (!current()) return;
      if (messagesResult.error) throw messagesResult.error;
      const nextWhispers = ((messagesResult.data as Whisper[] | null) ?? []).filter(row => !removedWhisperIds.current.has(row.id));
      olderEnd.current = false;
      void syncWhisperPage(userId, nextWhispers).catch(() => {});
      setWhispers(nextWhispers);
      // Fail closed on a lost status request; the purchase RPC also refuses
      // unavailable hints so no one can pay for only the already-visible time.
      setHintAvailability({});
      setHintCosts({});
      void fetchHintAvailabilityDetailed(nextWhispers.map((row) => row.id))
        .then(value => {
          if (!current()) return;
          setHintAvailability(Object.fromEntries(Object.entries(value).map(([id, v]) => [id, v.available])));
          setHintCosts(Object.fromEntries(Object.entries(value).map(([id, v]) => [id, v.cost])));
        }).catch(() => {});
      loadedRef.current = true;

      if (alertRows) setAlertsTracked(alertRows);

      if (unlockIds) setUnlocksTracked(unlockIds);
      const unlockList = unlocksRef.current;

      let hintRows = hintsRef.current;
      if (unlockList.length > 0) {
        hintRows = await fetchHints(unlockList).catch(() => hintsRef.current);
        if (!current()) return;
        setHintsTracked(hintRows);
      }

      activityCacheRef.current = {
        whispers: nextWhispers,
        alerts: alertRows ?? alertsRef.current,
        hintUnlocks: unlockList,
        hints: hintsRef.current,
      };
      if (activityKey) writeCacheDeferred<ActivityCache>(activityKey, activityCacheRef.current);
    } catch (cause) {
      /* With rows on screen, a dead radio is a chip in the header — not an
         error page over content the user can still read. */
      if (current() && !hasRows.current && !isTransportError(cause)) {
        setLoadError(safeErrorMessage(cause, "Couldn't load your whispers. Please try again."));
      }
    } finally {
      if (current()) { setLoading(false); setRefreshing(false); }
    }
  }, [activityKey, setAlertsTracked, setHintsTracked, setUnlocksTracked, userId]);

  useEffect(() => {
    const listener = DeviceEventEmitter.addListener("whisper:activity-cleared", (event) => {
      if (event.userId !== userId || !userId) return;
      const removed = new Set<string>(event.ids);
      setAlertsAndCache(alertsRef.current.filter(row => !removed.has(row.id)));
    });
    return () => listener.remove();
  }, [userId, setAlertsAndCache]);

  useReconnect(
    useCallback(() => {
      if (isScreenActive()) void load();
    }, [load, isScreenActive])
  );

  useEffect(() => {
    if (!userId) return;
    let active = true;
    async function checkNewHint(id: string) {
      for (const delay of [0, 300, 1200, 3500]) {
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
        if (!active) return;
        try {
          const status = await fetchHintAvailabilityDetailed([id]);
          if (!active) return;
          if (status[id]?.available) {
            setHintAvailability((prev) => ({ ...prev, [id]: true }));
            setHintCosts((prev) => ({ ...prev, [id]: status[id].cost }));
            return;
          }
        } catch { return; }
      }
      if (active) setHintAvailability((prev) => ({ ...prev, [id]: false }));
    }
    /* Shared per-table dispatch (phase 4): the messages/notifications
       bindings the sync engine and badge watcher already hold — one
       channel each, mount-scoped instead of torn down and rejoined on
       every tab focus. Blurred events only mark the focus gate dirty
       (archiving a whisper is persistence and stays); the focus effect
       below reconciles once, freshness window or not. */
    const stopWhispers = subscribePostgres(
      { table: "messages", filter: `recipient_id=eq.${userId}` },
      (payload) => {
        if (!active || payload.eventType !== "INSERT") return;
        const incoming = payload.new as unknown as Whisper;
        if (removedWhisperIds.current.has(incoming.id)) return;
        void archiveWhispers(userId, [incoming]).catch(() => {});
        if (!focusGateRef.current.noteEvent()) return;
        const current = activityCacheRef.current.whispers;
        const next = current.some((item) => item.id === incoming.id) ? current : [incoming, ...current];
        activityCacheRef.current = { ...activityCacheRef.current, whispers: next };
        setWhispers(next);
        void checkNewHint(incoming.id);
        if (activityKey) writeCacheDeferred<ActivityCache>(activityKey, activityCacheRef.current);
      }
    );
    const stopAlerts = subscribePostgres(
      { table: "notifications", filter: `user_id=eq.${userId}` },
      (payload) => {
        if (!active || payload.eventType === "DELETE") return;
        if (!focusGateRef.current.noteEvent()) return;
        const incoming = payload.new as unknown as NotificationRow;
        const current = alertsRef.current;
        const next = current.some((item) => item.id === incoming.id)
          ? current.map((item) => item.id === incoming.id ? incoming : item)
          : [incoming, ...current];
        next.sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at));
        setAlertsAndCache(next);
      }
    );

    return () => {
      active = false;
      stopWhispers();
      stopAlerts();
    };
  }, [activityKey, setAlertsAndCache, userId]);

  useFocusEffect(
    useCallback(() => {
      const wasDirty = focusGateRef.current.setFocused(true);
      const task = scheduleUiWork(() => {
        if (!isScreenActive()) return;
        if (userId) void refreshBadges(userId);
        if (wasDirty) {
          /* Events arrived while blurred and were not applied: reconcile
             once now, whatever the freshness window says. */
          focusLoadedAt.current = Date.now();
          void load();
          return;
        }
        /* Every tab return used to refetch 300 whispers + alerts + hints
           and re-render the whole screen, even seconds after the last
           load; the realtime channel already keeps it live meanwhile.
           Same freshness gate the sibling tabs use. */
        if (Date.now() - focusLoadedAt.current < 20_000) return;
        focusLoadedAt.current = Date.now();
        void load();
      });
      return () => { task.cancel(); focusGateRef.current.setFocused(false); };
    }, [userId, load, isScreenActive])
  );

  /* ------------------------------------------------------------------ */
  /* Counts, filtering and the two sections                              */
  /* ------------------------------------------------------------------ */

  const unreadWhispers = useMemo(() => whispers.filter((item) => !item.is_read).length, [whispers]);
  const unreadAlerts = useMemo(() => alerts.filter((item) => !item.is_read).length, [alerts]);

  const visibleWhispers = useMemo(() => {
    if (filter === "unread") return whispers.filter((item) => !item.is_read);
    if (filter === "today" || filter === "week") {
      const start = new Date();
      if (filter === "today") start.setHours(0, 0, 0, 0);
      else start.setDate(start.getDate() - 7);
      const cutoff = start.getTime();
      return whispers.filter((item) => {
        const at = Date.parse(item.created_at);
        return !Number.isNaN(at) && at >= cutoff;
      });
    }
    return whispers;
  }, [filter, whispers]);

  /**
   * NEW is what you have not read, EARLIER is what you have. That is the split
   * the reference draws, and it is the useful one: the top of the page is a
   * to-do list, the bottom is a history. The NEW heading carries its count only
   * when there is something to count.
   */
  const sections = useMemo(() => {
    const fresh = visibleWhispers.filter((item) => !item.is_read);
    const earlier = visibleWhispers.filter((item) => item.is_read);
    return [
      { key: "new" as const, title: "New", count: fresh.length, data: fresh },
      { key: "earlier" as const, title: "Earlier", count: 0, data: earlier },
    ].filter((section) => section.data.length > 0);
  }, [visibleWhispers]);

  /* FlashList has no `sections` prop, so the two headings become rows. The
     recycle pool then holds exactly one row shape per kind, which is what
     keeps a long activity history cheap to scroll. */
  const whisperRows = useMemo(
    () => flattenSections<Whisper, (typeof sections)[number]>(sections, (whisper) => whisper.id, (section) => `header:${section.key}`),
    [sections],
  );

  const filteredEmpty = !loading && whispers.length > 0 && visibleWhispers.length === 0;

  /* Selection follows what is on screen: with the Unread filter on, "Select all"
     means the unread rows the user is looking at, not rows hidden by the chip. */
  const allSelected = useMemo(() => selectionMode && visibleWhispers.length > 0 && visibleWhispers.every((item) => selectedIds.has(item.id)), [selectionMode, visibleWhispers, selectedIds]);

  const exitSelection = () => {
    setSelectionMode(false);
    setSelectedIds(new Set());
  };

  const toggleSelected = (id: string) => {
    vibrate("tap");
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  /* ------------------------------------------------------------------ */
  /* Whisper actions                                                     */
  /* ------------------------------------------------------------------ */

  const openWhisper = async (whisper: Whisper) => {
    if (selectionMode) {
      toggleSelected(whisper.id);
      return;
    }

    setViewer(whisper);
    if (whisper.is_read || !userId) return;

    setWhispers((current) => current.map((item) => (item.id === whisper.id ? { ...item, is_read: true } : item)));
    const { error } = await supabase
      .from("messages")
      .update({ is_read: true })
      .eq("id", whisper.id)
      .eq("recipient_id", userId);
    if (error) {
      setWhispers((current) => current.map((item) => (item.id === whisper.id ? { ...item, is_read: false } : item)));
      return;
    }
    void refreshBadges(userId, { force: true });
  };

  const markAllRead = useCallback(async () => {
    if (!userId || markingAll) return;
    const unread = whispers.filter((item) => !item.is_read);
    if (unread.length === 0) {
      showToast("Nothing left unread.", { variant: "subtle" });
      return;
    }

    setMarkingAll(true);
    const ids = new Set(unread.map((item) => item.id));
    /* Optimistic: the row's own read state is what the list renders, so the
       sections move the moment the tap lands, and roll back together if the
       write is refused. */
    setWhispers((current) => current.map((item) => (ids.has(item.id) ? { ...item, is_read: true } : item)));
    try {
      await markAllWhispersRead([...ids]);
      vibrate("success");
      showToast(`${ids.size} ${ids.size === 1 ? "whisper" : "whispers"} marked read.`, { variant: "subtle" });
      void refreshBadges(userId, { force: true });
    } catch (cause) {
      setWhispers((current) => current.map((item) => (ids.has(item.id) ? { ...item, is_read: false } : item)));
      showToast(safeErrorMessage(cause, "Couldn't mark those read."), { variant: "error" });
    } finally {
      setMarkingAll(false);
    }
  }, [markingAll, showToast, userId, whispers]);

  const clearAlerts = useCallback(async () => {
    if (!userId || clearingAlerts) return;
    if (unreadAlerts === 0) {
      showToast("No unread alerts.", { variant: "subtle" });
      return;
    }

    setClearingAlerts(true);
    patchAlerts((item) => ({ ...item, is_read: true }));
    try {
      await markAllNotificationsRead(userId);
      vibrate("success");
      void refreshBadges(userId, { force: true });
    } catch (cause) {
      /* Re-read rather than un-reading in place: the server is the truth about
         which rows were already read and which this call failed to reach. */
      void load();
      showToast(safeErrorMessage(cause, "Couldn't clear those alerts."), { variant: "error" });
    } finally {
      setClearingAlerts(false);
    }
  }, [clearingAlerts, load, patchAlerts, showToast, unreadAlerts, userId]);

  const navigateNotificationTarget = (target: NotificationTarget) => {
    switch (target.kind) {
      case "chat":
        router.push({ pathname: "/conversation", params: { conversationId: target.conversationId } });
        break;
      case "feed":
        if (target.postId) router.push({ pathname: "/whisper-detail", params: { postId: target.postId } });
        else openTab("feed", { pathname });
        break;
      case "friends":
        router.push({ pathname: "/friends", params: { tab: "friends" } });
        break;
      case "verification":
        router.push("/verification");
        break;
      case "coins":
        router.push("/coins");
        break;
      case "whispers":
        setTab("whispers");
        break;
      case "none":
        break;
    }
  };

  const openAlert = async (row: NotificationRow) => {
    if (!row.is_read) {
      /* Optimistic, like the web list: the dot clears on the tap and the write
         follows. A failure is not worth an error toast — the row is already
         readable, and the next load tells the truth. */
      patchAlerts((item) => (item.id === row.id ? { ...item, is_read: true } : item));
      void markNotificationRead(row.id).catch(() => {});
      if (userId) void refreshBadges(userId, { force: true });
    }

    const target = notificationTarget(row);
    navigateNotificationTarget(target);
  };

  /**
   * THE PAID REVEAL — and the bug that used to be here.
   *
   * `unlockHint` was calling the RPC with the wrong argument name, so every tap
   * failed with "could not find the function … in the schema cache": no coins
   * spent, no reveal written, and the panel simply stayed on Unlock — which
   * reads as "nothing happened". The call is fixed in `lib/whispers.ts`, and the
   * contract is now asserted by `tests/native-rpc-contract.test.mjs`.
   *
   * Two things are also handled properly here: the balance the RPC returns is
   * announced (this spends coins, so the user should see the new number), and a
   * successful unlock whose hint rows fail to arrive says so instead of silently
   * looking locked again.
   */
  const [ceremony, setCeremony] = useState<HintRun | null>(null);
  const hintSequence = useRef(0);
  const hintOwner = useRef(userId); hintOwner.current = userId;
  const updateCeremony = (next: HintRun | null) => { hintRun.current = next; setCeremony(next); };
  useEffect(() => () => { hintRun.current = null; }, []);
  useEffect(() => { hintRun.current = null; setCeremony(null); setUnlockingHintId(null); }, [userId]);
  const closeCeremony = () => {
    const run = hintRun.current;
    if (run && (run.backend === "pending" || (run.backend === "success" && !run.presented))) return;
    updateCeremony(null); setUnlockingHintId(null);
  };
  const runUnlockRpc = async (run: HintRun) => {
    const current = () => hintRun.current?.runId === run.runId && hintOwner.current === run.owner;
    try {
      const { balance } = await unlockHint(run.messageId);
      if (!current()) return;
      if (userId) void refreshBadges(userId, { force: true });
      const rows = await fetchHints([run.messageId]);
      if (!current()) return;
      const hint = rows.find(row => row.message_id === run.messageId);
      if (!hint) throw new Error("Your hint is unlocked, but it couldn't load. Retry loads it without a second charge.");
      // Keep the receipt private until the final opening animation completes.
      updateCeremony({ ...run, backend: "success", balance, hint });
    } catch (cause) {
      if (current()) updateCeremony({ ...run, backend: "error", error: safeErrorMessage(cause, "Couldn't unlock the hint.") });
    }
  };
  const prepareUnlock = () => {
    const run = hintRun.current;
    if (!run || run.backend !== "preparing" || hintOwner.current !== run.owner) return;
    const pending: HintRun = { ...run, backend: "pending" };
    updateCeremony(pending);
    // Payment cannot start until Reanimated confirms preparation completed.
    void runUnlockRpc(pending);
  };
  const revealUnlock = () => {
    const run = hintRun.current;
    if (!run || run.backend !== "success" || run.presented || !run.hint || hintOwner.current !== run.owner) return;
    updateCeremony({ ...run, presented: true });
    setUnlocksTracked([...new Set([...unlocksRef.current, run.messageId])]);
    setHintsTracked([...hintsRef.current.filter(hint => hint.message_id !== run.messageId), run.hint]);
    showToast(`Hint ready · ${run.balance ?? 0} coins remaining`, { variant: "success" });
  };
  const retryCeremony = () => {
    const previous = hintRun.current;
    if (!previous || previous.backend !== "error") return;
    // Preparation already completed before the first request. The RPC is
    // idempotent for an existing unlock, including a failed hint-row read.
    const run: HintRun = { ...previous, runId: ++hintSequence.current, backend: "pending", error: undefined };
    updateCeremony(run); void runUnlockRpc(run);
  };
  const unlockHintFor = async (messageId: string) => {
    if (!userId || hintRun.current || unlockingHintId) return;
    if (!hintUnlocks.has(messageId) && hintAvailability[messageId] !== true) {
      showToast("No reliable sender hint is available for this whisper.", { variant: "subtle" }); return;
    }
    if (hintUnlocks.has(messageId)) {
      setUnlockingHintId(messageId);
      try {
        const rows = await fetchHints([messageId]);
        if (hintOwner.current === userId) setHintsTracked([...hintsRef.current.filter(hint => hint.message_id !== messageId), ...rows]);
      } catch { showToast("Couldn't load this hint. Try again when connected.", { variant: "error" }); }
      finally { setUnlockingHintId(null); }
      return;
    }
    if (!isOnline()) { showToast("Connect to unlock this hint.", { variant: "subtle" }); return; }
    setUnlockingHintId(messageId);
    updateCeremony({ runId: ++hintSequence.current, owner: userId, messageId, backend: "preparing" });
  };

  /**
   * The web row's Save chip (downloadImage): pull the attachment down, then
   * put it in the photo library — the same two steps ShareMessageCard uses.
   */
  const saveImage = async (url: string, id: string) => {
    if (savingId) return;
    setSavingId(id);
    try {
      if (!FileSystem.cacheDirectory) throw new Error("Local photo storage is unavailable.");
      const target = `${FileSystem.cacheDirectory}whisper-image-${id}.jpg`;
      const result = await FileSystem.downloadAsync(url, target);
      const permission = await requestPermissionsAsync(true);
      if (!permission.granted) {
        throw new Error("Photo access is off. Turn it on in your settings to save this image.");
      }
      await Asset.create(result.uri);
      showToast("Saved to your photos.", { variant: "subtle" });
    } catch (cause) {
      showToast(safeErrorMessage(cause, "Couldn't save that image."), { variant: "error" });
    } finally {
      setSavingId(null);
    }
  };


  /* ROW ACTIONS — one stable object for every whisper row, dispatching
     through a ref refreshed each render (the FeedRow pattern). The list
     used to mint ~9 closures per row inside renderItem, so no row could
     ever skip a render: any state tick repainted every visible card. */
  const rowLatest = useRef({ openWhisper, unlockHintFor, saveImage, openAlert, setExpandedHintId, setSelectionMode, setSelectedIds, setReplyTo, setDeleteTarget });
  rowLatest.current = { openWhisper, unlockHintFor, saveImage, openAlert, setExpandedHintId, setSelectionMode, setSelectedIds, setReplyTo, setDeleteTarget };
  const rowActions = useMemo<NotificationRowActions>(() => ({
    toggleHint: (whisper) => rowLatest.current.setExpandedHintId((current: string | null) => (current === whisper.id ? null : whisper.id)),
    unlockHint: (whisper) => { void rowLatest.current.unlockHintFor(whisper.id); },
    save: (whisper) => { if (whisper.image_url) void rowLatest.current.saveImage(whisper.image_url, whisper.id); },
    open: (whisper) => { void rowLatest.current.openWhisper(whisper); },
    reply: (whisper) => rowLatest.current.setReplyTo(whisper),
    longPress: (whisper, selectionMode) => {
      if (selectionMode) return;
      vibrate("select");
      rowLatest.current.setSelectionMode(true);
      rowLatest.current.setSelectedIds(new Set([whisper.id]));
    },
    remove: (whisper) => rowLatest.current.setDeleteTarget([whisper]),
    openAlert: (row) => { void rowLatest.current.openAlert(row); },
  }), []);

  const confirmDelete = async () => {
    if (!deleteTarget || !userId) return;
    setDeleting(true);
    try {
      const { data } = await authRequest("getSession", () => supabase.auth.getSession());
      const token = data.session?.access_token;
      if (!token) throw new Error("Not signed in.");
      const result = await deleteWhispers(deleteTarget.map((item) => item.id), token);
      if (!result.ok) throw new Error(result.error ?? "Couldn't delete those whispers.");
      const ids = new Set(deleteTarget.map((item) => item.id));
      for (const id of ids) removedWhisperIds.current.add(id);
      if (userId) void deleteArchivedWhispers(userId, [...ids]).catch(() => {});
      activityCacheRef.current = { ...activityCacheRef.current, whispers: activityCacheRef.current.whispers.filter(row => !ids.has(row.id)) };
      if (activityKey) writeCacheDeferred<ActivityCache>(activityKey, activityCacheRef.current);
      setWhispers((current) => current.filter((item) => !ids.has(item.id)));
      setDeleteTarget(null);
      exitSelection();
      void refreshBadges(userId, { force: true });
      showToast(deleteTarget.length > 1 ? `${deleteTarget.length} whispers deleted.` : "Whisper deleted.", { variant: "subtle" });
    } catch (cause) {
      showToast(safeErrorMessage(cause, "Couldn't delete those whispers."), { variant: "error" });
    } finally {
      setDeleting(false);
    }
  };

  /* ------------------------------------------------------------------ */
  /* Chrome                                                              */
  /* ------------------------------------------------------------------ */

  const selectionToolbar = selectionMode ? (
    <View style={[styles.selectionToolbar, { paddingTop: insets.top + 12 }]}>
      <IconButton icon="close" size={40} onPress={exitSelection} accessibilityLabel="Cancel selection" />
      <Text style={styles.selectionTitle}>{selectedIds.size} selected</Text>
      <Pressable
        onPress={() => setSelectedIds(allSelected ? new Set() : new Set(visibleWhispers.map((item) => item.id)))}
        style={styles.selectAllButton}
        accessibilityRole="button"
      >
        <Text style={styles.selectAllText}>{allSelected ? "Clear all" : "Select all"}</Text>
      </Pressable>
      <Pressable
        onPress={() => setDeleteTarget(whispers.filter((item) => selectedIds.has(item.id)))}
        disabled={selectedIds.size === 0 || deleting}
        style={[styles.selectionDelete, selectedIds.size === 0 && styles.disabled]}
        accessibilityRole="button"
        accessibilityLabel="Delete selected whispers"
      >
        <Ionicons name="trash-outline" size={18} color={COLORS.danger} />
      </Pressable>
    </View>
  ) : (
    /* THE WEB'S ACTIVITY HEADER, ON A PHONE (2026-11-18).
       `app/notifications/page.tsx` puts the back chip on its own line and then a
       heading row that is a pink ghost medallion beside a LEFT-aligned
       title/subtitle block. Native had the title floating in the middle of the
       row — centred above the tabs, with a subtitle that never changed and said
       something the web page does not say. Same parts, same order, same left
       edge as the segmented control underneath it:
         row 1: back · (network, overflow)
         row 2: medallion · Activity / the selection hint */
    <View style={[styles.heading, { paddingTop: insets.top + 10 }]}>
      <View style={styles.headingBar}>
        {/* Minimal back arrow — no card, blends on all themes */}
        <BackButton
          onPress={() => {
            if (router.canGoBack && router.canGoBack()) router.back();
            else router.replace("/(tabs)/feed");
          }}
        />
        <View style={styles.headingControls}>
          <NetworkChip />
          <Pressable
            onPress={() => {
              vibrate("tap");
              setMenuOpen(true);
            }}
            style={styles.overflowButton}
            accessibilityRole="button"
            accessibilityLabel="More options"
          >
            <Ionicons name="ellipsis-horizontal" size={18} color={COLORS.text} />
          </Pressable>
        </View>
      </View>

      <View style={styles.headingLead}>
        <View
          style={[
            styles.headingMedallion,
            { backgroundColor: withAlpha(COLORS.pink, 0.13), borderColor: withAlpha(COLORS.pink, 0.24) },
          ]}
        >
          <NotificationGhost size={20} color={COLORS.pink} />
        </View>
        <View style={styles.headingText}>
          <Text style={styles.title}>Activity</Text>
          {/* The hint belongs to the half it describes, and to a half that has
              something in it — the same condition, and the same sentence, the
              web page uses. */}
          {tab === "whispers" && whispers.length > 0 ? (
            <Text style={styles.subtitle}>{ACTIVITY_SELECT_HINT}</Text>
          ) : null}
        </View>
      </View>
    </View>
  );

  /** The segmented slider: three segments, each with its own unread, the
      active one carrying a sliding ramp indicator (motion scheme spring;
      reduced motion snaps). */
  const segmentIndex = TABS.findIndex((entry) => entry.key === tab);
  const [segmentedWidth, setSegmentedWidth] = useState(0);
  const indicatorX = useSharedValue(0);
  useEffect(() => {
    const target = segmentedWidth > 0 ? (segmentedWidth / TABS.length) * segmentIndex : 0;
    indicatorX.value = reducedMotion ? target : withSpring(target, MOTION.spatial.fast);
  }, [segmentIndex, segmentedWidth, reducedMotion, indicatorX]);
  const indicatorStyle = useAnimatedStyle(() => ({ transform: [{ translateX: indicatorX.value }] }));
  const segmented = (
    <View
      style={styles.segmented}
      accessibilityRole="tablist"
      onLayout={(event) => setSegmentedWidth(event.nativeEvent.layout.width - 8)}
    >
      {segmentedWidth > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.segmentIndicator, { width: segmentedWidth / TABS.length }, indicatorStyle]}
        >
          <LinearGradient colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={StyleSheet.absoluteFill} />
        </Animated.View>
      ) : null}
      {TABS.map((entry) => {
        const active = tab === entry.key;
        const count = entry.key === "whispers" ? unreadWhispers : entry.key === "inbox" ? badges.unreadMessages : unreadAlerts;
        return (
          <Pressable
            key={entry.key}
            onPress={() => {
              if (active) return;
              vibrate("tap");
              setTab(entry.key);
            }}
            style={[styles.segment, active && styles.segmentActive]}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={`${entry.label}${count > 0 ? `, ${count} unread` : ""}`}
          >
            <View style={styles.segmentContent}>
              {entry.icon === "ghost" ? (
                <NotificationGhost size={19} color={active ? COLORS.contrast : COLORS.muted} />
              ) : entry.icon === "chat" ? (
                <Ionicons
                  name={active ? "chatbubble" : "chatbubble-outline"}
                  size={18}
                  color={active ? COLORS.contrast : COLORS.muted}
                />
              ) : (
                <Ionicons
                  name={active ? "notifications" : "notifications-outline"}
                  size={18}
                  color={active ? COLORS.contrast : COLORS.muted}
                />
              )}
              <Text style={[styles.segmentLabel, active && styles.segmentLabelActive]}>{entry.label}</Text>
              {count > 0 ? (
                <View style={styles.segmentBadge}>
                  <Text style={styles.segmentBadgeText}>{count > 99 ? "99+" : count}</Text>
                </View>
              ) : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );

  const filters = useMemo(() => (
    <View style={styles.filters} accessibilityRole="tablist">
      {FILTERS.map((entry) => {
        const active = filter === entry.key;
        return (
          <Pressable
            key={entry.key}
            onPress={() => {
              if (active) return;
              vibrate("tap");
              setFilter(entry.key);
            }}
            style={[styles.filterChip, active && styles.filterChipActive]}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
          >
            <Text style={[styles.filterLabel, active && styles.filterLabelActive]}>{entry.label}</Text>
          </Pressable>
        );
      })}
    </View>
  ), [filter, styles]);

  /**
   * The scrolling part of the header: the filter chips, or — on the Alerts tab —
   * the section's own label with Clear all. The heading and the segment switch
   * stay outside the list, so switching inboxes never depends on where the user
   * has scrolled to.
   */
  const alertsHeader = useMemo(() => (
    <View style={styles.sectionHeader}>
      <View style={styles.sectionLabelRow}><View style={styles.sectionDot} /><Text style={styles.sectionLabel}>In app notifications</Text></View>
      {unreadAlerts > 0 ? <Pressable onPress={() => void clearAlerts()} disabled={clearingAlerts} accessibilityRole="button">
        <Text style={styles.sectionAction}>{clearingAlerts ? "Clearing…" : "Clear all"}</Text>
      </Pressable> : null}
    </View>
  ), [styles, unreadAlerts, clearAlerts, clearingAlerts]);

  const sectionHeader = useCallback((section: { key: "new" | "earlier"; title: string; count: number }) => (
    <View style={styles.sectionHeader}>
      <View style={styles.sectionLabelRow}>
        {section.key === "new" ? <View style={styles.sectionDot} /> : null}
        <Text style={styles.sectionLabel}>
          {section.title}
          {section.count > 0 ? ` · ${section.count}` : ""}
        </Text>
      </View>
      {section.key === "new" ? (
        <Pressable onPress={() => void markAllRead()} disabled={markingAll} accessibilityRole="button">
          <Text style={styles.sectionAction}>{markingAll ? "Marking…" : "Mark all read"}</Text>
        </Pressable>
      ) : null}
    </View>
  ), [styles, markAllRead, markingAll]);

  const refreshActivity = useCallback(() => { setRefreshing(true); void load(); }, [load]);
  const renderWhisperItem = useCallback(({ item }: { item: Whisper }) => (
    <WhisperRow whisper={item} hint={hintByMessageId.get(item.id)} unlocked={hintUnlocks.has(item.id)}
      available={hintAvailability[item.id] === true} cost={hintCosts[item.id] ?? HINT_UNLOCK_COST} expanded={expandedHintId === item.id}
      unlocking={unlockingHintId === item.id} selectionMode={selectionMode} selected={selectedIds.has(item.id)}
      saving={savingId === item.id} actions={rowActions} />
  ), [hintByMessageId, hintUnlocks, hintAvailability, hintCosts, expandedHintId, unlockingHintId, selectionMode, selectedIds, savingId, rowActions]);

  // Separate persistent list instances retain measurement and scroll state.
  // Changing only the segment reuses these exact React elements and row props.
  const loadOlderWhispers = useCallback(async () => {
    if (!userId || olderBusy.current || olderEnd.current) return;
    const cursor = activityCacheRef.current.whispers.at(-1);
    if (!cursor) return;
    olderBusy.current = true; setOlderLoading(true);
    try {
      let rows: Whisper[];
      if (isOnline()) {
        try { rows = await fetchOlderWhispers(userId, cursor); await syncWhisperPage(userId, rows, cursor).catch(() => {}); }
        catch { rows = await readOlderWhispers(userId, cursor); }
      } else rows = await readOlderWhispers(userId, cursor);
      if (activityOwner.current !== userId) return;
      if (!rows.length) { olderEnd.current = true; return; }
      const merged = [...new Map([...activityCacheRef.current.whispers, ...rows].map(row => [row.id, row])).values()]
        .filter(row => !removedWhisperIds.current.has(row.id)).sort((a,b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
      activityCacheRef.current = { ...activityCacheRef.current, whispers: merged };
      setWhispers(merged);
      if (activityKey) writeCacheDeferred<ActivityCache>(activityKey, activityCacheRef.current);
    } catch {} finally { olderBusy.current = false; if (activityOwner.current === userId) setOlderLoading(false); }
  }, [userId, activityKey]);

  /* PREFETCH AT ~70% VIEWED, same rule as the feed: the next older page
     should be in flight before the reader reaches the footer.
     loadOlderWhispers already single-flights (olderBusy) and stops at the
     end (olderEnd), so asking early is free. Refs keep the handler stable
     so the memoized pane element does not churn. */
  const whisperRowCountRef = useRef(0);
  whisperRowCountRef.current = whisperRows.length;
  const loadOlderRef = useRef(loadOlderWhispers);
  loadOlderRef.current = loadOlderWhispers;
  const whisperViewability = useRef({ viewAreaCoveragePercentThreshold: 30, minimumViewTime: 0 }).current;
  const onWhispersViewable = useCallback((event: { viewableItems: readonly { index?: number | null; isViewable?: boolean }[] }) => {
    if (shouldPrefetchNextPage(maxViewableIndex(event.viewableItems), whisperRowCountRef.current)) {
      void loadOlderRef.current();
    }
  }, []);

  const whispersPane = useMemo(() => (
        <FlashList
          data={whisperRows}
          drawDistance={600}
          keyExtractor={(row) => row.key}
          getItemType={sectionRowType}
          onEndReached={() => void loadOlderWhispers()}
          onEndReachedThreshold={1.5}
          viewabilityConfig={whisperViewability}
          onViewableItemsChanged={onWhispersViewable}
          /* The next page shimmers as one more real row in its settled slot
             at the foot of the list, instead of a lone spinner. */
          ListFooterComponent={olderLoading ? <NotificationsSkeleton count={1} /> : null}
          style={styles.flex}
          contentContainerStyle={[styles.list, { paddingBottom: TAB_BAR_SPACE + 54 }]}
          ListHeaderComponent={selectionMode ? null : filters}
          /* FlashList recycles rows, so a heading is drawn by the renderer that
             owns the row kind rather than by `renderSectionHeader`. */
          renderItem={({ item: row }: { item: SectionRow<Whisper, (typeof sections)[number]> }) =>
            row.kind === "header" ? sectionHeader(row.section) : renderWhisperItem({ item: row.item })}
          refreshControl={<RefreshControl refreshing={refreshing} tintColor={COLORS.purple} onRefresh={refreshActivity} />}
          ListEmptyComponent={
            loading ? (
              /* Skeleton rows in the shape of the real list — web: three
                 h-[84px] rounded-2xl rows. */
              <NotificationsSkeleton count={3} />
            ) : !online && whispers.length === 0 ? (
              <EmptyState icon="cloud-offline-outline" title="You're offline" body="Connect to the internet to load this content." />
            ) : loadError ? (
              <ErrorState title="Couldn't load your whispers" body={loadError} onRetry={() => void load()} />
            ) : filteredEmpty ? (
              <View style={styles.emptyCard}>
                <View style={styles.emptyMedallion}>
                  <NotificationGhost size={26} color={emptyAccent()} />
                </View>
                <Text style={styles.emptyTitle}>Nothing in this filter</Text>
                <Text style={styles.emptyBody}>
                  {filter === "unread" ? "Every whisper here has been read." : "No whispers in that window yet."}
                </Text>
                <Pressable onPress={() => setFilter("all")} style={styles.emptyAction} accessibilityRole="button">
                  <Text style={styles.emptyActionText}>Show all whispers</Text>
                </Pressable>
              </View>
            ) : (
              /* Web empty state: a glass panel, the Ghost medallion, then the
                 title/body — not an icon in a frame. */
              <View style={styles.emptyCard}>
                <View style={styles.emptyMedallion}>
                  <NotificationGhost size={26} color={emptyAccent()} />
                </View>
                <Text style={styles.emptyTitle}>No whispers yet</Text>
                <Text style={styles.emptyBody}>You&apos;ll see new anonymous messages here.</Text>
              </View>
            )
          }
        />
  ), [whisperRows, sections, styles, refreshing, refreshActivity, selectionMode, filters, sectionHeader, renderWhisperItem, loading, loadError, filteredEmpty, filter, load, loadOlderWhispers, olderLoading, whisperViewability, onWhispersViewable]);
  const alertsPane = useMemo(() => (
        <FlashList
          data={alerts}
          drawDistance={600}
          keyExtractor={rowKey}
          style={styles.flex}
          contentContainerStyle={[styles.alertList, { paddingBottom: TAB_BAR_SPACE + 54 }]}
          ListHeaderComponent={selectionMode ? null : <View style={{ paddingHorizontal: 18 }}>{alertsHeader}</View>}
          refreshControl={<RefreshControl refreshing={refreshing} tintColor={COLORS.purple} onRefresh={refreshActivity} />}
          renderItem={({ item }) => <AlertRow row={item} actions={rowActions} />}
          ListEmptyComponent={
            loading ? (
              <NotificationsSkeleton count={3} />
            ) : !online && alerts.length === 0 ? (
              <EmptyState icon="cloud-offline-outline" title="You're offline" body="Connect to the internet to load this content." />
            ) : (
              <View style={styles.emptyCard}>
                <View style={styles.emptyMedallion}>
                  <Ionicons name="notifications-off-outline" size={26} color={emptyAccent()} />
                </View>
                <Text style={styles.emptyTitle}>No alerts yet</Text>
                <Text style={styles.emptyBody}>
                  Replies, coins, calls and friend requests land here — and stay, even after the push is gone.
                </Text>
              </View>
            )
          }
        />
  ), [alerts, styles, refreshing, refreshActivity, selectionMode, alertsHeader, rowActions, loading]);

  return (
    <Screen padded={false} edges={["left", "right"]}>
      {/* Fixed chrome: the heading row, or — mid-selection — the toolbar that
          replaces it, and the segment switch under either one. */}
      {selectionToolbar}
      {!selectionMode ? segmented : null}

      <View style={styles.flex}>
        <ActivityPane active={tab === "whispers"} testID="activity-whispers">{whispersPane}</ActivityPane>
        <ActivityPane active={tab === "inbox"} testID="activity-inbox">
          {inboxMounted ? <InboxScreen embedded active={tab === "inbox"} /> : null}
        </ActivityPane>
        <ActivityPane active={tab === "alerts"} testID="activity-alerts">{alertsPane}</ActivityPane>
      </View>

      <MotionPresence>{viewer ? (
        <ShareMessageCard
          message={viewer.message ?? ""}
          imageUrl={viewer.image_url}
          onClose={() => setViewer(null)}
        />
      ) : null}</MotionPresence>

      {/* The overflow menu: the three things this screen can do that are not a
          row. Mark-all-read sits here as well as in the NEW header, because
          "read everything" is the action people reach for first. */}
      <Sheet visible={menuOpen} onClose={() => setMenuOpen(false)} title="Activity">
        <SheetRow
          icon="checkmark-done-outline"
          label={unreadWhispers > 0 ? `Mark all whispers read (${unreadWhispers})` : "Mark all whispers read"}
          onPress={() => {
            setMenuOpen(false);
            void markAllRead();
          }}
        />
        <SheetRow
          icon="notifications-off-outline"
          label={unreadAlerts > 0 ? `Clear alerts (${unreadAlerts})` : "Clear alerts"}
          onPress={() => {
            setMenuOpen(false);
            void clearAlerts();
          }}
        />
        <SheetRow
          icon="refresh-outline"
          label="Refresh"
          onPress={() => {
            setMenuOpen(false);
            setRefreshing(true);
            void load();
          }}
        />
        {whispers.length > 0 ? (
          <SheetRow
            icon="trash-outline"
            label="Select whispers to delete"
            onPress={() => {
              setMenuOpen(false);
              setTab("whispers");
              setSelectionMode(true);
            }}
          />
        ) : null}
      </Sheet>

      {/* REPLY — recipients get no sender account from a whisper, so this
          sheet explains why a direct reply is unavailable. Older private
          sender_* columns may still exist server-side but are not readable. */}
      <Sheet
        visible={Boolean(replyTo)}
        onClose={() => setReplyTo(null)}
        title="Reply"
      >
        {replyTo?.message ? (
          <View style={borderlessPopupStyle(styles.replyQuote)}>
            <Text style={styles.replyQuoteText} numberOfLines={3}>{replyTo.message}</Text>
          </View>
        ) : null}
        <Text style={styles.replyNote}>
          Unlock a hint on this whisper to learn more about who sent it.
        </Text>
        <SheetRow
          icon="share-social-outline"
          label="Share this whisper"
          onPress={() => {
            const target = replyTo;
            setReplyTo(null);
            setViewer(target);
          }}
        />
        <SheetRow
          icon="bulb-outline"
          label={!replyTo ? "Hint unavailable" : hintUnlocks.has(replyTo.id) ? "Show hint" : hintAvailability[replyTo.id] !== true ? "Hint unavailable" : "Unlock hint"}
          onPress={() => {
            const target = replyTo;
            setReplyTo(null);
            if (!target) return;
            setExpandedHintId(target.id);
            if (!hintUnlocks.has(target.id)) void unlockHintFor(target.id);
          }}
        />
        {replyTo?.image_url ? (
          <SheetRow
            icon="download-outline"
            label="Save the photo"
            onPress={() => {
              const target = replyTo;
              setReplyTo(null);
              if (target?.image_url) void saveImage(target.image_url, target.id);
            }}
          />
        ) : null}
        <SheetRow
          icon="trash-outline"
          label="Delete whisper"
          danger
          onPress={() => {
            const target = replyTo;
            setReplyTo(null);
            if (target) setDeleteTarget([target]);
          }}
        />
      </Sheet>

      <ConfirmSheet
        visible={Boolean(deleteTarget)}
        title={deleteTarget && deleteTarget.length > 1 ? `Delete ${deleteTarget.length} whispers?` : "Delete this whisper?"}
        message={deleteTarget && deleteTarget.length > 1 ? "This can't be undone. Every selected whisper and its attached image will be permanently removed." : "This can't be undone. The whisper and any attached image will be permanently removed."}
        confirmLabel="Delete"
        destructive
        busy={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
      {ceremony ? (
        <HintUnlockCeremony
          key={ceremony.runId}
          visible
          backend={ceremony.backend}
          error={ceremony.error}
          reveal={
            (() => {
              const row = ceremony.hint;
              return row ? <HintRevealRows hint={row} /> : null;
            })()
          }
          onDone={closeCeremony}
          onPrepared={prepareUnlock}
          onReveal={revealUnlock}
          onRetry={retryCeremony}
          onClose={closeCeremony}
        />
      ) : null}
    </Screen>
  );
}

/* ---------------------------------------------------------------------------
 * The rows
 * ------------------------------------------------------------------------ */

function WhisperCardItem({
  whisper,
  hint,
  unlocked,
  available,
  expanded,
  onToggleHint,
  onUnlock,
  unlocking,
  selectionMode,
  selected,
  saving,
  onSave,
  onPress,
  onReply,
  onLongPress,
  onDelete,
}: {
  whisper: Whisper;
  hint?: WhisperHint;
  unlocked: boolean;
  available: boolean;
  cost: number;
  expanded: boolean;
  onToggleHint: () => void;
  onUnlock: () => void;
  unlocking: boolean;
  selectionMode: boolean;
  selected: boolean;
  saving: boolean;
  onSave: () => void;
  onPress: () => void;
  onReply: () => void;
  onLongPress: () => void;
  onDelete: () => void;
}) {
  const styles = useStyles(makeStyles);
  const unread = !whisper.is_read;
  const read = !unread && !selected;

  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={LONG_PRESS_MS}
      style={[styles.card, read && styles.cardRead, unread && styles.cardUnread, selected && styles.cardSelected]}
      accessibilityRole="button"
      accessibilityLabel={`${whisper.message || "Photo whisper"}. ${selectionMode ? (selected ? "Selected" : "Not selected") : "Press and hold to select"}`}
    >
      {/* The rail: a two-stop ramp down the leading edge, unread only — the
          reference's quietest signal that this row is new. */}
      {unread ? (
        <LinearGradient
          colors={GRADIENT_COLORS}
          start={{ x: 0, y: 0 }}
          end={{ x: 0, y: 1 }}
          style={styles.cardRail}
        />
      ) : null}
      <View style={styles.cardInner}>
        {selectionMode ? (
          /* Web: emerald-500 well with a white tick when ticked. */
          <View style={[styles.checkbox, selected && styles.checkboxSelected]}>
            {selected ? <Ionicons name="checkmark" size={15} color="#FFFFFF" /> : null}
          </View>
        ) : null}

        <View style={styles.cardTopRow}>
          {unread ? (
            <LinearGradient colors={[...AVATAR_COLORS]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.heartAvatar}>
              <Ionicons name="heart" size={20} color="#FFFFFF" />
              <View style={styles.unreadDot} />
            </LinearGradient>
          ) : (
            /* Read rows wear the app's own mark in a neutral well, rather than
               a faded copy of the unread avatar — the reference's second visual
               state, and the mark is what this app has instead of an emoji. */
            <View style={styles.ghostAvatar}>
              <NotificationGhost size={22} color={COLORS.muted} />
            </View>
          )}

          <View style={styles.cardCopy}>
            <View style={styles.cardTitleRow}>
              <Text style={[styles.cardLabel, read && styles.readText]} numberOfLines={1}>
                New Whisper
              </Text>
              {unread ? (
                <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.newBadge}>
                  <Text style={styles.newBadgeText}>New</Text>
                </LinearGradient>
              ) : null}
            </View>
            {whisper.message ? (
              <Text style={[styles.cardBody, read && styles.readBody]} numberOfLines={2}>{whisper.message}</Text>
            ) : whisper.image_url ? (
              <Text style={[styles.cardBody, read && styles.readBody]} numberOfLines={1}>Photo</Text>
            ) : null}
          </View>

          <Text style={[styles.cardDate, read && styles.readText]}>{formatWhenText(whisper.created_at)}</Text>
        </View>

        {whisper.image_url ? (
          <View style={styles.imageWrap}>
            <LocalWhisperImage whisper={whisper} style={styles.messageImage} manual />
            {/* The web row's Save chip — a dark scrim pill over the photo. */}
            <Pressable
              hitSlop={{ top: 9, bottom: 9 }}
              onPress={(event) => {
                event.stopPropagation();
                onSave();
              }}
              onLongPress={(event) => event.stopPropagation()}
              disabled={saving}
              style={styles.saveChip}
              accessibilityRole="button"
              accessibilityLabel="Save image"
            >
              <Ionicons name={saving ? "hourglass-outline" : "download-outline"} size={14} color="#FFFFFF" />
              <Text style={styles.saveText}>{saving ? "Saving..." : "Save"}</Text>
            </Pressable>
          </View>
        ) : null}

        {/* The actions row: Hint on the left, then Reply and Delete on the
            right — the reference's arrangement, with the unread row carrying
            Reply and the read row just the bin. */}
        <View style={styles.actionsRow}>
          <Pressable
            disabled={selectionMode}
            hitSlop={{ top: 8, bottom: 8 }}
            onPress={(event) => {
              event.stopPropagation();
              onToggleHint();
            }}
            onLongPress={(event) => event.stopPropagation()}
            style={[styles.hintButton, selectionMode && styles.disabled]}
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            accessibilityLabel="Hint"
          >
            <Ionicons name="bulb" size={13} color={COLORS.warning} />
            <Text style={styles.hintText}>Hint</Text>
            <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={13} color={COLORS.violet} />
          </Pressable>

          <View style={styles.actionsRight}>
            {unread && !selectionMode ? (
              <Pressable
                hitSlop={{ top: 8, bottom: 8 }}
                onPress={(event) => {
                  event.stopPropagation();
                  onReply();
                }}
                onLongPress={(event) => event.stopPropagation()}
                style={styles.replyButton}
                accessibilityRole="button"
                accessibilityLabel="Reply to this whisper"
              >
                <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
                <Ionicons name="arrow-undo" size={14} color={COLORS.contrast} />
                <Text style={styles.replyText}>Reply</Text>
              </Pressable>
            ) : null}

            {!selectionMode ? (
              <Pressable
                onPress={(event) => {
                  event.stopPropagation();
                  onDelete();
                }}
                onLongPress={(event) => event.stopPropagation()}
                hitSlop={8}
                style={styles.deleteButton}
                accessibilityRole="button"
                accessibilityLabel="Delete message"
              >
                <Ionicons name="trash" size={16} color={unread ? COLORS.danger : COLORS.muted} />
              </Pressable>
            ) : null}
          </View>
        </View>

        {expanded ? (
          <View style={[styles.hintPanel, selectionMode && styles.disabled]}>
            {hint ? (
              <HintDetails hint={hint} fallbackDate={whisper.created_at} />
            ) : (
              <View style={styles.unlockColumn}>
                <Pressable
                  onPress={(event) => {
                    event.stopPropagation();
                    onUnlock();
                  }}
                  disabled={unlocking || (!unlocked && !available)}
                  style={[styles.unlockButton, !unlocked && !available && styles.disabled]}
                  accessibilityRole="button"
                  accessibilityLabel={unlocked ? "Load hint" : available ? "Unlock hint" : "Hint unavailable"}
                >
                  <LinearGradient colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={StyleSheet.absoluteFill} />
                  {unlocking ? (
                    <ActivityIndicator size="small" color={COLORS.contrast} />
                  ) : (
                    <Ionicons name={unlocked ? "refresh-outline" : "lock-closed-outline"} size={16} color={COLORS.contrast} />
                  )}
                  <Text style={styles.unlockText}>{unlocking ? "Loading..." : unlocked ? "Load hint" : available ? "Unlock hint" : "Hint unavailable"}</Text>
                </Pressable>
              </View>
            )}
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

function AlertCardItem({ row, onPress }: { row: NotificationRow; onPress: () => void }) {
  const styles = useStyles(makeStyles);
  const visual = notificationVisual(row.type);
  const unread = !row.is_read;

  return (
    <Pressable
      onPress={onPress}
      style={[styles.alertRow, unread && styles.alertRowUnread]}
      accessibilityRole="button"
      accessibilityLabel={`${row.title}${row.body ? `. ${row.body}` : ""}`}
    >
      <View style={[styles.alertIcon, { backgroundColor: `${visual.accent}22`, borderColor: `${visual.accent}44` }]}>
        <Ionicons name={visual.icon as React.ComponentProps<typeof Ionicons>["name"]} size={27} color={visual.accent} />
      </View>
      <View style={styles.alertCopy}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={[styles.alertTitle, { flex: 1 }, !unread && styles.readText]} numberOfLines={2}>{row.title}</Text>
          <Text style={styles.alertWhen}>{formatWhenText(row.created_at)}</Text>
        </View>
        {row.body ? <Text style={styles.alertBody} numberOfLines={2}>{row.body}</Text> : null}
      </View>
      {unread ? <View style={styles.alertUnread} /> : null}
    </Pressable>
  );
}

function HintDetails({ hint, fallbackDate }: { hint: WhisperHint; fallbackDate: string }) {
  const styles = useStyles(makeStyles);
  const place = [hint.sender_state, hint.sender_country].filter(Boolean).join(", ");
  const device = (hint.sender_device ?? "").split("•").map((part) => part.trim());
  const source = hint.device_source === "client-reported" ? "send client reported (unverified)"
    : hint.device_source === "request-user-agent" ? "browser reported" : "unavailable";
  return (
    <View style={styles.hintDetails}>
      <DetailRow label="IP region estimate" value={hint.location_source === "vercel-edge" && place ? place : "Unavailable"} />
      <DetailRow label="Time sent" value={formatTime(hint.sent_at ?? fallbackDate)} />
      <DetailRow label="Device" value={device[0] ? `${device[0]} (${source})` : "Unavailable"} />
      <DetailRow label="Browser / app" value={device[1] || "Unavailable"} last />
      <Text style={styles.unlockBody}>Estimates may reflect a VPN or proxy. These hints cannot identify the sender.</Text>
    </View>
  );
}

function DetailRow({ label, value, last = false }: { label: string; value: string; last?: boolean }) {
  const styles = useStyles(makeStyles);
  return (
    <View style={[styles.detailRow, last && styles.detailRowLast]}>
      <Text style={styles.detailLabel} numberOfLines={1}>{label}</Text>
      <Text style={styles.detailValue} numberOfLines={1}>{value}</Text>
    </View>
  );
}

/* ---------------------------------------------------------------------------
 * Text and colour helpers
 * ------------------------------------------------------------------------ */

/** "Just now" / "2m ago" / "Sep 28" — the reference's right-hand column. */
function formatWhenText(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const diff = Math.max(0, Date.now() - date.getTime());
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function formatTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/** The web's rose-500 unread dot — fixed, on both themes. */
const UNREAD_DOT = "#F43F5E";

/** `--theme-accent-purple`, for the empty-state medallion. */
function emptyAccent(): string {
  return "#8B5CF6";
}

const makeStyles = () =>
  StyleSheet.create({
    /* Heading: back on the left, the title hard-left beside it, controls on
       the right — the web Activity page's alignment. The title used to be
       centred inside the row while its subtitle sat slightly narrower, which
       read as crooked rather than as a deliberate stack. */
    heading: { paddingHorizontal: 16, paddingBottom: 12, gap: 10 },
    headingBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 38 },
    headingControls: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 8, minWidth: 40 },
    /* The web's `grid h-11 w-11 rounded-2xl` medallion, tinted with the whisper
       pink and carrying the ghost — the screen's identity, not decoration. */
    headingLead: { flexDirection: "row", alignItems: "center", gap: 12 },
    headingMedallion: {
      width: 44,
      height: 44,
      borderRadius: 16,
      borderWidth: 1,
      alignItems: "center",
      justifyContent: "center",
    },
    headingText: { flex: 1, minWidth: 0, gap: 2 },
    title: { color: COLORS.text, fontSize: 22, fontWeight: "800", letterSpacing: -0.4 },
    subtitle: { color: COLORS.subtle, fontSize: 11.5, lineHeight: 15 },
    overflowButton: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: GLASS.buttonSecondary.bg,
      borderWidth: 1,
      borderColor: GLASS.buttonSecondary.border,
    },

    /* The segmented control. */
    segmented: {
      flexDirection: "row",
      marginHorizontal: 16,
      marginBottom: 12,
      padding: 4,
      borderRadius: RADIUS.pill,
      backgroundColor: FILLS[0],
      borderWidth: 1,
      borderColor: GLASS.border,
    },
    segment: { flex: 1, height: 46, borderRadius: RADIUS.pill, overflow: "hidden", alignItems: "center", justifyContent: "center" },
    segmentIndicator: { position: "absolute", left: 4, top: 4, height: 46, borderRadius: RADIUS.pill, overflow: "hidden" },
    segmentActive: {},
    segmentContent: { flexDirection: "row", alignItems: "center", gap: 8 },
    segmentLabel: { color: COLORS.muted, fontSize: 14, fontWeight: "800", letterSpacing: -0.2 },
    segmentLabelActive: { color: COLORS.contrast },
    segmentBadge: {
      minWidth: 20,
      height: 20,
      borderRadius: 10,
      paddingHorizontal: 5,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: UNREAD_DOT,
    },
    segmentBadgeText: { color: "#FFFFFF", fontSize: 11, fontWeight: "900" },

    /* Filters. */
    filters: { flexDirection: "row", gap: 8, paddingHorizontal: 16, marginBottom: 4 },
    filterChip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: RADIUS.pill, backgroundColor: FILLS[0], borderWidth: 1, borderColor: GLASS.border },
    filterChipActive: { backgroundColor: withAlpha(COLORS.violet, 0.16), borderColor: withAlpha(COLORS.violet, 0.45) },
    filterLabel: { color: COLORS.muted, fontSize: 12.5, fontWeight: "700" },
    filterLabelActive: { color: COLORS.violet, fontWeight: "900" },

    /* Section headers. */
    sectionHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingTop: 14,
      paddingBottom: 8,
    },
    sectionLabelRow: { flexDirection: "row", alignItems: "center", gap: 7 },
    sectionDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: COLORS.success },
    sectionLabel: { color: COLORS.subtle, fontSize: 11.5, fontWeight: "900", letterSpacing: 1, textTransform: "uppercase" },
    sectionAction: { color: COLORS.violet, fontSize: 12.5, fontWeight: "900" },

    selectionToolbar: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingBottom: 14 },
    selectionTitle: { flex: 1, color: COLORS.text, fontSize: 18, fontWeight: "900" },
    selectAllButton: { paddingHorizontal: 12, paddingVertical: 9, borderRadius: RADIUS.pill, backgroundColor: GLASS.buttonSecondary.bg, borderWidth: 1, borderColor: GLASS.buttonSecondary.border },
    selectAllText: { color: COLORS.violet, fontSize: 12, fontWeight: "900" },
    selectionDelete: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(239,68,68,0.16)",
    },
    disabled: { opacity: 0.4 },

    flex: { flex: 1 },
    alertList: { paddingTop: 6 },
    list: { paddingHorizontal: 16, paddingTop: 6 },
    /* Per-cell spacing — measured with the cell, unlike a container `gap`. */
    rowSpacing: { marginBottom: 10 },
    loading: { gap: 10, paddingTop: 10 },

    /* The whisper card. */
    card: { overflow: "hidden", borderRadius: 16, borderWidth: 1, borderColor: GLASS.card.border, backgroundColor: GLASS.card.bg },
    cardRead: { opacity: 0.72, borderColor: "transparent" },
    cardUnread: { borderColor: GLASS.card.border },
    cardSelected: {
      opacity: 1,
      borderColor: "rgba(34,197,94,0.42)",
      backgroundColor: "rgba(34,197,94,0.11)",
    },
    cardRail: { position: "absolute", left: 0, top: 0, bottom: 0, width: 3, borderTopLeftRadius: 16, borderBottomLeftRadius: 16 },
    cardInner: { padding: 14, paddingLeft: 16 },
    cardTopRow: { flexDirection: "row", alignItems: "center", gap: 12 },
    checkbox: { width: 24, height: 24, borderRadius: 12, borderWidth: 1, borderColor: GLASS.borderStrong, alignItems: "center", justifyContent: "center", marginBottom: 10 },
    checkboxSelected: { backgroundColor: COLORS.success, borderColor: COLORS.success },
    heartAvatar: { width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center", position: "relative" },
    ghostAvatar: {
      width: 46,
      height: 46,
      borderRadius: 23,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: FILLS[1],
      borderWidth: 1,
      borderColor: GLASS.border,
    },
    unreadDot: { position: "absolute", top: -2, right: -2, width: 14, height: 14, borderRadius: 7, backgroundColor: UNREAD_DOT, borderWidth: 2, borderColor: COLORS.card },
    cardCopy: { flex: 1, minWidth: 0 },
    cardTitleRow: { flexDirection: "row", alignItems: "center", gap: 7 },
    cardLabel: { color: COLORS.text, fontSize: 15.5, fontWeight: "800", letterSpacing: -0.2, flexShrink: 1 },
    newBadge: { paddingHorizontal: 7, paddingVertical: 2.5, borderRadius: 6 },
    newBadgeText: { color: COLORS.contrast, fontSize: 9.5, fontWeight: "900", letterSpacing: 0.6, textTransform: "uppercase" },
    cardBody: { color: COLORS.textSoft, fontSize: 13.5, lineHeight: emojiSafeLineHeight(13.5), marginTop: 3 },
    cardDate: { color: COLORS.muted, fontSize: 11.5, marginLeft: 4 },
    readText: { color: COLORS.muted },
    readBody: { color: COLORS.subtle },

    actionsRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 12, gap: 10 },
    actionsRight: { flexDirection: "row", alignItems: "center", gap: 10 },
    hintButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: RADIUS.pill,
      backgroundColor: GLASS.buttonSecondary.bg,
      borderWidth: 1,
      borderColor: GLASS.buttonSecondary.border,
    },
    hintText: { color: COLORS.violet, fontSize: 12.5, fontWeight: "900" },
    replyButton: {
      overflow: "hidden",
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 16,
      paddingVertical: 9,
      borderRadius: RADIUS.pill,
    },
    replyText: { color: COLORS.contrast, fontSize: 12.5, fontWeight: "900" },
    deleteButton: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: GLASS.input.bg },

    imageWrap: { marginTop: 12 },
    messageImage: { width: "100%", height: 260, borderRadius: 16, backgroundColor: GLASS.input.bg },
    saveChip: {
      position: "absolute",
      top: 8,
      right: 8,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      backgroundColor: "rgba(0,0,0,0.7)",
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 999,
    },
    saveText: { color: "#FFFFFF", fontSize: 12, fontWeight: "600" },

    hintPanel: { marginTop: 12, padding: 16, borderRadius: 16, backgroundColor: FILLS[0], borderWidth: 1, borderColor: GLASS.border },
    unlockColumn: { gap: 12, alignItems: "flex-start" },
    unlockCopy: { alignSelf: "stretch" },
    unlockTitle: { color: COLORS.text, fontSize: 14, fontWeight: "900" },
    unlockBody: { color: COLORS.muted, fontSize: 12, lineHeight: 17, marginTop: 4 },
    unlockButton: { overflow: "hidden", flexDirection: "row", alignItems: "center", gap: 8, borderRadius: RADIUS.md, paddingHorizontal: 16, paddingVertical: 9 },
    unlockText: { color: COLORS.contrast, fontSize: 14, fontWeight: "900" },
    hintDetails: {
      gap: 8,
      borderRadius: 16,
      padding: 12,
      backgroundColor: "rgba(34,197,94,0.1)",
      borderWidth: 1,
      borderColor: "rgba(34,197,94,0.26)",
    },
    detailRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      gap: 10,
      paddingBottom: 4,
      borderBottomWidth: 1,
      borderBottomColor: "rgba(34,197,94,0.16)",
    },
    detailRowLast: { borderBottomWidth: 0, paddingBottom: 0 },
    detailLabel: { color: COLORS.textSoft, fontSize: 14, flexShrink: 0 },
    detailValue: { flex: 1, color: COLORS.text, fontSize: 14, fontWeight: "700", textAlign: "right" },

    /* Alerts. */
    alertRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderRadius: 0,
      backgroundColor: COLORS.surface,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: GLASS.card.border,
    },
    alertRowUnread: { backgroundColor: "#111C30"},
    alertIcon: { width: 38, height: 38, borderRadius: 13, borderWidth: 1, alignItems: "center", justifyContent: "center" },
    alertCopy: { flex: 1, minWidth: 0 },
    alertTitle: { color: COLORS.text, fontSize: 14.5, fontWeight: "700", letterSpacing: -0.2 },
    alertBody: { color: COLORS.textSoft, fontSize: 14, lineHeight: emojiSafeLineHeight(14), marginTop: 2 },
    alertWhen: { color: COLORS.subtle, fontSize: 10.5, marginTop: 3 },
    alertUnread: { width: 8, height: 8, borderRadius: 4, backgroundColor: UNREAD_DOT },

    /* The reply sheet. */
    replyQuote: { borderRadius: 14, padding: 12, backgroundColor: GLASS.input.bg, borderWidth: 1, borderColor: GLASS.border },
    replyQuoteText: { color: COLORS.textSoft, fontSize: 13.5, lineHeight: emojiSafeLineHeight(13.5), fontStyle: "italic" },
    replyNote: { color: COLORS.muted, fontSize: 12.5, lineHeight: 18, marginTop: 12 },

    /* Empty states. */
    emptyCard: {
      borderRadius: 24,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: GLASS.card.border,
      backgroundColor: COLORS.surface,
      padding: 32,
      alignItems: "center",
    },
    emptyMedallion: {
      width: 64,
      height: 64,
      borderRadius: 32,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: 16,
      backgroundColor: PALETTE_ID === "mono" ? "rgba(239,243,244,0.08)" : "rgba(139,92,246,0.11)",
    },
    emptyTitle: { color: COLORS.text, fontSize: 20, fontWeight: "700" },
    emptyBody: { color: COLORS.textSoft, fontSize: 14.5, marginTop: 8, textAlign: "center", lineHeight: 21 },
    emptyAction: { marginTop: 18, paddingHorizontal: 18, paddingVertical: 10, borderRadius: RADIUS.pill, backgroundColor: GLASS.buttonSecondary.bg, borderWidth: 1, borderColor: GLASS.buttonSecondary.border },
    emptyActionText: { color: COLORS.violet, fontSize: 13, fontWeight: "900" },
  });

/* ---------------------------------------------------------------------------
 * MEMOIZED ROWS — a whisper/alert card re-renders only when ITS values move.
 * All callbacks arrive through the one stable actions object, so the props
 * are the row's own data and nothing else. Rows mount in place without entrance
 * transforms or live backdrop capture during inbox switches.
 * ------------------------------------------------------------------------- */

type NotificationRowActions = {
  toggleHint: (whisper: Whisper) => void;
  unlockHint: (whisper: Whisper) => void;
  save: (whisper: Whisper) => void;
  open: (whisper: Whisper) => void;
  reply: (whisper: Whisper) => void;
  longPress: (whisper: Whisper, selectionMode: boolean) => void;
  remove: (whisper: Whisper) => void;
  openAlert: (row: NotificationRow) => void;
};

const WhisperRow = React.memo(function WhisperRow(props: {
  whisper: Whisper;
  hint?: WhisperHint;
  unlocked: boolean;
  available: boolean;
  cost: number;
  expanded: boolean;
  unlocking: boolean;
  selectionMode: boolean;
  selected: boolean;
  saving: boolean;
  actions: NotificationRowActions;
}) {
  const styles = useStyles(makeStyles);
  const { whisper, actions } = props;
  /* The gap lives on the ROW, not in the list's `contentContainerStyle`.
     FlashList sizes and recycles each cell from its own content, and a `gap`
     declared on the content container is not part of any cell's measurement —
     so the cards were laid out flush against each other and their rounded
     corners overlapped into the unreadable stack in the screenshot. A margin
     inside the cell is measured with the cell, which is what recycling needs. */
  return (
    <View style={styles.rowSpacing}>
      <WhisperCardItem
        whisper={whisper}
        hint={props.hint}
        unlocked={props.unlocked}
        available={props.available}
        cost={props.cost}
        expanded={props.expanded}
        onToggleHint={() => actions.toggleHint(whisper)}
        onUnlock={() => actions.unlockHint(whisper)}
        unlocking={props.unlocking}
        selectionMode={props.selectionMode}
        selected={props.selected}
        saving={props.saving}
        onSave={() => actions.save(whisper)}
        onPress={() => actions.open(whisper)}
        onReply={() => actions.reply(whisper)}
        onLongPress={() => actions.longPress(whisper, props.selectionMode)}
        onDelete={() => actions.remove(whisper)}
      />
    </View>
  );
});

const AlertRow = React.memo(function AlertRow(props: {
  row: NotificationRow;
  actions: NotificationRowActions;
}) {
  const styles = useStyles(makeStyles);
  return <View style={styles.rowSpacing}><AlertCardItem row={props.row} onPress={() => props.actions.openAlert(props.row)} /></View>;
});

