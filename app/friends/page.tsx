"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Ban,
  Check,
  Clock,
  Compass,
  Ghost,
  Mail,
  MessageCircle,
  MoreVertical,
  Radio,
  UserMinus,
  UserPlus,
  Users,
  X,
} from "lucide-react";

import { supabase } from "@/lib/supabase/client";
import { getCachedSession, peekSession } from "@/lib/supabase/session";
import { peekSwr, writeSwr, swrFresh, swrKey } from "@/lib/swrCache";
import { safeErrorMessage } from "@/lib/safeErrorMessage";
import { presenceManager } from "@/lib/realtime/presence";
import { requireOnline } from "@/lib/offline";
import { HAPTIC, vibrate } from "@/lib/haptics";
import { blockUser } from "@/lib/blocks";
import BackButton from "@/components/BackButton";
import BottomNavigation from "@/components/BottomNavigation";
import { Skeleton } from "@/components/Skeleton";
import ConfirmDialog from "@/components/ConfirmDialog";
import EmptyState from "@/components/ui/EmptyState";
import SegmentedTabs from "@/components/SegmentedTabs";
import type { SegmentedTab } from "@/components/SegmentedTabs";
import { useToast } from "@/components/ToastProvider";
import { useAnonNames } from "@/lib/anonNames";
import { useVerifiedUsers } from "@/lib/useVerifiedUsers";
import { useWhisperShare } from "@/lib/useWhisperShare";
import { generatedAvatarUrl } from "@/lib/generatedAvatar";
import { sendFriendRequest } from "@/lib/verification";
import { formatCooldown } from "@/lib/cooldownText";

import FriendsHero from "@/components/friends/FriendsHero";
import FriendSearchField from "@/components/friends/FriendSearchField";
import OnlineNowRail from "@/components/friends/OnlineNowRail";
import FriendRequestsCard from "@/components/friends/FriendRequestsCard";
import FindMatchSection from "@/components/friends/FindMatchSection";
import FriendRow, { FriendList } from "@/components/friends/FriendRow";
import FriendActionSheet from "@/components/friends/FriendActionSheet";
import type { FriendAction } from "@/components/friends/FriendActionSheet";
import FriendsSkeleton from "@/components/friends/FriendsSkeleton";
import SectionHeader from "@/components/friends/SectionHeader";
import type { FriendSort, FriendTab, HubPerson, MatchCandidate } from "@/components/friends/types";

type RequestStatus = "pending" | "accepted" | "rejected" | "cancelled";
type ProfileSummary = { id: string };

type RawFriendRow = Omit<FriendshipRow, "friend"> & { friend: ProfileSummary | ProfileSummary[] | null };
type RawFriendRequestRow = Omit<FriendRequestRow, "sender" | "receiver"> & {
  sender: ProfileSummary | ProfileSummary[] | null;
  receiver: ProfileSummary | ProfileSummary[] | null;
};

type FriendshipRow = {
  id: string;
  user_id: string;
  friend_id: string;
  created_at: string;
  friend: ProfileSummary | null;
};

type FriendRequestRow = {
  id: string;
  sender_id: string;
  receiver_id: string;
  status: RequestStatus;
  created_at: string;
  updated_at: string;
  sender: ProfileSummary | null;
  receiver: ProfileSummary | null;
};

type RelatedUserIds = {
  friendIds: Set<string>;
  pendingIds: Set<string>;
  blockedUserIds: Set<string>;
};

/**
 * What the action sheet is currently opened on. `kind` decides which actions
 * exist, because the same face offers different verbs depending on how the
 * viewer already relates to them — and the sheet must never offer something
 * the server would refuse.
 */
type MenuTarget = {
  kind: "friend" | "incoming" | "outgoing" | "suggested";
  id: string;
  requestId?: string;
};

const PAGE_SIZE = 5;

/**
 * The radar sweep's run time. It is the MINIMUM perceived duration: the RPC
 * is fired in parallel with the sweep, and the list reveals once BOTH have
 * landed. A 200ms fetch under a 2.5s sweep is still 2.5s — the scan has to
 * feel like a sweep, and a scan that answers before it finishes moving reads
 * as a loading spinner that was dressed up.
 */
const SWEEP_MS = 2500;

/** The RPC's page size — "Scan again" advances one of these at a time. */
const MATCH_PAGE_SIZE = 20;

/** Faces in the online rail before it hands off to the Active tab. */
const RAIL_MAX = 9;

type MatchScanError = { code?: string; message?: string };

/**
 * Database diagnostics belong in the console, not in a user-facing toast.
 * Apart from being confusing, raw Postgres messages exposed implementation
 * details such as the function's return shape (the failure repaired in
 * 202609090006). Keep the handful of actionable cases specific and make every
 * other failure a stable retry message.
 */
function matchScanErrorMessage(error: MatchScanError) {
  if (error.code === "28000" || error.code === "PGRST301" || /jwt|not authenticated/i.test(error.message ?? "")) {
    return "Your session expired. Please sign in again.";
  }
  if (error.code === "PGRST202" || error.code === "42883" || /could not find the function/i.test(error.message ?? "")) {
    return "Find a Match is being updated. Please try again shortly.";
  }
  if (/fetch|network|connection/i.test(error.message ?? "")) {
    return "The scan couldn't connect. Check your connection and try again.";
  }
  return "We couldn't complete the scan. Please try again.";
}

function uniqueChannelName(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function normalizeTab(value: string | null): FriendTab {
  if (value === "requests") return "requests";
  if (value === "friends") return "friends";
  if (value === "active") return "active";
  return "discover";
}

function singleProfile<T extends ProfileSummary>(profile: T | T[] | null): T | null {
  return Array.isArray(profile) ? profile[0] ?? null : profile;
}

function normalizeFriendRows(rows: RawFriendRow[]): FriendshipRow[] {
  return rows.map((row) => ({ ...row, friend: singleProfile(row.friend) }));
}

function normalizeRequestRows(rows: RawFriendRequestRow[]): FriendRequestRow[] {
  return rows.map((row) => ({ ...row, sender: singleProfile(row.sender), receiver: singleProfile(row.receiver) }));
}

/**
 * A short, honest date: "12 Mar" this month, "Mar 2026" before that.
 *
 * The month is what people actually compare on a roster, and a full timestamp
 * on every row is noise. Anything older than the current month keeps the year,
 * because "since March" stops meaning anything once it could be any of five
 * Marches — while something added three days ago wants its day.
 */
function shortDate(createdAt: string): string {
  const at = new Date(createdAt);
  if (!Number.isFinite(at.getTime())) return "";

  const now = new Date();
  if (at.getFullYear() === now.getFullYear() && at.getMonth() === now.getMonth()) {
    return at.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  }
  return at.toLocaleDateString(undefined, { month: "short", year: "numeric" });
}

function friendsSince(createdAt: string): string {
  const date = shortDate(createdAt);
  return date ? `Friends since ${date}` : "Friend";
}

function ActiveNowLabel() {
  return <span className="friend-online-label">Active now</span>;
}

/** The shared body for "your search matched nothing". */
function NoMatches({ query, what, onClear }: { query: string; what: string; onClear: () => void }) {
  return (
    <EmptyState
      icon={<Users size={26} />}
      title={`No ${what} match “${query}”`}
      description="Try a shorter name, or clear the search to see everyone again."
      action={{ label: "Clear search", onClick: onClear }}
    />
  );
}

/**
 * The hub's gate, in the hub's own frame: the real back button, the hero's
 * title and tab slots, then the rail and rows `FriendsSkeleton` already
 * draws for the loaded-but-refreshing state. Used before a session exists
 * and as the Suspense fallback — in both places a full-screen branded
 * spinner used to park while `useSearchParams` resolved.
 */
function FriendsGateSkeleton() {
  return (
    <main className="min-h-screen theme-bg-gradient pb-32" style={{ color: "var(--theme-text)" }} aria-busy="true">
      <div className="mx-auto w-full max-w-2xl px-6 py-8 lg:max-w-5xl">
        <BackButton />
        <div className="mt-4" aria-hidden="true">
          <Skeleton height="1.9rem" width="44%" rounded="md" />
          <Skeleton className="mt-3" height="0.85rem" width="62%" rounded="sm" />
          <div className="mt-5 flex gap-2">
            {Array.from({ length: 4 }, (_, index) => (
              <Skeleton key={index} height={38} width={96} rounded="full" />
            ))}
          </div>
        </div>
        <FriendsSkeleton rows={5} />
      </div>
    </main>
  );
}

type FriendsSnapshot = {
  people: ProfileSummary[];
  friends: FriendshipRow[];
  incoming: FriendRequestRow[];
  outgoing: FriendRequestRow[];
  blockedIds: string[];
  myCountryCode: string | null | undefined;
};

function FriendsPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { showToast } = useToast();
  const { sharePrompt, ready: inviteReady } = useWhisperShare();

  /* SWR seed: revisit paints the hub instantly; fresh (<20s) skips the
     ~9-query init (friends/requests/people/blocked/country). */
  const [seed] = useState(() => {
    const uid = peekSession()?.user?.id;
    return uid ? peekSwr<FriendsSnapshot>(swrKey(uid, "friends-hub")) : null;
  });
  const [myId, setMyId] = useState(seed ? (peekSession()?.user?.id ?? "") : "");
  const [loading, setLoading] = useState(!seed);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [discoverPage, setDiscoverPage] = useState(0);
  const [hasMorePeople, setHasMorePeople] = useState(false);
  const [people, setPeople] = useState<ProfileSummary[]>(seed?.value.people ?? []);
  const [friends, setFriends] = useState<FriendshipRow[]>(seed?.value.friends ?? []);
  const [incoming, setIncoming] = useState<FriendRequestRow[]>(seed?.value.incoming ?? []);
  const [outgoing, setOutgoing] = useState<FriendRequestRow[]>(seed?.value.outgoing ?? []);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);
  /* Every id blocked in either direction of me. A block no longer deletes the
     friendship rows (202609190003), so the roster would otherwise keep showing
     paused friends as live ones. The hub's answer is the product's: a blocked
     person is not in your Friends list, your Requests list or your online
     rail — they are in /blocklist, which is the one place with an Unblock
     button and the one place that says "paused", not "gone". */
  const [blockedIds, setBlockedIds] = useState<Set<string>>(new Set(seed?.value.blockedIds ?? []));

  /* Presentation state — the search field, the roster's order, and the three
     overlays (per-person menu, and the two confirmations). None of it belongs
     in the URL: a refresh should return you to the list you were reading, not
     to a dialog you opened once. */
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<FriendSort>("online");
  const [manageMode, setManageMode] = useState(false);
  const [menuTarget, setMenuTarget] = useState<MenuTarget | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<MenuTarget | null>(null);
  const [confirmBlock, setConfirmBlock] = useState<MenuTarget | null>(null);

  /* Friend-request cooldown: remaining seconds seeded from the server's
     retry_after_seconds and ticked down locally for the live display. */
  const [cooldownRemaining, setCooldownRemaining] = useState(0);
  /* The timer restarts when a cooldown BEGINS (0 -> N), not on every tick —
     the interval itself walks the count down. */
  const coolingDown = cooldownRemaining > 0;
  useEffect(() => {
    if (!coolingDown) return;
    const timer = window.setInterval(() => {
      setCooldownRemaining((current) => {
        if (current <= 1) {
          window.clearInterval(timer);
          return 0;
        }
        return current - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [coolingDown]);

  /* Find a Match. `idle` → `scanning` (sweep on screen, RPC in flight) →
     `results` (ranked faces + Scan again). The page is 0-based and advances
     per rescan — the RPC's deterministic daily order makes paging stable
     within a day, so "Scan again" surfaces the NEXT twenty, not a reshuffle
     of the same twenty. */
  const [matchState, setMatchState] = useState<"idle" | "scanning" | "results">("idle");
  const [matchCandidates, setMatchCandidates] = useState<MatchCandidate[]>([]);
  const [matchPage, setMatchPage] = useState(0);
  const [matchHasMore, setMatchHasMore] = useState(false);
  /* My own self-declared region, so a candidate sharing it can be labelled
     "Your region" — the ranking is opaque numbers; the label is the part the
     reader actually checks. `undefined` means the one-row lookup is still in
     flight; `null` means it completed and this legacy profile has no country. */
  const [myCountryCode, setMyCountryCode] = useState<string | null | undefined>(seed?.value.myCountryCode);

  const showSupabaseError = useCallback((fallback: string, error: { message?: string } | null | undefined) => {
    const message = error?.message?.trim() || fallback;
    console.error(fallback, error);
    showToast(message);
  }, [showToast]);

  const loadBlockedIds = useCallback(
    async (userId: string) => {
      const { data, error } = await supabase
        .from("blocked_users")
        .select("user_id,blocked_user_id")
        .or(`user_id.eq.${userId},blocked_user_id.eq.${userId}`);
      if (error) {
        showSupabaseError("Could not load blocked users.", error);
        return;
      }
      setBlockedIds(
        new Set(
          (data || []).map((row) =>
            row.user_id === userId ? row.blocked_user_id : row.user_id
          )
        )
      );
    },
    [showSupabaseError]
  );

  const loadFriends = useCallback(async (userId: string) => {
    const { data, error } = await supabase
      .from("friends")
      .select("id,user_id,friend_id,created_at,friend:profiles!friends_friend_id_fkey(id)")
      .eq("user_id", userId)
      .order("created_at", { ascending: false });
    if (error) { showSupabaseError("Could not load friends.", error); return; }
    setFriends(normalizeFriendRows((data || []) as unknown as RawFriendRow[]));
  }, [showSupabaseError]);

  const loadRequests = useCallback(async (userId: string) => {
    const requestSelect = "id,sender_id,receiver_id,status,created_at,updated_at,sender:profiles!friend_requests_sender_id_fkey(id),receiver:profiles!friend_requests_receiver_id_fkey(id)";
    const [incomingRes, outgoingRes] = await Promise.all([
      supabase.from("friend_requests").select(requestSelect).eq("receiver_id", userId).eq("status", "pending").order("created_at", { ascending: false }),
      supabase.from("friend_requests").select(requestSelect).eq("sender_id", userId).eq("status", "pending").order("created_at", { ascending: false }),
    ]);
    if (incomingRes.error) { showSupabaseError("Could not load incoming requests.", incomingRes.error); return; }
    if (outgoingRes.error) { showSupabaseError("Could not load outgoing requests.", outgoingRes.error); return; }
    setIncoming(normalizeRequestRows((incomingRes.data || []) as unknown as RawFriendRequestRow[]));
    setOutgoing(normalizeRequestRows((outgoingRes.data || []) as unknown as RawFriendRequestRow[]));
  }, [showSupabaseError]);

  const loadRelatedUserIds = useCallback(async (userId: string): Promise<RelatedUserIds> => {
    const [friendsRes, requestsRes, blockedRes] = await Promise.all([
      supabase.from("friends").select("friend_id").eq("user_id", userId),
      supabase.from("friend_requests").select("sender_id,receiver_id,status").or(`sender_id.eq.${userId},receiver_id.eq.${userId}`),
      supabase.from("blocked_users").select("user_id,blocked_user_id").or(`user_id.eq.${userId},blocked_user_id.eq.${userId}`),
    ]);
    if (friendsRes.error) showSupabaseError("Could not load existing friends.", friendsRes.error);
    if (requestsRes.error) showSupabaseError("Could not load related requests.", requestsRes.error);
    if (blockedRes.error) showSupabaseError("Could not load blocked users.", blockedRes.error);
    const friendIds = new Set((friendsRes.data || []).map((f) => f.friend_id as string));
    const pendingIds = new Set<string>();
    for (const r of (requestsRes.data || []) as { sender_id: string; receiver_id: string; status: RequestStatus }[]) {
      if (r.status !== "pending") continue;
      pendingIds.add(r.sender_id === userId ? r.receiver_id : r.sender_id);
    }
    const blockedUserIds = new Set((blockedRes.data || []).map((row) => (row.user_id === userId ? row.blocked_user_id : row.user_id)));
    return { friendIds, pendingIds, blockedUserIds };
  }, [showSupabaseError]);

  const loadPeople = useCallback(async (userId: string, page: number) => {
    setDiscoverLoading(true);
    const related = await loadRelatedUserIds(userId);
    const excluded = new Set([userId, ...related.friendIds, ...related.pendingIds, ...related.blockedUserIds]);
    const { data, error } = await supabase
      .from("profiles").select("id").order("id", { ascending: true })
      .range(0, Math.max((page + 1) * PAGE_SIZE * 4, PAGE_SIZE + 1));
    if (error) { showSupabaseError("Could not discover people.", error); setDiscoverLoading(false); return; }
    const visible = ((data || []) as ProfileSummary[]).filter((p) => !excluded.has(p.id));
    setPeople(visible.slice(0, (page + 1) * PAGE_SIZE));
    setHasMorePeople(visible.length > (page + 1) * PAGE_SIZE);
    setDiscoverLoading(false);
  }, [loadRelatedUserIds, showSupabaseError]);

  /* Realtime bursts coalesce: one refresh in flight, at most one queued
     rerun — never a 9-query storm per row change. */
  const refreshGate = useState(() => ({ running: false, queued: false }))[0];
  const refreshAll = useCallback(async (userId: string) => {
    if (refreshGate.running) { refreshGate.queued = true; return; }
    refreshGate.running = true;
    try {
      do {
        refreshGate.queued = false;
        await Promise.all([
          loadFriends(userId),
          loadRequests(userId),
          loadPeople(userId, discoverPage),
          loadBlockedIds(userId),
        ]);
      } while (refreshGate.queued);
    } finally {
      refreshGate.running = false;
    }
  }, [discoverPage, loadFriends, loadPeople, loadRequests, loadBlockedIds, refreshGate]);

  useEffect(() => {
    let cancelled = false;
    let requestChannel: ReturnType<typeof supabase.channel> | null = null;
    let friendsChannel: ReturnType<typeof supabase.channel> | null = null;
    let unsubscribePresence: (() => void) | undefined;

    async function init() {
      const session = await getCachedSession();
      if (!session) { setLoading(false); return; }
      setMyId(session.user.id);
      const cachedHub = peekSwr<FriendsSnapshot>(swrKey(session.user.id, "friends-hub"));
      const hubFresh = Boolean(cachedHub && swrFresh(cachedHub, "list"));
      /* My own region for the "Your region" label — one row, my own, and the
         only profile the radar needs from me. */
      if (!hubFresh) void supabase
        .from("profiles")
        .select("country_code")
        .eq("id", session.user.id)
        .maybeSingle()
        .then(({ data, error }) => {
          /* A failed label lookup must not block the server-side scan. Leave the
             value `undefined` and let the RPC read the caller's profile itself. */
          if (!cancelled && !error) {
            setMyCountryCode((data as { country_code: string | null } | null)?.country_code ?? null);
          }
        });
      /* Listener first, then connect. Registering up front means the roster is
         applied whenever it arrives — including on a later automatic rebuild —
         instead of only if the first connect happened to succeed. The connect
         itself isn't awaited: presence is ambient, and blocking the page's data
         load on a WebSocket handshake is what made a slow network look like a
         hung screen. */
      unsubscribePresence = presenceManager.subscribe((users) => {
        if (!cancelled) setOnlineUserIds(users.map((u) => u.id));
      });
      void presenceManager.connect(session.user.id);
      if (!hubFresh) {
        await Promise.all([
          loadFriends(session.user.id),
          loadRequests(session.user.id),
          loadPeople(session.user.id, 0),
          loadBlockedIds(session.user.id),
        ]);
      }
      if (cancelled) return;
      setLoading(false);
      /* Filtered to rows involving me — the old unfiltered channel fired a
         full refresh for every friend request in the whole app. */
      requestChannel = supabase
        .channel(uniqueChannelName(`friend-requests-${session.user.id}`))
        .on("postgres_changes", { event: "*", schema: "public", table: "friend_requests", filter: `receiver_id=eq.${session.user.id}` }, () => refreshAll(session.user.id))
        .on("postgres_changes", { event: "*", schema: "public", table: "friend_requests", filter: `sender_id=eq.${session.user.id}` }, () => refreshAll(session.user.id))
        .subscribe();
      friendsChannel = supabase
        .channel(uniqueChannelName(`friends-${session.user.id}`))
        .on("postgres_changes", { event: "*", schema: "public", table: "friends", filter: `user_id=eq.${session.user.id}` }, () => refreshAll(session.user.id))
        .subscribe();
    }

    init();
    return () => {
      cancelled = true;
      unsubscribePresence?.();
      if (requestChannel) supabase.removeChannel(requestChannel);
      if (friendsChannel) supabase.removeChannel(friendsChannel);
    };
  }, [loadFriends, loadPeople, loadRequests, loadBlockedIds, refreshAll]);

  /* Write-through so mutations/realtime keep the next visit's seed true. */
  useEffect(() => {
    if (!myId || loading) return;
    writeSwr(swrKey(myId, "friends-hub"), {
      people, friends, incoming, outgoing,
      blockedIds: [...blockedIds], myCountryCode,
    } satisfies FriendsSnapshot);
  }, [myId, loading, people, friends, incoming, outgoing, blockedIds, myCountryCode]);

  const tab = normalizeTab(searchParams.get("tab"));

  const friendIdSet = useMemo(
    () => new Set(friends.map((friend) => friend.friend_id)),
    [friends]
  );

  /* Requests in either direction. Both count as "already handled" for the
     purposes of the Active tab's action button — an outgoing one is awaiting
     them, an incoming one is awaiting you on the Requests tab, and neither
     should offer Add Friend a second time. */
  const pendingIdSet = useMemo(() => {
    const ids = new Set<string>();
    for (const request of outgoing) ids.add(request.receiver_id);
    for (const request of incoming) ids.add(request.sender_id);
    return ids;
  }, [outgoing, incoming]);

  /* `onlineUserIds.includes(id)` was the per-row online check in four places,
     each a linear scan of the online list for every row rendered. Presence
     pushes a fresh array whenever anyone anywhere connects or disconnects, so
     that ran on every row on every presence event — O(rows × online) per tick,
     across four lists. One Set makes each check a hash lookup. */
  const onlineSet = useMemo(() => new Set(onlineUserIds), [onlineUserIds]);

  /* Everyone online but me.

     This deliberately does NOT exclude friends: the people actually online are
     overwhelmingly the ones you've already added, so the filter removed most of
     its own input and the section read as empty even with a room full of users.
     "Active now" means active now — the row's action just changes. */
  const activeNow = useMemo(
    () => onlineUserIds.filter((id) => id !== myId && !blockedIds.has(id)),
    [onlineUserIds, myId, blockedIds]
  );

  /* Every id any section on this screen can render, resolved in one batch. All
     lists go through one request rather than one per list, and switching tabs
     costs nothing because the names are already cached. The same id list feeds
     the verified batch, so names and seals arrive together. */
  const allVisibleIds = useMemo(
    () => [
      ...people.map((profile) => profile.id),
      ...activeNow,
      ...friends.map((friend) => friend.friend_id),
      ...matchCandidates.map((candidate) => candidate.profile_id),
    ],
    [people, activeNow, friends, matchCandidates]
  );
  const anonymousName = useAnonNames(allVisibleIds);
  const isVerified = useVerifiedUsers(allVisibleIds);

  const needle = query.trim().toLowerCase();
  const searching = needle.length > 0;
  /** One predicate for every list, so search behaves the same everywhere. */
  const matchesQuery = useCallback(
    (id: string) => !needle || anonymousName(id).toLowerCase().includes(needle),
    [needle, anonymousName]
  );

  /* The roster, ordered. "Online" is the default because the question this
     screen answers most often is "is anyone about?", and a friend list sorted
     purely by recency buries the people who are actually there. Every branch
     falls back to recency, so the order is total and stable. */
  const visibleFriends = useMemo(() => {
    /* Blocked ids are filtered here, not in the query: the friendship rows
       survive a block on purpose, and the hub's job is to not render a paused
       friendship as a live one. /blocklist is where these people live. */
    const rows = friends.filter(
      (friend) => !blockedIds.has(friend.friend_id) && matchesQuery(friend.friend_id)
    );
    const recency = (row: FriendshipRow) => Date.parse(row.created_at) || 0;

    if (sort === "name") {
      return [...rows].sort((a, b) => anonymousName(a.friend_id).localeCompare(anonymousName(b.friend_id)));
    }
    if (sort === "recent") {
      return [...rows].sort((a, b) => recency(b) - recency(a));
    }
    return [...rows].sort(
      (a, b) =>
        Number(onlineSet.has(b.friend_id)) - Number(onlineSet.has(a.friend_id)) ||
        recency(b) - recency(a)
    );
  }, [friends, blockedIds, matchesQuery, sort, anonymousName, onlineSet]);

  /* A frozen pending request is not an actionable one: while a block stands,
     accept_friend_request refuses it server-side (202609190003), so the hub
     must not offer the Accept button either. It comes back on unblock. */
  const visibleIncoming = useMemo(
    () =>
      incoming.filter(
        (request) => !blockedIds.has(request.sender_id) && matchesQuery(request.sender_id)
      ),
    [incoming, blockedIds, matchesQuery]
  );
  const visibleOutgoing = useMemo(
    () =>
      outgoing.filter(
        (request) => !blockedIds.has(request.receiver_id) && matchesQuery(request.receiver_id)
      ),
    [outgoing, blockedIds, matchesQuery]
  );
  const visiblePeople = useMemo(
    () => people.filter((profile) => matchesQuery(profile.id)),
    [people, matchesQuery]
  );
  const visibleActive = useMemo(
    () => activeNow.filter((id) => matchesQuery(id)),
    [activeNow, matchesQuery]
  );

  /* The rail leads with friends — they are who you are most likely to message —
     and every online friend is in it, up to the rail's limit. */
  const railPeople: HubPerson[] = useMemo(
    () =>
      friends
        .filter((friend) => !blockedIds.has(friend.friend_id) && onlineSet.has(friend.friend_id))
        .slice(0, RAIL_MAX)
        .map((friend) => ({
          id: friend.friend_id,
          name: anonymousName(friend.friend_id),
          avatarUrl: generatedAvatarUrl(friend.friend_id),
          online: true,
          verified: isVerified(friend.friend_id),
        })),
    [friends, blockedIds, onlineSet, anonymousName, isVerified]
  );

  /* Everyone else online who is not already in the rail — the "+N" tile. */
  const railMoreCount = Math.max(0, activeNow.length - railPeople.length);

  /* How many results the search has narrowed the CURRENT tab to. The field
     shows it live, which is what makes the search feel attached to the list. */
  const searchResultCount = (() => {
    if (tab === "friends") return visibleFriends.length;
    if (tab === "active") return visibleActive.length;
    if (tab === "requests") return visibleIncoming.length + visibleOutgoing.length;
    return visiblePeople.length;
  })();

  /* The hero and the tab badges count the LIVE relationship, not the raw rows:
     a paused friendship is not a friend on this screen, and a frozen request
     is not a request waiting on you. */
  const liveFriendCount = useMemo(
    () => friends.filter((friend) => !blockedIds.has(friend.friend_id)).length,
    [friends, blockedIds]
  );
  const liveIncomingCount = useMemo(
    () => incoming.filter((request) => !blockedIds.has(request.sender_id)).length,
    [incoming, blockedIds]
  );

  const tabs: SegmentedTab<FriendTab>[] = [
    { value: "discover", label: "Discover", icon: <Compass size={14} /> },
    { value: "active", label: "Active", icon: <Radio size={14} />, badge: activeNow.length },
    { value: "requests", label: "Requests", icon: <Mail size={14} />, badge: liveIncomingCount },
    { value: "friends", label: "Friends", icon: <Users size={14} /> },
  ];

  function setActiveTab(nextTab: FriendTab) {
    vibrate(HAPTIC.tap);
    setManageMode(false);
    router.replace(`/friends${nextTab === "discover" ? "" : `?tab=${nextTab}`}`);
  }

  function openMenu(target: MenuTarget) {
    vibrate(HAPTIC.tap);
    setMenuTarget(target);
  }

  /* ── Actions ─────────────────────────────────────────────────────────── */

  async function showMorePeople() {
    if (!myId) return;
    const nextPage = discoverPage + 1;
    setDiscoverPage(nextPage);
    await loadPeople(myId, nextPage);
  }

  /**
   * Runs one radar sweep: the animation is the floor, the RPC is the data.
   *
   * The offline refusal comes from lib/offline.ts like every other
   * cannot-work-offline action here — a scan that would quietly queue and
   * complete later, against a candidate pool that has moved on, is worse
   * than one that plainly did not happen.
   *
   * Backend failures are logged with their diagnostic details, but the toast
   * stays actionable and never exposes raw Postgres internals. Every failure
   * returns the section to idle so nothing is left half-open.
   */
  async function runMatchScan(page: number) {
    if (!myId) return;
    if (!requireOnline(showToast, "Scanning")) return;
    if (myCountryCode === null) {
      showToast("Add your country to your profile before scanning for a match.");
      return;
    }

    setMatchState("scanning");

    try {
      const rpcPromise = supabase.rpc("find_match_candidates", { p_page: page });
      const sweepWait = new Promise<void>((resolve) => setTimeout(resolve, SWEEP_MS));
      const rpc = await Promise.all([rpcPromise, sweepWait]).then(([result]) => result);

      if (rpc.error) {
        console.error("Find a Match scan failed:", rpc.error);
        showToast(matchScanErrorMessage(rpc.error));
        setMatchState("idle");
        return;
      }

      /* Treat the network response as data rather than trusting a TypeScript
         assertion. A malformed row is skipped, so one bad result cannot crash
         the whole Friends screen while React tries to key/render it. */
      const rows = (Array.isArray(rpc.data) ? rpc.data : []).filter(
        (row): row is MatchCandidate =>
          Boolean(row) && typeof row === "object" && typeof (row as MatchCandidate).profile_id === "string"
      );
      setMatchCandidates(rows);
      setMatchHasMore(rows.length === MATCH_PAGE_SIZE);
      setMatchPage(page);
      setMatchState("results");
    } catch (error) {
      const scanError = error instanceof Error ? { message: error.message } : {};
      console.error("Find a Match scan failed before receiving a response:", error);
      showToast(matchScanErrorMessage(scanError));
      setMatchState("idle");
    }
  }

  async function addFriend(profileId: string) {
    if (!myId) { showToast("Authentication missing. Please sign in again."); return; }
    if (profileId === myId) { showToast("You cannot send a friend request to yourself."); return; }
    setBusyId(profileId);
    /* Optimistic: the person leaves Discover (and the match results) on the
       tap. Every refusal below re-reads the roster with `refreshAll`, which
       puts them back — the row only stays gone when the server agrees. */
    setPeople((prev) => prev.filter((p) => p.id !== profileId));
    setMatchCandidates((prev) => prev.filter((candidate) => candidate.profile_id !== profileId));

    /* Server path: the rate-limit cooldown lives in public.rate_limits and the
       insert still flows through send_friend_request's database checks. The
       duplicate-request preflight the old code ran client-side is now the
       server's job — a client check here would only be advisory anyway. */
    const result = await sendFriendRequest(profileId);

    if (result.ok) {
      vibrate(HAPTIC.success);
      setPeople((prev) => prev.filter((p) => p.id !== profileId));
      setMatchCandidates((prev) => prev.filter((candidate) => candidate.profile_id !== profileId));
      /* `duplicate` is a no-op success: the pair already had a pending
         request, so nothing new went out and saying "sent" would be a lie. */
      showToast(result.duplicate ? "Already sent — it's still waiting for them." : "Friend request sent.");
      /* Push is sent by `friend_request_event_trigger` + 202608190003. */
      await refreshAll(myId);
      setBusyId(null);
      return;
    }

    if (!result.ok && result.rateLimited) {
      /* Mirror the server's cooldown and show a live countdown; the state is
         authoritative in the database, this is only its display. */
      vibrate(HAPTIC.warning);
      setCooldownRemaining(result.retryAfterSeconds);
      showToast("Slow down! You're sending friend requests too quickly.", { variant: "error" });
      await refreshAll(myId);
      setBusyId(null);
      return;
    }

    vibrate(HAPTIC.warning);
    showToast(result.ok ? "" : (result as { error?: string }).error ?? "Friend request failed.");
    await refreshAll(myId);
    setBusyId(null);
  }

  async function acceptRequest(requestId: string) {
    if (!myId) return;
    setBusyId(requestId);

    /* Optimistic: the request leaves the inbox and the sender joins Friends
       on the tap, synthesized from the request row already on screen. Every
       refusal below restores the captured lists before re-reading the
       roster, so a failed accept lands exactly where it started. */
    const prevIncoming = incoming;
    const prevFriends = friends;
    const restoreRequests = () => {
      setIncoming(prevIncoming);
      setFriends(prevFriends);
    };
    const pendingRow = incoming.find((request) => request.id === requestId);
    setIncoming((prev) => prev.filter((request) => request.id !== requestId));
    if (pendingRow?.sender) {
      const sender = pendingRow.sender;
      setFriends((prev) => [
        {
          id: pendingRow.id,
          user_id: myId,
          friend_id: pendingRow.sender_id,
          created_at: pendingRow.created_at,
          friend: sender,
        },
        ...prev.filter((friend) => friend.friend_id !== pendingRow.sender_id),
      ]);
    }

    /* The SECURITY DEFINER RPC (202609160001): recipient-only, pending-only,
       status change + both friendship rows in one atomic step. The client
       cannot accept its own request through it — the receiver check is inside
       the function. */
    const { data, error } = await supabase.rpc("accept_friend_request", {
      request_id: requestId,
    });

    if (!error) {
      const outcome = (data ?? {}) as { success?: boolean; error?: string };
      if (outcome.success) {
        vibrate(HAPTIC.success);
        showToast("Friend added.");
        /* The acceptance push comes from the friend-request trigger, which
           fires on the status UPDATE the RPC performs. */
        await refreshAll(myId);
        setBusyId(null);
        return;
      }
      if (outcome.error === "not_found" || outcome.error === "not_pending") {
        restoreRequests();
        showToast("This request is no longer available.");
        await refreshAll(myId);
        setBusyId(null);
        return;
      }
      if (outcome.error === "forbidden") {
        restoreRequests();
        showToast("Only the recipient can accept this request.");
        await refreshAll(myId);
        setBusyId(null);
        return;
      }
    } else {
      /* Migration not applied yet — degrade to the legacy direct-write path. */
      const missing =
        error.code === "42883" ||
        error.code === "PGRST202" ||
        /does not exist|could not find the function/i.test(error.message ?? "");
      if (!missing) {
        restoreRequests();
        showSupabaseError("Could not accept request.", error);
        await refreshAll(myId);
        setBusyId(null);
        return;
      }
    }

    /* Legacy path (pre-verification database): identical behaviour to before. */
    const { data: requestRow, error: fetchError } = await supabase
      .from("friend_requests").select("id,sender_id,receiver_id,status")
      .eq("id", requestId).eq("receiver_id", myId).eq("status", "pending").maybeSingle();
    if (fetchError) { restoreRequests(); showSupabaseError("Could not load this request.", fetchError); await refreshAll(myId); setBusyId(null); return; }
    if (!requestRow) { restoreRequests(); showToast("This request is no longer available."); await refreshAll(myId); setBusyId(null); return; }
    const { error: updateError } = await supabase.from("friend_requests")
      .update({ status: "accepted", updated_at: new Date().toISOString() })
      .eq("id", requestId).eq("receiver_id", myId).eq("status", "pending");
    if (updateError) { restoreRequests(); showSupabaseError("Could not accept request.", updateError); await refreshAll(myId); setBusyId(null); return; }
    const { error: friendError } = await supabase.from("friends")
      .insert({ user_id: myId, friend_id: requestRow.sender_id, source: "request" });
    if (friendError && friendError.code !== "23505") showSupabaseError("Request accepted, but adding the friend failed.", friendError);
    else { vibrate(HAPTIC.success); showToast("Friend added."); }
    const { error: reverseError } = await supabase.from("friends")
      .insert({ user_id: requestRow.sender_id, friend_id: myId, source: "request" });
    if (reverseError && reverseError.code !== "23505") {
      console.warn("Reverse friendship row not written (policy likely owner-only):", reverseError.message);
    }
    await refreshAll(myId);
    setBusyId(null);
  }

  async function declineRequest(requestId: string) {
    if (!myId) return;
    setBusyId(requestId);
    /* Optimistic: the request leaves the inbox on the tap; a refusal puts
       the captured list back before the roster is re-read. */
    const prevIncoming = incoming;
    setIncoming((prev) => prev.filter((request) => request.id !== requestId));
    const { error } = await supabase.from("friend_requests").delete().eq("id", requestId).eq("receiver_id", myId).eq("status", "pending");
    if (error) { setIncoming(prevIncoming); showSupabaseError("Could not decline request.", error); }
    else { vibrate(HAPTIC.warning); showToast("Request declined."); }
    await refreshAll(myId);
    setBusyId(null);
  }

  async function cancelRequest(requestId: string) {
    if (!myId) return;
    setBusyId(requestId);
    /* Optimistic, same shape as decline: gone on the tap, restored on refusal. */
    const prevOutgoing = outgoing;
    setOutgoing((prev) => prev.filter((request) => request.id !== requestId));
    const { error } = await supabase.from("friend_requests").delete().eq("id", requestId).eq("sender_id", myId).eq("status", "pending");
    if (error) { setOutgoing(prevOutgoing); showSupabaseError("Could not cancel request.", error); }
    else { vibrate(HAPTIC.warning); showToast("Request cancelled."); }
    await refreshAll(myId);
    setBusyId(null);
  }

  /**
   * Ends a friendship, both directions.
   *
   * The RPC (202609180001) is the only path that can: the table's RLS grants a
   * SELECT policy and nothing else, so a client-side delete matches zero rows
   * AND reports no error — the UI would toast success over a row that is still
   * there. On a database where the migration has not been applied, the legacy
   * delete is attempted and then VERIFIED, and the honest answer is given if
   * nothing changed.
   */
  async function removeFriend(friendId: string) {
    if (!myId) return;
    setBusyId(friendId);
    /* Optimistic: the row leaves Friends on the tap. The refusals below —
       including the legacy path's verified "still there" read — restore the
       captured roster, because that path exists precisely to catch a delete
       that silently changed nothing. */
    const prevFriends = friends;
    setFriends((prev) => prev.filter((friend) => friend.friend_id !== friendId));

    const { data, error } = await supabase.rpc("remove_friend", { friend_id: friendId } as never);
    const outcome = (data ?? {}) as { success?: boolean; error?: string; removed?: number };

    if (!error) {
      if (outcome.success) {
        vibrate(HAPTIC.success);
        showToast("Removed from your friends.");
        await refreshAll(myId);
        setBusyId(null);
        return;
      }
      if (outcome.error === "not_friends") {
        showToast("They're no longer in your friends list.");
        await refreshAll(myId);
        setBusyId(null);
        return;
      }
      setFriends(prevFriends);
      showToast("Couldn't remove this friend. Please try again.", { variant: "error" });
      setBusyId(null);
      return;
    }

    const missing =
      error.code === "PGRST202" ||
      error.code === "42883" ||
      /function .* does not exist|could not find the function/i.test(error.message ?? "");

    if (!missing) {
      setFriends(prevFriends);
      showSupabaseError("Could not remove friend.", error);
      setBusyId(null);
      return;
    }

    /* Pre-migration database. Attempt the pair delete, then read the roster
       back: a delete that affected nothing under RLS is silent, so the only
       trustworthy signal is whether the row is gone. */
    console.warn("remove_friend RPC unavailable; falling back to a direct delete.", error.message);
    const { error: deleteError } = await supabase
      .from("friends")
      .delete()
      .or(`and(user_id.eq.${myId},friend_id.eq.${friendId}),and(user_id.eq.${friendId},friend_id.eq.${myId})`);

    if (deleteError) {
      setFriends(prevFriends);
      showSupabaseError("Could not remove friend.", deleteError);
      setBusyId(null);
      return;
    }

    const { data: stillThere } = await supabase
      .from("friends").select("id").eq("user_id", myId).eq("friend_id", friendId).maybeSingle();

    if (stillThere) {
      setFriends(prevFriends);
      showToast("Removing friends needs the latest server update. Nothing was changed.", { variant: "error" });
    } else {
      vibrate(HAPTIC.success);
      showToast("Removed from your friends.");
    }
    await refreshAll(myId);
    setBusyId(null);
  }

  /**
   * Blocking is the stronger action and the server's, not ours: block_user
   * writes the block row, cancels anything still ringing between the two and
   * LEAVES the friendship and any pending request where they are — suspended,
   * not deleted (202609190003). The hub's only jobs are to ask first, then
   * re-read the roster so the paused person leaves every list on this screen
   * and lives in /blocklist until the unblock.
   */
  async function blockPerson(userId: string) {
    if (!myId) return;
    setBusyId(userId);
    /* Optimistic: `blockedIds` is the filter every list on this screen
       reads, so adding the id pauses the person everywhere on the tap —
       friends, requests, the online rail — before the server answers. A
       refusal restores the captured set and the person simply reappears. */
    const prevBlockedIds = blockedIds;
    setBlockedIds((prev) => new Set(prev).add(userId));
    const result = await blockUser(userId);
    if (result.ok) {
      vibrate(HAPTIC.warning);
      showToast(
        result.suspendedFriendships
          ? "Blocked. Messages and calls are paused — the friendship waits in your blocked list."
          : "Blocked. They can't whisper, call or request you.",
        { variant: "success" }
      );
      await refreshAll(myId);
    } else {
      setBlockedIds(prevBlockedIds);
      showToast(result.error, { variant: "error" });
    }
    setBusyId(null);
  }

  async function startChat(friendId: string) {
    if (!myId) return;
    setBusyId(friendId);
    const userA = myId < friendId ? myId : friendId;
    const userB = myId < friendId ? friendId : myId;
    const { data: existing, error: fetchError } = await supabase.from("conversations").select("id").eq("user_a", userA).eq("user_b", userB).maybeSingle();
    if (fetchError) { showSupabaseError("Could not check for an existing conversation.", fetchError); setBusyId(null); return; }
    if (existing) { router.push(`/chat/${existing.id}`); setBusyId(null); return; }
    const { data: created, error: createError } = await supabase.from("conversations")
      .insert({ user_a: userA, user_b: userB, user_a_label: "Anonymous Friend", user_b_label: "Anonymous Friend", last_message_at: new Date().toISOString() })
      .select("id").single();
    if (createError) {
      if (createError.code === "23505") {
        const { data: raceRow, error: raceError } = await supabase.from("conversations").select("id").eq("user_a", userA).eq("user_b", userB).maybeSingle();
        if (raceError || !raceRow) { showSupabaseError("Could not start chat.", raceError || createError); setBusyId(null); return; }
        router.push(`/chat/${raceRow.id}`); setBusyId(null); return;
      }
      showSupabaseError("Could not start chat.", createError); setBusyId(null); return;
    }
    if (created) router.push(`/chat/${created.id}`);
    setBusyId(null);
  }

  /**
   * Opens the PENDING thread for a request you sent — rule (a) of the
   * friend-request messaging gates. The pair is not friends yet, so the
   * thread can't go through startChat's assumptions; `ensure_pending_conversation`
   * (202609090002) is the definer RPC that verifies the pending request and
   * creates the row. A pre-migration database has no function, in which case
   * there is no pending-thread support at all and the honest answer is a
   * toast, not a half-opened thread.
   */
  async function openPendingThread(profileId: string) {
    if (!myId) return;
    setBusyId(profileId);
    const { data: conversationId, error } = await supabase.rpc("ensure_pending_conversation", {
      target_user_id: profileId,
    });
    if (error) {
      if (error.code === "PGRST202" || /could not find the function/i.test(error.message)) {
        showToast("Pending threads aren't available on this server yet.");
      } else {
        showToast(safeErrorMessage(error, "Couldn't open the pending thread."));
      }
      setBusyId(null);
      return;
    }
    if (conversationId) router.push(`/chat/${conversationId}`);
    setBusyId(null);
  }

  async function invite() {
    await sharePrompt(
      "I'm on Whisper — you get an anonymous name, no numbers, no profile photos. Pull up a ghost and message me."
    );
  }

  /* ── The per-person sheet's contents, chosen by how we relate ────────── */

  /**
   * Deliberately not memoised. The list closes over live handlers (startChat,
   * acceptRequest, the confirm dialogs), and a memo keyed on `menuTarget`
   * alone would hand the sheet whichever versions of those existed when it was
   * opened. Rebuilding four objects per render is free; a stale handler on a
   * destructive action is not.
   */
  function sheetActions(): FriendAction[] {
    if (!menuTarget) return [];
    const id = menuTarget.id;

    if (menuTarget.kind === "friend") {
      return [
        {
          key: "message",
          label: "Message",
          icon: MessageCircle,
          onSelect: () => startChat(id),
          detail: "Open your private thread",
        },
        {
          key: "remove",
          label: "Remove friend",
          icon: UserMinus,
          tone: "danger",
          onSelect: () => setConfirmRemove(menuTarget),
          detail: "Keeps your chat history, ends the friendship",
        },
        {
          key: "block",
          label: "Block",
          icon: Ban,
          tone: "danger",
          onSelect: () => setConfirmBlock(menuTarget),
          detail: "No whispers, calls or requests from them",
        },
      ];
    }

    if (menuTarget.kind === "incoming") {
      return [
        {
          key: "accept",
          label: "Accept request",
          icon: Check,
          onSelect: () => menuTarget.requestId && acceptRequest(menuTarget.requestId),
          detail: "You can message each other privately",
        },
        {
          key: "decline",
          label: "Decline",
          icon: X,
          tone: "danger",
          onSelect: () => menuTarget.requestId && declineRequest(menuTarget.requestId),
        },
        {
          key: "block",
          label: "Block",
          icon: Ban,
          tone: "danger",
          onSelect: () => setConfirmBlock(menuTarget),
        },
      ];
    }

    if (menuTarget.kind === "outgoing") {
      return [
        {
          key: "message",
          label: "Message",
          icon: MessageCircle,
          onSelect: () => openPendingThread(id),
          detail: "They can read it once they accept",
        },
        {
          key: "cancel",
          label: "Cancel request",
          icon: X,
          tone: "danger",
          onSelect: () => menuTarget.requestId && cancelRequest(menuTarget.requestId),
        },
        {
          key: "block",
          label: "Block",
          icon: Ban,
          tone: "danger",
          onSelect: () => setConfirmBlock(menuTarget),
        },
      ];
    }

    return [
      {
        key: "add",
        label: "Add friend",
        icon: UserPlus,
        onSelect: () => addFriend(id),
        detail: "Sends an anonymous request",
      },
      {
        key: "block",
        label: "Block",
        icon: Ban,
        tone: "danger",
        onSelect: () => setConfirmBlock(menuTarget),
      },
    ];
  }

  const menuPerson = menuTarget
    ? {
        name: anonymousName(menuTarget.id),
        avatarUrl: generatedAvatarUrl(menuTarget.id),
        online: onlineSet.has(menuTarget.id),
        verified: isVerified(menuTarget.id),
        subtitle: (() => {
          if (menuTarget.kind === "incoming") return "Wants to be friends";
          if (menuTarget.kind === "outgoing") return "Waiting for an answer";
          if (menuTarget.kind === "suggested") return "New on Whisper";
          return onlineSet.has(menuTarget.id) ? "Active now · Friend" : "Friend";
        })(),
      }
    : null;

  const placeholder =
    tab === "friends" ? "Search friends…" : tab === "requests" ? "Search requests…" : "Search people…";

  /* ── Shared row furniture ────────────────────────────────────────────── */

  function messageButton(id: string, label: string) {
    return (
      <button
        type="button"
        className="friend-ico"
        data-primary
        onClick={() => { vibrate(HAPTIC.tap); void startChat(id); }}
        disabled={busyId === id}
        aria-label={label}
      >
        <MessageCircle size={17} aria-hidden />
      </button>
    );
  }

  function menuButton(target: MenuTarget, label: string) {
    return (
      <button
        type="button"
        className="friend-ico"
        onClick={() => openMenu(target)}
        aria-label={label}
      >
        <MoreVertical size={17} aria-hidden />
      </button>
    );
  }

  if (loading && !myId) return <FriendsGateSkeleton />;

  return (
    <main className="min-h-screen theme-bg-gradient pb-32" style={{ color: "var(--theme-text)" }}>
      {/* The hub keeps its comfortable reading width on phones and tablets and
          opens up on desktop — the rails, request cards and friend rows all
          flex, so the extra viewport becomes usable space rather than empty
          margin around a phone strip. */}
      <div className="mx-auto w-full max-w-2xl px-6 py-8 lg:max-w-5xl">
        <BackButton />

        <div className="mt-4">
          <FriendsHero
            tab={tab}
            counts={{ friends: liveFriendCount, online: activeNow.length, requests: liveIncomingCount }}
            onSelectTab={setActiveTab}
            onInvite={() => void invite()}
            inviteReady={inviteReady}
          />
        </div>

        {cooldownRemaining > 0 && (
          <div role="status" aria-live="polite" className="friends-cooldown">
            <Clock size={16} aria-hidden />
            <span>
              Slow down! You&apos;re sending friend requests too quickly. Try again in{" "}
              {formatCooldown(cooldownRemaining)}.
            </span>
          </div>
        )}

        {/* ── Control deck ──
            Search and tabs stick together: they answer one question ("which
            list, and which part of it") and scrolling one out of reach while
            using the other is the thing every list screen gets wrong. */}
        <div className="friends-deck">
          <FriendSearchField
            value={query}
            onChange={setQuery}
            placeholder={placeholder}
            resultCount={searching ? searchResultCount : null}
          />
          <SegmentedTabs
            bare
            label="Friends sections"
            tabs={tabs}
            value={tab}
            onChange={setActiveTab}
          />
        </div>

        {loading ? (
          <FriendsSkeleton rows={tab === "friends" ? 5 : 4} showRail={tab === "discover" || tab === "active"} />
        ) : (
          <>
            {/* ── Discover ── */}
            {tab === "discover" && (
              <>
                {!searching && (
                  <OnlineNowRail
                    people={railPeople}
                    moreCount={railMoreCount}
                    onOpen={(id) => { vibrate(HAPTIC.tap); void startChat(id); }}
                    onSeeAll={() => setActiveTab("active")}
                    busyId={busyId}
                  />
                )}

                {!searching && incoming.length > 0 && (
                  <section className="friend-section">
                    <FriendRequestsCard
                      count={incoming.length}
                      names={incoming.map((request) => anonymousName(request.sender_id))}
                      avatarUrls={incoming.map((request) => generatedAvatarUrl(request.sender_id))}
                      onOpen={() => setActiveTab("requests")}
                    />
                  </section>
                )}

                {/* The radar hands over to its own result view rather than
                    sitting above one: "sweep, read the answer, sweep again" is
                    a loop, and leaving the idle card on screen underneath makes
                    the page look like it never started. Search narrows the
                    results in place — the sweep already ran, and re-running it
                    because someone typed a letter would waste a page of the
                    day's deterministic order. */}
                {matchState === "results" ? (
                  <section className="friend-section">
                    <FindMatchSection
                      state="results"
                      sweepMs={SWEEP_MS}
                      candidates={matchCandidates.filter((candidate) => matchesQuery(candidate.profile_id))}
                      busyId={busyId}
                      myCountryCode={myCountryCode}
                      onlineSet={onlineSet}
                      hasMore={matchHasMore}
                      nameOf={anonymousName}
                      isVerified={isVerified}
                      onScan={() => void runMatchScan(0)}
                      onScanAgain={() => void runMatchScan(matchPage + 1)}
                      onClose={() => {
                        setMatchState("idle");
                        setMatchCandidates([]);
                      }}
                      onAddFriend={(id) => void addFriend(id)}
                    />
                  </section>
                ) : (
                  !searching && (
                    <section className="friend-section">
                      <SectionHeader title="Find people" />
                      <FindMatchSection
                        state={matchState}
                        sweepMs={SWEEP_MS}
                        candidates={matchCandidates}
                        busyId={busyId}
                        myCountryCode={myCountryCode}
                        onlineSet={onlineSet}
                        hasMore={matchHasMore}
                        nameOf={anonymousName}
                        isVerified={isVerified}
                        onScan={() => void runMatchScan(0)}
                        onScanAgain={() => void runMatchScan(matchPage + 1)}
                        onClose={() => setMatchState("idle")}
                        onAddFriend={(id) => void addFriend(id)}
                      />
                    </section>
                  )
                )}

                <section className="friend-section">
                  <SectionHeader
                    title="People you may know"
                    count={visiblePeople.length}
                    countNoun={visiblePeople.length === 1 ? "person" : "people"}
                  />

                  <FriendList
                    isEmpty={visiblePeople.length === 0}
                    empty={
                      searching ? (
                        <NoMatches query={query.trim()} what="people" onClear={() => setQuery("")} />
                      ) : (
                        <EmptyState
                          icon={<Compass size={26} />}
                          title="No one new right now"
                          description="You have reached everyone on Whisper for now. New people show up here as they join — or bring someone yourself."
                          action={{ label: "Invite a friend", onClick: () => void invite() }}
                        />
                      )
                    }
                  >
                    {visiblePeople.map((profile) => (
                      <FriendRow
                        key={profile.id}
                        avatarUrl={generatedAvatarUrl(profile.id)}
                        name={anonymousName(profile.id)}
                        verified={isVerified(profile.id)}
                        userId={profile.id}
                        online={onlineSet.has(profile.id)}
                        subtitle={onlineSet.has(profile.id) ? <ActiveNowLabel /> : "New on Whisper"}
                        busy={busyId === profile.id}
                        actions={
                          <>
                            <button
                              type="button"
                              className="friend-ico"
                              data-primary
                              onClick={() => void addFriend(profile.id)}
                              disabled={busyId === profile.id}
                              aria-label={`Add ${anonymousName(profile.id)} as a friend`}
                            >
                              <UserPlus size={17} aria-hidden />
                            </button>
                            {menuButton({ kind: "suggested", id: profile.id }, `More options for ${anonymousName(profile.id)}`)}
                          </>
                        }
                      />
                    ))}
                  </FriendList>

                  {hasMorePeople && !searching && (
                    <button
                      type="button"
                      className="friend-more"
                      onClick={() => void showMorePeople()}
                      disabled={discoverLoading}
                    >
                      <Users size={15} aria-hidden />
                      {discoverLoading ? "Looking…" : "Show more people"}
                    </button>
                  )}
                </section>
              </>
            )}

            {/* ── Active ── */}
            {tab === "active" && (
              <section className="friend-section">
                <SectionHeader
                  title="Online right now"
                  live
                  count={visibleActive.length}
                  countNoun={visibleActive.length === 1 ? "person" : "people"}
                  action={{ label: "Find a Match", onClick: () => { setActiveTab("discover"); void runMatchScan(0); } }}
                />

                <FriendList
                  isEmpty={visibleActive.length === 0}
                  empty={
                    searching ? (
                      <NoMatches query={query.trim()} what="people" onClear={() => setQuery("")} />
                    ) : (
                      <EmptyState
                        icon={<Ghost size={26} />}
                        title="No one else is online"
                        description="Active people appear here the moment they open Whisper. Check back soon — or sweep for someone new."
                        action={{ label: "Open Find a Match", onClick: () => { setActiveTab("discover"); void runMatchScan(0); } }}
                      />
                    )
                  }
                >
                  {visibleActive.map((id) => {
                    const isFriend = friendIdSet.has(id);
                    const isPending = pendingIdSet.has(id);

                    return (
                      <FriendRow
                        key={id}
                        avatarUrl={generatedAvatarUrl(id)}
                        name={anonymousName(id)}
                        online
                        verified={isVerified(id)}
                          userId={id}
                        subtitle={<ActiveNowLabel />}
                        busy={busyId === id}
                        onPress={
                          isFriend
                            ? () => {
                                vibrate(HAPTIC.tap);
                                void startChat(id);
                              }
                            : undefined
                        }
                        pressLabel={isFriend ? `Open your chat with ${anonymousName(id)}` : undefined}
                        actions={
                          isFriend ? (
                            <>
                              {messageButton(id, `Message ${anonymousName(id)}`)}
                              {menuButton({ kind: "friend", id }, `More options for ${anonymousName(id)}`)}
                            </>
                          ) : isPending ? (
                            <>
                              <span className="friend-chip-static" data-warning>
                                <Clock size={12} aria-hidden />
                                Pending
                              </span>
                              {menuButton({ kind: "outgoing", id }, `More options for ${anonymousName(id)}`)}
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="friend-ico"
                                data-primary
                                onClick={() => void addFriend(id)}
                                disabled={busyId === id}
                                aria-label={`Add ${anonymousName(id)} as a friend`}
                              >
                                <UserPlus size={17} aria-hidden />
                              </button>
                              {menuButton({ kind: "suggested", id }, `More options for ${anonymousName(id)}`)}
                            </>
                          )
                        }
                      />
                    );
                  })}
                </FriendList>
              </section>
            )}

            {/* ── Requests ── */}
            {tab === "requests" && (
              <>
                <section className="friend-section">
                  <SectionHeader
                    title="Wants to be friends"
                    count={visibleIncoming.length}
                    countNoun={visibleIncoming.length === 1 ? "request" : "requests"}
                  />

                  <FriendList
                    isEmpty={visibleIncoming.length === 0}
                    empty={
                      searching ? (
                        <NoMatches query={query.trim()} what="requests" onClear={() => setQuery("")} />
                      ) : (
                        <EmptyState
                          icon={<UserPlus size={26} />}
                          title="No incoming requests"
                          description="When someone asks to be friends, their request lands here with the two buttons that answer it."
                          action={{ label: "Discover people", onClick: () => setActiveTab("discover") }}
                        />
                      )
                    }
                  >
                    {visibleIncoming.map((request) => {
                      const id = request.sender_id;
                      const busy = busyId === request.id;

                      return (
                        <FriendRow
                          key={request.id}
                          tone="request"
                          avatarUrl={generatedAvatarUrl(id)}
                          name={anonymousName(id)}
                          online={onlineSet.has(id)}
                          verified={isVerified(id)}
                          userId={id}
                          subtitle="Wants to be friends"
                          busy={busy}
                          actions={
                            <>
                              <button
                                type="button"
                                className="friend-ico"
                                data-primary
                                onClick={() => void acceptRequest(request.id)}
                                disabled={busy}
                                aria-label={`Accept request from ${anonymousName(id)}`}
                              >
                                <Check size={17} aria-hidden />
                              </button>
                              <button
                                type="button"
                                className="friend-ico"
                                onClick={() => void declineRequest(request.id)}
                                disabled={busy}
                                aria-label={`Decline request from ${anonymousName(id)}`}
                              >
                                <X size={17} aria-hidden />
                              </button>
                              {menuButton({ kind: "incoming", id, requestId: request.id }, `More options for ${anonymousName(id)}`)}
                            </>
                          }
                        />
                      );
                    })}
                  </FriendList>
                </section>

                <section className="friend-section">
                  <SectionHeader
                    title="You asked"
                    count={visibleOutgoing.length}
                    countNoun={visibleOutgoing.length === 1 ? "request" : "requests"}
                  />

                  <FriendList
                    isEmpty={visibleOutgoing.length === 0}
                    empty={
                      searching ? (
                        <NoMatches query={query.trim()} what="sent requests" onClear={() => setQuery("")} />
                      ) : (
                        <EmptyState
                          icon={<Clock size={26} />}
                          title="No sent requests"
                          description="Requests you send stay here until they are answered, so you can always cancel one."
                          action={{ label: "Discover people", onClick: () => setActiveTab("discover") }}
                        />
                      )
                    }
                  >
                    {visibleOutgoing.map((request) => {
                      const id = request.receiver_id;
                      const busy = busyId === request.id;

                      return (
                        <FriendRow
                          key={request.id}
                          avatarUrl={generatedAvatarUrl(id)}
                          name={anonymousName(id)}
                          online={onlineSet.has(id)}
                          verified={isVerified(id)}
                          userId={id}
                          subtitle="Waiting for an answer"
                          meta={
                            <>
                              <span className="friend-chip-static" data-warning>
                                <Clock size={12} aria-hidden />
                                Pending
                              </span>
                              <span className="friend-chip-static">Sent {shortDate(request.created_at)}</span>
                            </>
                          }
                          busy={busy}
                          actions={
                            <>
                              <button
                                type="button"
                                className="friend-ico"
                                onClick={() => void openPendingThread(id)}
                                disabled={busy}
                                aria-label={`Message ${anonymousName(id)}`}
                              >
                                <MessageCircle size={17} aria-hidden />
                              </button>
                              {menuButton({ kind: "outgoing", id, requestId: request.id }, `More options for ${anonymousName(id)}`)}
                            </>
                          }
                        />
                      );
                    })}
                  </FriendList>
                </section>
              </>
            )}

            {/* ── Friends ── */}
            {tab === "friends" && (
              <section className="friend-section">
                <SectionHeader
                  title="All friends"
                  count={visibleFriends.length}
                  countNoun={visibleFriends.length === 1 ? "friend" : "friends"}
                  action={
                    friends.length > 0
                      ? { label: manageMode ? "Done" : "Manage", onClick: () => { vibrate(HAPTIC.select); setManageMode((current) => !current); } }
                      : undefined
                  }
                />

                {/* Sorting is a first-class control here, not a hidden menu: "who
                    is online" and "who did I add last" are genuinely different
                    questions, and the answer to the first one changes minute to
                    minute. */}
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  {([
                    { value: "online", label: "Online first" },
                    { value: "recent", label: "Recently added" },
                    { value: "name", label: "A–Z" },
                  ] as { value: FriendSort; label: string }[]).map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      className="friend-chip"
                      data-active={sort === option.value || undefined}
                      onClick={() => { vibrate(HAPTIC.select); setSort(option.value); }}
                      aria-pressed={sort === option.value}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>

                {manageMode && (
                  <p className="mb-2 px-1 text-xs" style={{ color: "var(--theme-text-muted)" }}>
                    Removing someone ends the friendship on both sides. Your chat history stays.
                  </p>
                )}

                <FriendList
                  isEmpty={visibleFriends.length === 0}
                  empty={
                    searching ? (
                      <NoMatches query={query.trim()} what="friends" onClear={() => setQuery("")} />
                    ) : (
                      <EmptyState
                        icon={<Users size={26} />}
                        title="No friends yet"
                        description="Add someone from Discover and you can chat privately, without either of you giving up a name."
                        action={{ label: "Open Discover", onClick: () => setActiveTab("discover") }}
                      />
                    )
                  }
                >
                  {visibleFriends.map((friend) => {
                    const id = friend.friend_id;
                    const online = onlineSet.has(id);

                    return (
                      <FriendRow
                        key={friend.id}
                        avatarUrl={generatedAvatarUrl(id)}
                        name={anonymousName(id)}
                        online={online}
                        verified={isVerified(id)}
                          userId={id}
                        subtitle={online ? <ActiveNowLabel /> : friendsSince(friend.created_at)}
                        onPress={
                          manageMode
                            ? undefined
                            : () => {
                                vibrate(HAPTIC.tap);
                                void startChat(id);
                              }
                        }
                        pressLabel={`Open your chat with ${anonymousName(id)}`}
                        meta={
                          online ? (
                            <span className="friend-chip-static">{friendsSince(friend.created_at)}</span>
                          ) : null
                        }
                        busy={busyId === id}
                        actions={
                          manageMode ? (
                            <button
                              type="button"
                              className="friend-chip"
                              style={{ color: "var(--theme-error)", borderColor: "color-mix(in srgb, var(--theme-error) 34%, transparent)" }}
                              onClick={() => { vibrate(HAPTIC.warning); setConfirmRemove({ kind: "friend", id }); }}
                              disabled={busyId === id}
                            >
                              <UserMinus size={13} aria-hidden />
                              Remove
                            </button>
                          ) : (
                            <>
                              {messageButton(id, `Message ${anonymousName(id)}`)}
                              {menuButton({ kind: "friend", id }, `More options for ${anonymousName(id)}`)}
                            </>
                          )
                        }
                      />
                    );
                  })}
                </FriendList>
              </section>
            )}
          </>
        )}
      </div>

      <FriendActionSheet
        open={Boolean(menuTarget) && Boolean(menuPerson)}
        onClose={() => setMenuTarget(null)}
        name={menuPerson?.name ?? ""}
        subtitle={menuPerson?.subtitle ?? ""}
        avatarUrl={menuPerson?.avatarUrl ?? generatedAvatarUrl("whisper")}
        online={menuPerson?.online ?? false}
        verified={menuPerson?.verified ?? false}
        userId={menuTarget?.id}
        actions={sheetActions()}
      />

      {confirmRemove && (
        <ConfirmDialog
          open
          title={`Remove ${anonymousName(confirmRemove.id)}?`}
          description="You'll both drop off each other's friends list. Your chat history stays where it is, and either of you can send a new request later."
          confirmLabel="Remove friend"
          onConfirm={() => { const target = confirmRemove; setConfirmRemove(null); void removeFriend(target.id); }}
          onCancel={() => setConfirmRemove(null)}
          loading={busyId === confirmRemove.id}
        />
      )}

      {confirmBlock && (
        <ConfirmDialog
          open
          title={`Block ${anonymousName(confirmBlock.id)}?`}
          description="They won't be able to message you, call you, or send another friend request. Your friendship is paused, not ended — it stays saved and comes back the moment you unblock them from your blocked list."
          confirmLabel="Block"
          onConfirm={() => { const target = confirmBlock; setConfirmBlock(null); void blockPerson(target.id); }}
          onCancel={() => setConfirmBlock(null)}
          loading={busyId === confirmBlock.id}
        />
      )}

      <BottomNavigation />
    </main>
  );
}

export default function FriendsPage() {
  return (
    <Suspense fallback={<FriendsGateSkeleton />}>
      <FriendsPageContent />
    </Suspense>
  );
}
