import { borderlessPopupStyle } from "@/lib/popupChrome";
import { MotionPresence } from "@/components/SpringModal";
import { ProfileSurface } from "@/components/profile/ProfileSurface";
import { LucideIcon } from "@/components/icons/Lucide";
import { createProfileSyncGate, mediaPrefetchUrls, mergeProfileRecord, profileListRows, profileSyncKey } from "@/lib/profileListRows";
import { withOperationDeadline } from "../../../shared/operationDeadline";
import { createRemovalLedger, subtreeIds } from "../../../shared/optimisticRemoval";
import CoinChestIllustration from "@/components/profile/CoinChestIllustration";
import { ProfileWalletCard } from "@/components/profile/ProfileWalletCard";
import { useFeedImpressionTracker } from "@/lib/useFeedImpressions";
import { publicFeedPhotoUrl } from "@/lib/feed";
import { scheduleUiWork } from "@/lib/uiWork";
import { subscribePostgres } from "@/lib/realtimeDispatch";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { Image as ExpoImage } from "expo-image";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { router, useFocusEffect } from "expo-router";
import { fetchWallet } from "@/lib/coins";
import type { Wallet } from "@/lib/types";
import * as Clipboard from "expo-clipboard";
import * as ImagePicker from "expo-image-picker";
import { BlurView } from "@/lib/safeBlur";
import { BLUR_METHOD } from "@/lib/blur";
import { LinearGradient } from "expo-linear-gradient";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Alert, AppState, RefreshControl, Share, StyleSheet, Text, View, ScrollView } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { CoverBanner } from "@/components/profile/CoverBanner";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { useVerified } from "@/lib/verified";
import { StatRow, type ProfileStat } from "@/components/profile/StatRow";
import {
  MediaCell,
  PROFILE_TABS,
  ProfilePostRow,
  ProfileTabBar,
  type ProfileTabKey,
} from "@/components/profile/ProfileTabBar";
import { Avatar } from "@/components/Avatar";
import { Field } from "@/components/Input";
import { IconButton, GradientButton } from "@/components/GradientButton";
import { BackButton } from "@/components/ui/BackButton";
import { EmptyState, LoadingScreen, Screen, SkeletonRow } from "@/components/Screen";
import { ConfirmSheet, Sheet, SheetRow } from "@/components/Sheet";
import {
  LazyAccountOptionsSheet,
  LazyVerificationSheet,
  preloadAccountOptionsSheet,
  preloadVerificationSheet,
} from "@/components/lazySheets";
import { prefetchRouteOnPressIn } from "@/lib/routePrefetch";
import { FeedRepostMenu } from "@/components/feed/FeedRepostMenu";
import { FeedInteractionsSheet } from "@/components/feed/FeedInteractionsSheet";
import { formatVerifiedUntil, fetchMyVerificationStatus, type VerificationStatus } from "@/lib/verification";
import { accountSnapshotFor, patchAccountProfile, setAccountBalance, setAccountVerification } from "@/lib/account";
import { shouldRevalidate } from "@/lib/freshness";
import {
  apiBase,
  fetchMyPosts,
  readCachedMyPosts,
  fetchPost,
  fetchRepostStates,
  fetchSavedPosts,
  isCreatorPost,
  toggleLike as writeLike,
  toggleRepost,
  toggleSave,
  areSavesAvailable,
  type SavedPost,
} from "@/lib/feed";
import { submitUserReport, USER_REPORT_REASONS, type UserReportReason } from "@/lib/reports";
import { blockUser, fetchBlockedIds, unblockUser } from "@/lib/blocks";
import { startChatWithFriend, openPendingThread } from "@/lib/friends";
import { fetchProfileByUsername, fetchRelatedUserIds, sendFriendRequest } from "@/lib/friends";
import {
  loadProfilePins,
  pinLimitMessage,
  pinPost,
  unpinPost,
  type ProfilePins,
} from "@/lib/profilePins";
import {
  MAX_PROFILE_PINS,
  PIN_DETAIL,
  PIN_MARKER,
  applyPins,
  canPinPost,
  pinMenuLabel,
  pinRefusal,
  pinRefusalMessage,
} from "@/lib/pinCore";
import { vibrate } from "@/lib/haptics";
import { anonNameFor, useAnonName, ensureAnonNames, subscribeAnonNames, anonNamesVersion } from "@/lib/identity";
import { fetchProfileMetrics, fetchProfileLikeSnapshots } from "@/lib/profileMetrics";
import { useReconnect } from "@/lib/net";
import { renderableFeedRows } from "@/lib/feedRows";
import {
  BIO_LIMIT,
  USERNAME_MAX,
  fetchProfile,
  invalidateIdentity,
  isUsernameTaken,
  peekProfileCache,
  readCachedProfile,
  sanitizeUsername,
  saveProfile,
  validateUsername,
  whisperLink,
  whisperLinkLabel,
} from "@/lib/profile";
import { ROUTES } from "@/constants/routes";
import { useSession } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import { FrostPanel } from "@/components/glass/FrostPanel";
import { COLORS, GLASS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, TAB_BAR_SPACE, useStyles, withAlpha } from "@/lib/theme";
import { openTab } from "@/lib/navigationActions";
import { useToast } from "@/lib/toast";
import { saveAvatarUrl, uploadAvatar } from "@/lib/uploads";
import type { FeedPost, Profile } from "@/lib/types";
import { Spinner } from "@/components/Spinner";
import { PublicFeedSkeleton, PublicProfileSkeleton } from "@/components/skeleton/presets";

/**
 * The profile — redesigned as a Twitter/X + Threads hybrid:
 *
 *   cover banner → overlapping avatar → name / handle / bio → stats row →
 *   verified row → action buttons → whisper link → tab bar → content grid
 *
 * It is one component with two modes, and both modes are existing routes:
 *
 *   own    no props — the Profile tab. Editing (name, bio), the avatar upload
 *          through Cloudinary, the link card, the coin-store destination, the
 *          profile AI shortcut and the per-post menu (open / share / delete) all survive from the
 *          old screen; the long account list moves into AccountOptionsSheet
 *          behind the "⋯" button.
 *   user   `userId` or `username` — the /u route (reached from threads, chats,
 *          friends and notifications). Read-only on purpose: send-anonymous-
 *          whisper on the gradient, add-friend bell, and the report/block/
 *          copy/share sheet behind "⋯", exactly the old screen's actions.
 *
 * WHERE THE BRIEF MET THE SCHEMA, recorded so nobody "fixes" this later:
 *
 *   Followers/Following → the database has one social graph, the mutual
 *     `friends` table. The stats row shows Friends (real rows) rather than
 *     inventing two follow counts that would always be identical, and taps
 *     through to the existing Friends screen. Reactions are real rows in
 *     `public_feed_likes` on the user's posts; Views are `view_count` sums.
 *   Verified badge → `profiles.is_verified` is server-writable only; clients
 *     read `my_verification_status()` (own) and `profile_is_verified_by_
 *     username()` (others). Badge and expiry copy come from those RPCs.
 *   Verified badge → application is free via VerificationSheet; review is
 *     gated on membership eligibility and granted manually after approval.
 *   AnalyticsScreen → /analytics, the native engagement dashboard.
 *
 * The profile uses the shared app canvas rather than a separate opaque backdrop,
 * so its web-parity ambient gradient remains visible behind the glass surfaces.
 * Zero database schema changes; every query reads existing tables/RPCs.
 */

const EMPTY_STATS: ProfileStats = { whispers: null, friends: null, reactions: null, views: null };

/** Invalid cached data is not a reason to crash the whole profile. */
function safeProfile(value: Profile | null, expectedId: string): Profile | null {
  if (!value || typeof value !== "object" || value.id !== expectedId || !expectedId) return null;
  const text = (field: unknown) => typeof field === "string" ? field : null;
  return {
    ...value,
    username: text(value.username),
    display_name: text(value.display_name),
    bio: text(value.bio),
    avatar_url: text(value.avatar_url),
    anon_name: text(value.anon_name),
  };
}

/** Mount a sheet on its first open, then retain it for its close animation. */
function useOpenedOnce(open: boolean): boolean {
  const opened = useRef(false);
  if (open) opened.current = true;
  return opened.current;
}

type ProfileStats = {
  whispers: number | null;
  friends: number | null;
  reactions: number | null;
  views: number | null;
};

type TabRow = {
  key: string;
  post: FeedPost;
  header?: string | null;
  headerIcon?: keyof typeof Ionicons.glyphMap;
  uri?: string | null;
  fallbackUri?: string;
  /** The post's image_preview, painted as the media cell's placeholder. */
  preview?: string | null;
  /** This is the whisper that opens the profile. */
  pinned?: boolean;
  mediaCells?: TabRow[];
};

export type ProfileScreenProps = {
  verificationRequest?: string;
  /** Other-user mode: the profile id (the /u route's `userId` param). */
  userId?: string;
  /** Other-user mode: resolve by @username instead (the /u `username` param). */
  username?: string;
  /** Opens the normal direct-message thread after the profile resolves. */
  openChat?: boolean;
};

export default function ProfileScreen({ userId: subjectIdProp, username: usernameParam, openChat = false, verificationRequest }: ProfileScreenProps) {
  const styles = useStyles(makeProfileStyles);
  const trackVisiblePosts = useFeedImpressionTracker((item) => item?.post?.id ?? null);
  const trackVisible = useCallback((event: Parameters<typeof trackVisiblePosts>[0]) => {
    trackVisiblePosts({ ...event, viewableItems: event.viewableItems.flatMap(token =>
      token.item?.mediaCells ? token.item.mediaCells.map((item: TabRow) => ({ ...token, key: item.key, item })) : [token]
    ) });
  }, [trackVisiblePosts]);
  const viewabilityConfig = useRef({ viewAreaCoveragePercentThreshold: 5, minimumViewTime: 0 }).current;
  const { userId: viewerId, session, loading: sessionLoading } = useSession();
  const { showToast } = useToast();
  const insets = useSafeAreaInsets();

  const mode: "own" | "user" = subjectIdProp || usernameParam ? "user" : "own";
  const profileScope = JSON.stringify([mode, subjectIdProp ?? null, usernameParam ?? null, viewerId ?? null]);
  const profileScopeRef = useRef(profileScope);
  profileScopeRef.current = profileScope;
  const previousScopeRef = useRef(profileScope);
  const loadedScopeRef = useRef(profileScope);
  /* One silent auto-retry is allowed per scope before the error screen (see
     the effect below); a new subject starts with a fresh allowance. */
  const autoRetryRef = useRef(false);
  const profileLoadRequest = useRef(0);
  const profileFocused = useRef(false);
  const anonymousOther = mode === "user";

  const [subjectId, setSubjectId] = useState("");
  const [profile, setProfile] = useState<Profile | null>(() => {
    if (mode === "own") return viewerId ? safeProfile(accountSnapshotFor(viewerId).profile, viewerId) : null;
    return subjectIdProp ? safeProfile(peekProfileCache(subjectIdProp), subjectIdProp) : null;
  });
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const removals = useMemo(() => createRemovalLedger<FeedPost>(), [profileScope]);
  const [posts, setRawRows] = useState<FeedPost[]>([]);
  const setPosts = useCallback((action: FeedPost[] | ((rows: FeedPost[]) => FeedPost[])) => {
    setRawRows(current => removals.filter(typeof action === "function" ? action(current) : action));
  }, [removals]);
  const [postsPending, setPostsPending] = useState(true);
  const [postsUnavailable, setPostsUnavailable] = useState(false);
  const [stats, setStats] = useState<ProfileStats>(EMPTY_STATS);
  const statsRequest = useRef(0);
  const [verification, setVerification] = useState<VerificationStatus | null>(null);
  /* The badge is read from the one shared store, never from a per-screen
     fetch that starts at `false`. Opening a profile from a chat header that
     already showed the tick used to drop it for a round trip; and this screen
     asked a *different* function (`profile_is_verified_by_username`) than the
     inbox, so the two could disagree. Both are server-rendered from the same
     row and live expiry — the store is what makes them one answer. */
  const otherVerified = useVerified(mode === "user" ? subjectIdProp || subjectId || null : null);
  const selfVerified = useVerified(mode === "own" ? viewerId : null);
  /* The viewer's own badge, in both modes: pinning is a verified privilege,
     and the menu must hide the row for everyone the server would refuse. */
  const viewerVerified = useVerified(viewerId);
  const [replyParents, setReplyParents] = useState<Record<string, string>>({});
  const [savedRows, setSavedRows] = useState<SavedPost[]>([]);
  const [savedUnavailable, setSavedUnavailable] = useState(false);
  /* Saved loads independently of the timeline: until its first answer lands
     the Saved tab is pending, not empty — a false "No saved yet" flash on a
     fast tap is worse than a skeleton. */
  const [savedPending, setSavedPending] = useState(true);
  const [activeTab, setActiveTab] = useState<ProfileTabKey>("whispers");
  /* Per-tab scroll memory: one list serves every tab, so each tab's offset is
     recorded as it scrolls and restored (unanimated) on switch-back. */
  const listRef = useRef<FlashListRef<TabRow>>(null);
  const activeTabRef = useRef<ProfileTabKey>("whispers");
  const tabScrollOffsets = useRef<Partial<Record<ProfileTabKey, number>>>({});
  const pendingScrollRestore = useRef<number | null>(null);
  const suppressScrollRecord = useRef(false);
  /* Engagement sync dedupe: one like sync and one repost/save sync per exact
     id-set per TTL, so switch-back paints from state instead of refetching. */
  const likeSyncGate = useRef(createProfileSyncGate());
  const engagementSyncGate = useRef(createProfileSyncGate());
  /* Media-grid thumbnails already warmed this scope, so idle + press-in
     prefetch never ask the image pipeline for the same URL twice. */
  const prefetchedMediaUrls = useRef(new Set<string>());
  const [loading, setLoading] = useState(() => !profile);
  const [loadFailed, setLoadFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [bioExpanded, setBioExpanded] = useState(false);

  /* Own-profile edit sheet — the web's Edit profile modal, field for field:
     display name, username and bio on `profiles`, plus the avatar through the
     same Cloudinary upload. The username is editable here (it used to point at
     the website), with the web's own rules: 3–24 of [a-z0-9_.], live duplicate
     detection, and the link preview under the field. */
  const [editing, setEditing] = useState(false);
  const [displayName, setDisplayName] = useState("");
  /* The header's wallet chip — the coin balance moved here when Coins left
     the dock. `null` is "nothing to show yet": the chip renders once a number
     (cached or live) exists, so it never flashes a zero. */
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [username, setUsername] = useState("");
  const [bio, setBio] = useState("");
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  /* Sheets. */
  const [accountSheet, setAccountSheet] = useState(false);
  const [verificationSheet, setVerificationSheet] = useState(false);
  useEffect(() => { if (verificationRequest && mode === "own") setVerificationSheet(true); }, [verificationRequest, mode]);
  const [menuPost, setMenuPost] = useState<FeedPost | null>(null);
  const [repostMenu,setRepostMenu] = useState<{post:FeedPost;open:boolean;scope:string}|null>(null);
  const [interactionPost,setInteractionPost] = useState<{post:FeedPost;scope:string}|null>(null);
  const pendingReposts=useRef(new Set<string>());
  const pendingSaves = useRef(new Set<string>());
  const [deleteTarget, setDeleteTarget] = useState<FeedPost | null>(null);
  const [deleting, setDeleting] = useState(false);
  /* The pinned whisper: whose it is (`pin.postId`), whether this deployment can
     pin at all (`pin.available` — false once a read shows no `profile_pins`), and
     the row fetched when the pin is older than the newest forty posts. */
  const [pins, setPins] = useState<ProfilePins>({ postIds: [], available: true });
  const [pinnedExtras, setPinnedExtras] = useState<FeedPost[]>([]);
  const [pinBusy, setPinBusy] = useState(false);
  /* Viewer state per visible row, hydrated from real rows once per page —
     likes, reposts and saves the server already knows about. Absent entries
     read as false / zero, never as invented numbers. */
  const [likedMap, setLikedMap] = useState<Record<string, boolean>>({});
  const [likeCountMap, setLikeCountMap] = useState<Record<string, number>>({});
  const pendingLikes = useRef(new Set<string>());
  const likeRevisions = useRef<Record<string, number>>({});
  const likeRequests = useRef<Record<string, number>>({});
  const likeSyncRef = useRef<(ids: string[], force?: boolean) => void | Promise<void>>(() => {});
  const [repostedMap, setRepostedMap] = useState<Record<string, boolean>>({});
  const [repostCounts, setRepostCounts] = useState<Record<string, number>>({});
  const [savedMap, setSavedMap] = useState<Record<string, boolean>>({});
  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({});
  const [optionsSheet, setOptionsSheet] = useState(false);
  const [reportSheet, setReportSheet] = useState(false);
  const [reportBusy, setReportBusy] = useState(false);

  /* The add-friend bell (other-user mode): none → pending → friends, the
     three states the friend_requests flow can actually be in. */
  const [friendState, setFriendState] = useState<"none" | "pending" | "friends" | null>(null);

  /* The glass send pop-up and the block state that gates it. A block pauses
     the pair (202609190003): while mine stands, the CTA wears "Blocked" and
     the pop-up opens on its blocked face, with the unblock one tap inside. */
  const [chatBusy, setChatBusy] = useState(false);
  const chatInFlight = useRef<string | null>(null);
  const [blockedByMe, setBlockedByMe] = useState(false);
  const [blockBusy, setBlockBusy] = useState(false);

  const accountSheetMounted = useOpenedOnce(accountSheet);
  const verificationSheetMounted = useOpenedOnce(verificationSheet);
  const deleteSheetMounted = useOpenedOnce(Boolean(deleteTarget));
  const editSheetMounted = useOpenedOnce(editing);
  const optionsSheetMounted = useOpenedOnce(optionsSheet);
  const reportSheetMounted = useOpenedOnce(reportSheet);
  const postMenuMounted = useOpenedOnce(Boolean(menuPost));

  const resolvedId = mode === "own" ? viewerId ?? "" : subjectIdProp || subjectId;
  const isSelfView = Boolean(viewerId) && viewerId === resolvedId;
  const fallbackName = useAnonName(resolvedId || undefined);
  useEffect(() => {
    // Never reuse another profile's numbers while a new subject is loading.
    statsRequest.current++;
    setStats(EMPTY_STATS);
    setLikedMap({});
    setLikeCountMap({});
  }, [resolvedId]);
  useEffect(() => {
    if (previousScopeRef.current === profileScope) return;
    previousScopeRef.current = profileScope;
    setSubjectId("");
    setProfile(null);
    setPosts([]);
    setPostsPending(true);
    setPostsUnavailable(false);
    statsRequest.current++;
    setStats(EMPTY_STATS);
    pendingLikes.current.clear();
    setPins({ postIds: [], available: true });
    setPinnedExtras([]);
    setLikedMap({});
    setLikeCountMap({});
    setRepostedMap({});
    setRepostMenu(null); setInteractionPost(null); pendingReposts.current.clear();
    setRepostCounts({});
    setSavedMap({});
    setSavedRows([]);
    setSavedUnavailable(false);
    setSavedPending(true);
    pendingSaves.current.clear();
    likeSyncGate.current.clear();
    engagementSyncGate.current.clear();
    prefetchedMediaUrls.current.clear();
    tabScrollOffsets.current = {};
    pendingScrollRestore.current = null;
    suppressScrollRecord.current = false;
    activeTabRef.current = "whispers";
    setActiveTab("whispers");
    setFriendState(null);
    setBlockedByMe(false);
    setChatBusy(false);
    setWallet(null);
    autoRetryRef.current = false;
    setLoadFailed(false);
    setLoading(true);
  }, [profileScope]);
  /* ------------------------------------------------------------------ */
  /* Data                                                               */
  /* ------------------------------------------------------------------ */

  const loadStats = useCallback(async (id: string, _loadedPosts: FeedPost[]) => {
    const request = ++statsRequest.current;
    const scope = profileScopeRef.current;
    try {
      const next = await fetchProfileMetrics(id, viewerId);
      if (scope !== profileScopeRef.current || request !== statsRequest.current) return;
      // An unavailable query is unknown, not a zero or a reason to erase a
      // previously verified count. Each metric reconciles independently.
      setStats((current) => {
        const merged = {
          whispers: next.whispers ?? current.whispers,
          friends: next.friends ?? current.friends,
          reactions: next.reactions ?? current.reactions,
          views: next.views ?? current.views,
        };
        /* Identity bail-out: unchanged numbers must not re-render the header. */
        return merged.whispers === current.whispers && merged.friends === current.friends &&
          merged.reactions === current.reactions && merged.views === current.views ? current : merged;
      });
    } catch (error) {
      console.warn("[profile] stats sync failed:", error);
    }
  }, [viewerId]);

  const loadVerification = useCallback(async () => {
    /* Server-computed, and recomputed against the clock: verified + live
       expiry + the full application history, from the definer RPC the web
       app reads. `null` means the state could not be established, which the
       UI treats as "not verified" — never as "verified" and never as a
       reason to hide the way to apply. */
    const scope = profileScopeRef.current;
    const status = await fetchMyVerificationStatus();
    if (scope !== profileScopeRef.current) return;
    setVerification(status);
    /* THE OTHER SURFACES' ONE CHANCE TO BE RIGHT.
       The drawer, the feed hero and the home window read the shared account
       store. A confirmed change here (an approval landing, an expiry passing)
       is broadcast once, so every badge changes together instead of each
       surface waiting for its own refresh. A `null` status is "unknown" and
       deliberately writes nothing. */
    if (status && viewerId) setAccountVerification(viewerId, status.verified);
  }, [viewerId]);

  const loadFriendState = useCallback(async (viewer: string, subject: string) => {
    const scope = profileScopeRef.current;
    try {
      const related = await fetchRelatedUserIds(viewer);
      if (scope !== profileScopeRef.current) return;
      setFriendState(
        related.friendIds.has(subject) ? "friends" : related.pendingIds.has(subject) ? "pending" : "none"
      );
    } catch {
      if (scope === profileScopeRef.current) setFriendState(null);
    }
  }, []);

  const loadBlockedState = useCallback(async (viewer: string, subject: string) => {
    const scope = profileScopeRef.current;
    try {
      const ids = await fetchBlockedIds(viewer);
      if (scope === profileScopeRef.current) setBlockedByMe(ids.has(subject));
    } catch {
      // Preserve the known block state; this optional refresh must not reject.
    }
  }, []);

  const loadSaved = useCallback(async () => {
    const scope = profileScopeRef.current;
    setSavedPending(true);
    try {
      const page = await fetchSavedPosts(0, 30);
      if (scope !== profileScopeRef.current) return;
      if (page.mode === "unavailable") {
        setSavedUnavailable(true);
        setSavedRows([]);
        return;
      }
      setSavedUnavailable(false);
      setSavedRows(renderableFeedRows(page.rows));
    } catch {
      if (scope === profileScopeRef.current) {
        setSavedUnavailable(true);
        setSavedRows([]);
      }
    } finally {
      if (scope === profileScopeRef.current) setSavedPending(false);
    }
  }, []);

  /* Whose whisper opens this profile. `loadProfilePin` never throws, and a
     missing `profile_pins` comes back as `available: false`, which is what hides
     the pin option instead of offering one that would fail when tapped. */
  const loadPin = useCallback(async (id: string) => {
    const scope = profileScopeRef.current;
    try {
      const next = await loadProfilePins(id);
      if (scope === profileScopeRef.current) {
        /* Identity bail-out: the same pins must not rebuild every tab row. */
        setPins((current) =>
          current.available === next.available &&
          current.postIds.length === next.postIds.length &&
          current.postIds.every((postId, index) => postId === next.postIds[index])
            ? current
            : next
        );
      }
      return next;
    } catch {
      // A transport rejection is not proof that the user's pins disappeared.
      return null;
    }
  }, []);

  /* LIVE ANALYTICS, WEB PARITY (2026-10-27). The web profile streams counts
     while it is open; this screen fetched them once per load, so views,
     likes, replies and reposts — and the subject's own new whispers — only
     appeared after a pull-to-refresh. Same tables the feed's engagement hook
     watches: the subject's post rows (view/reply/like totals ride on them)
     and the like/repost joins, applied only to posts this screen shows. */
  const postsRef = useRef<FeedPost[]>([]);
  postsRef.current = posts;
  const livePostIds = useMemo(() => posts.map(post => post.id).sort().join(","), [posts]);
  const loadRef = useRef<() => Promise<void>>(async () => {});
  useFocusEffect(useCallback(() => {
    const subjectId = profile?.id ?? resolvedId ?? subjectIdProp ?? null;
    if (!subjectId) return undefined;
    const visibleIds = () => new Set(postsRef.current.map((post) => post.id));
    let reloadTimer: ReturnType<typeof setTimeout> | null = null;
    let statsTimer: ReturnType<typeof setTimeout> | null = null;
    let deferred: ReturnType<typeof scheduleUiWork> | null = null;
    let active = true;
    const deferReload = () => { deferred?.cancel(); deferred = scheduleUiWork(() => { if (active) void loadRef.current(); }); };
    const pendingLikes = new Set<string>();
    let likesTimer: ReturnType<typeof setTimeout> | null = null;
    let likesWork: ReturnType<typeof scheduleUiWork> | null = null;
    let likesBusy = false;
    const scheduleLikes = (id?: string) => {
      if (id) pendingLikes.add(id);
      if (!active || likesTimer || likesBusy || !pendingLikes.size) return;
      likesTimer = setTimeout(() => {
        likesTimer = null;
        likesWork = scheduleUiWork(() => {
          if (!active || likesBusy) return;
          const ids = [...pendingLikes]; pendingLikes.clear(); likesBusy = true;
          void Promise.resolve(likeSyncRef.current(ids, true)).finally(() => { likesBusy = false; if (active) scheduleLikes(); });
        });
      }, 200);
    };
    const scheduleStats = () => {
      if (statsTimer) return;
      statsTimer = setTimeout(() => {
        statsTimer = null;
        if (active) void loadStats(subjectId, postsRef.current);
      }, 1200);
    };
    const scheduleReload = () => {
      if (reloadTimer) return;
      /* Debounced: a burst of inserts must not stampede the profile fetch. */
      reloadTimer = setTimeout(() => {
        reloadTimer = null;
        deferReload();
      }, 400);
    };
    const stops = [
      subscribePostgres(
        { table: "public_feed_posts", filter: `author_id=eq.${subjectId}` },
        (payload) => {
          if (!active) return;
          if (payload.eventType === "INSERT") {
            scheduleReload();
            return;
          }
          if (payload.eventType === "DELETE") {
            const id = (payload.old as { id?: string } | null)?.id;
            if (id) { removals.remote(id); setPosts((current) => current.filter((post) => post.id !== id)); }
            scheduleReload();
            return;
          }
          const row = payload.new as unknown as FeedPost | null;
          if (!row?.id) return;
          const previous = postsRef.current.find(post => post.id === row.id);
          if (previous && row.like_count != null && row.like_count !== previous.like_count) scheduleStats();
          setPosts((current) =>
            current.map((post) =>
              post.id === row.id
                ? {
                    ...post,
                    view_count: row.view_count ?? post.view_count,
                    reply_count: row.reply_count ?? post.reply_count,
                    like_count: row.like_count ?? post.like_count,
                  }
                : post,
            ),
          );
        },
      ),
      subscribePostgres(
        { table: "public_feed_likes", filter: livePostIds ? `post_id=in.(${livePostIds})` : "post_id=eq.00000000-0000-0000-0000-000000000000" },
        (payload) => {
          if (!active) return;
          const row = (payload.eventType === "DELETE" ? payload.old : payload.new) as
            | { post_id?: string; user_id?: string }
            | null;
          const postId = row?.post_id;
          if (!postId || !visibleIds().has(postId)) return;
          // Read absolute counts: post updates and like events may both arrive,
          // and incrementing for each delivery double-counts or loses deletes.
          scheduleLikes(postId);
        },
      ),
      subscribePostgres(
        { table: "public_feed_reposts", filter: livePostIds ? `post_id=in.(${livePostIds})` : "post_id=eq.00000000-0000-0000-0000-000000000000" },
        (payload) => {
          if (!active) return;
          const row = (payload.eventType === "DELETE" ? payload.old : payload.new) as
            | { post_id?: string; user_id?: string }
            | null;
          const postId = row?.post_id;
          if (!postId || !visibleIds().has(postId)) return;
          if (row?.user_id && row.user_id === viewerId) return;
          const delta = payload.eventType === "INSERT" ? 1 : payload.eventType === "DELETE" ? -1 : 0;
          if (!delta) return;
          setRepostCounts((current) =>
            postId in current
              ? { ...current, [postId]: Math.max(0, (current[postId] ?? 0) + delta) }
              : current,
          );
        },
      ),
    ];
    return () => {
      active = false;
      deferred?.cancel();
      likesWork?.cancel();
      if (likesTimer) clearTimeout(likesTimer);
      if (reloadTimer) clearTimeout(reloadTimer);
      if (statsTimer) clearTimeout(statsTimer);
      for (const stop of stops) stop();
    };
  }, [profile?.id, resolvedId, subjectIdProp, viewerId, loadStats, livePostIds, removals]));

  const load = useCallback(async () => {
    const request = ++profileLoadRequest.current;
    const stillCurrent = () => profileScopeRef.current === profileScope && profileLoadRequest.current === request;
    // Posts and the profile header settle independently. A slow profile query
    // must not keep an already-returned timeline behind a spinner (or vice versa).
    const startPosts = async (id: string) => {
      /* WhatsApp's profile paints from disk first. Hydrating the last page
         before the request means an offline open still reads whispers,
         replies and media; the network read only reconciles what is shown. */
      if (viewerId === id) {
        const cached = await readCachedMyPosts(id, 40).catch(() => null);
        if (!stillCurrent()) return;
        if (cached?.length) {
          setPosts(renderableFeedRows(cached));
          likeSyncRef.current(cached.map((post) => post.id));
          void ensureAnonNames(cached.map((post) => post.author_id));
          setPostsPending(false);
        }
      }
      try {
        const rawMine = viewerId === id ? await fetchMyPosts(id, 40) : [];
        if (!stillCurrent()) return;
        const mine = renderableFeedRows(rawMine);
        setPosts(mine);
        likeSyncRef.current(mine.map((post) => post.id), true);
        void ensureAnonNames(mine.map((post) => post.author_id));
        setPostsUnavailable(false);
        setPostsPending(false);
      } catch {
        if (!stillCurrent()) return;
        setPostsUnavailable(true);
        setPostsPending(false);
      }
    };
    try {
      if (mode === "own") {
        if (!viewerId) {
          if (!sessionLoading && stillCurrent()) {
            loadedScopeRef.current = profileScope;
            setLoadFailed(true);
          }
          return;
        }

        // Reuse the already-hydrated, owner-scoped account snapshot while the
        // independent profile and post reads reconcile in the background.
        const cachedRow = safeProfile(accountSnapshotFor(viewerId).profile, viewerId);
        if (cachedRow && (!profileRef.current || loadedScopeRef.current !== profileScope)) {
          loadedScopeRef.current = profileScope;
          setProfile(cachedRow);
          setDisplayName(cachedRow.display_name ?? cachedRow.username ?? "");
          setBio(cachedRow.bio ?? "");
          setLoadFailed(false);
          setLoading(false);
        }
        if (!cachedRow && (!profileRef.current || loadedScopeRef.current !== profileScope)) {
          /* Cold process, account snapshot empty: paint the database-stored
             profile before any network read — the same local-first order
             the other-user branch below already uses. */
          const stored = safeProfile(await readCachedProfile(viewerId).catch(() => null), viewerId);
          if (!stillCurrent()) return;
          if (stored) {
            loadedScopeRef.current = profileScope;
            setProfile(stored);
            setDisplayName(stored.display_name ?? stored.username ?? "");
            setBio(stored.bio ?? "");
            setLoadFailed(false);
            setLoading(false);
          }
        }
        const postsRequest = startPosts(viewerId);
        /* Saved settles independently too: starting it here means a slow or
           failed profile read can never strand the Saved tab on its pending
           skeleton, and a fast tap usually finds the answer already in. */
        void loadSaved();
        const row = safeProfile(await fetchProfile(viewerId), viewerId);
        if (!stillCurrent()) return;
        // fetchProfile can return null when neither server nor cache answers.
        // Retain a same-account profile rather than inventing an empty one.
        if (!row) {
          const hasCurrentProfile = (loadedScopeRef.current === profileScope && profileRef.current?.id === viewerId) || Boolean(cachedRow);
          loadedScopeRef.current = profileScope;
          setLoadFailed(!hasCurrentProfile);
        } else {
          loadedScopeRef.current = profileScope;
          setLoadFailed(false);
          setProfile(row);
          patchAccountProfile(viewerId, row);
          setDisplayName(row.display_name ?? row.username ?? "");
          setBio(row.bio ?? "");
        }
        setLoading(false);
        void ensureAnonNames([viewerId]);
        void loadVerification().catch(() => {});
        void loadPin(viewerId);
        void loadStats(viewerId, []);

        await postsRequest;
        return;
      }

      /* Other-user mode: resolve by id or by @username. */
      let id = subjectIdProp ?? "";
      if (!id && usernameParam) {
        const byName = await fetchProfileByUsername(usernameParam);
        if (!stillCurrent()) return;
        id = byName?.id ?? "";
      }
      if (!id) {
        if (!stillCurrent()) return;
        loadedScopeRef.current = profileScope;
        setLoadFailed(false);
        setProfile(null);
        setSubjectId("");
        return;
      }

      setSubjectId(id);
      const postsRequest = startPosts(id);
      /* Paint the last known row from disk before the request. A profile
         opened from the inbox or a post used to wait on the network (and show
         "couldn't load profile" when it was slow) even though the same row was
         already cached from the last visit. */
      const cachedTask = readCachedProfile(id).catch(() => null);
      const rowTask = fetchProfile(id).catch(() => null);
      const cachedRow = safeProfile(await cachedTask, id);
      if (!stillCurrent()) return;
      if (cachedRow) {
        loadedScopeRef.current = profileScope;
        setProfile(cachedRow);
        setLoadFailed(false);
        setLoading(false);
      }
      const row = safeProfile(await rowTask, id);
      if (!stillCurrent()) return;
      loadedScopeRef.current = profileScope;
      const hasCurrentProfile = Boolean(cachedRow) || profileRef.current?.id === id;
      setLoadFailed(!row && !hasCurrentProfile);
      if (row) setProfile(row);
      else if (!hasCurrentProfile) setProfile(null);
      setLoading(false);
      void ensureAnonNames([id]);
      void loadPin(id);
      if (viewerId && viewerId !== id) {
        void loadFriendState(viewerId, id);
        void loadBlockedState(viewerId, id);
      }
      void loadStats(id, []);

      await postsRequest;
    } catch {
      if (stillCurrent()) {
        const hasCurrentProfile = loadedScopeRef.current === profileScope && Boolean(profileRef.current);
        loadedScopeRef.current = profileScope;
        setLoadFailed(!hasCurrentProfile);
      }
    } finally {
      if (stillCurrent() && (viewerId || mode === "user" || !sessionLoading)) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [mode, viewerId, sessionLoading, subjectIdProp, usernameParam, profileScope, loadVerification, loadPin, loadStats, loadSaved, loadFriendState, loadBlockedState]);
  loadRef.current = load;
  useReconnect(useCallback(() => { if (profileFocused.current) void load(); }, [load]));
  /* ONE SILENT RETRY BEFORE THE ERROR SCREEN. The reported failure was a
     cold-cache timeout: the error screen appeared, then the profile "loaded
     on its own instantly" — the late answer arriving behind a UI that had
     already given up. A transient failure must not surface at all: while the
     error would show with nothing on screen, hold the skeleton and re-run the
     same load once, a beat later. If that answer also fails, the inline
     "Profile unavailable" state owns the screen exactly as before, and the
     manual retry is unchanged. The background route prefetch warms this same
     read (lib/prefetch.ts), so the first attempt usually has nowhere to
     fail in the first place. */
  useEffect(() => {
    if (autoRetryRef.current || !loadFailed || profile !== null) return;
    const scope = profileScope;
    const timer = setTimeout(() => {
      if (autoRetryRef.current || profileScopeRef.current !== scope || profileRef.current) return;
      autoRetryRef.current = true;
      setLoadFailed(false);
      setLoading(true);
      void loadRef.current();
    }, 900);
    return () => clearTimeout(timer);
  }, [loadFailed, profile, profileScope]);
  // A response body or native cache read can stall even after the transport's
  // header timeout. Offer an inline retry, but accept a late successful result.
  useEffect(() => {
    if (!loading) return;
    const scope = profileScope;
    const timer = setTimeout(() => {
      if (profileScopeRef.current !== scope || profileRef.current) return;
      loadedScopeRef.current = scope;
      setLoadFailed(true);
      setLoading(false);
    }, 8_000);
    return () => clearTimeout(timer);
  }, [loading, profileScope]);
  useEffect(() => {
    if (!postsPending) return;
    const scope = profileScope;
    const timer = setTimeout(() => {
      if (profileScopeRef.current !== scope) return;
      setPostsUnavailable(true);
      setPostsPending(false);
    }, 8_000);
    return () => clearTimeout(timer);
  }, [postsPending, profileScope]);
  useEffect(() => {
    if (!refreshing) return;
    const scope = profileScope;
    const timer = setTimeout(() => {
      if (profileScopeRef.current === scope) setRefreshing(false);
    }, 8_000);
    return () => clearTimeout(timer);
  }, [refreshing, profileScope]);
  /* Returning to a profile re-reads it only when the screen has been away long
     enough for the data to have plausibly changed. Tapping a post and pressing
     back is not a reason to refetch forty posts, the wallet and the
     verification status; the cached rows stay on screen and the user's scroll
     position and tab selection are untouched. Pull-to-refresh below is
     deliberate and is never throttled. */
  const focusLoadedAt = useRef(0);
  const focusScopeRef = useRef(profileScope);
  if (focusScopeRef.current !== profileScope) {
    focusScopeRef.current = profileScope;
    focusLoadedAt.current = 0;
  }
  useFocusEffect(
    useCallback(() => {
      profileFocused.current = true;
      if (!shouldRevalidate(focusLoadedAt.current, 15_000)) {
        const likes = scheduleUiWork(() => { if (postsRef.current.length) void likeSyncRef.current(postsRef.current.map(post => post.id), true); });
        return () => { profileFocused.current = false; likes.cancel(); };
      }
      const scheduledAt = Date.now();
      focusLoadedAt.current = scheduledAt;
      let started = false;
      const task = scheduleUiWork(() => {
        started = true;
        void load();
        /* The header's wallet chip refreshes with the profile: entering the
           screen and returning from /coins both land here. fetchWallet is the
           offline-cached loader, so a dead network still answers from cache. */
        if (mode === "own" && viewerId) {
          fetchWallet(viewerId)
            .then((wallet) => {
              if (profileScopeRef.current !== profileScope) return;
              setWallet(wallet);
              if (wallet) setAccountBalance(viewerId, wallet.balance);
            })
            .catch(() => {});
        }
      });
      return () => {
        profileFocused.current = false;
        task.cancel();
        if (!started && focusLoadedAt.current === scheduledAt) focusLoadedAt.current = 0;
      };
    }, [load, mode, viewerId, profileScope])
  );

  /* A ONE-SHOT RESUME, NOT A 120s RE-FETCH (2026-11-19).
     "the profile page takes time to load and clicks on it take time to
     respond". Two costs were stacked here:

       1. a hard `setInterval` every two minutes called the *full* `load()` —
          forty posts, the wallet, verification, the pins and the metrics — and
          `load()` starts by bumping `profileLoadRequest`, so every row that was
          on screen re-rendered behind a busy JS thread while the reader was
          still scrolling. A clock is not a freshness signal; a stale profile
          already refreshes on focus (`shouldRevalidate`, 15s) and on pull-down;
       2. the resume listener fired `load()` on *every* AppState change,
          including the first one at mount, so opening the tab could run the
          whole fetch twice.

     Resuming now follows the same 15s freshness rule as focus, so coming back
     from another app still reconciles anything that actually aged. */
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active" || !profileFocused.current) return;
      if (!shouldRevalidate(focusLoadedAt.current, 15_000)) return;
      focusLoadedAt.current = Date.now();
      void loadRef.current();
    });
    return () => { sub.remove(); };
  }, []);


  /* Replies: resolve the parent posts' authors so the attribution header can
     say who a reply went to. Parents past their week-long window are gone from
     the table — those cards fall back to a plain "Reply" label. */
  const replyPosts = useMemo(() => posts.filter((post) => Boolean(post.parent_post_id) && !post.profile_reposted), [posts]);
  const topPosts = useMemo(() => posts.filter((post) => !post.parent_post_id || post.profile_reposted), [posts]);
  const mediaPosts = useMemo(() => posts.filter((post) => post.has_image && !post.profile_reposted), [posts]);

  /* MEDIA GRID, WARM BEFORE IT IS OPENED. The grid used to start every
     thumbnail fetch on the switch frame, so Media painted placeholders and
     popped in cell by cell. Warm the bounded first screenful (~18 grid URLs)
     at idle once posts land, and again on Media press-in for anything newer;
     the per-scope set keeps both paths from re-asking for a URL. View-once
     posts never enter it — their cell is the on-device preview, and no grid
     URL for them is ever requested. */
  const mediaPostsRef = useRef(mediaPosts);
  mediaPostsRef.current = mediaPosts;
  const prefetchMediaGrid = useCallback(() => {
    const urls = mediaPrefetchUrls(
      mediaPostsRef.current.map((post) => (post.photo_view_once === false ? publicFeedPhotoUrl(post.id, 0, "grid") : null))
    ).filter((url) => !prefetchedMediaUrls.current.has(url));
    if (!urls.length) return;
    urls.forEach((url) => prefetchedMediaUrls.current.add(url));
    void ExpoImage.prefetch(urls, { cachePolicy: "memory-disk" }).catch(() => {
      /* A failed warm-up is not a failed tab: forget the URLs so the next
         press-in can try again, and let the cells fetch for themselves. */
      urls.forEach((url) => prefetchedMediaUrls.current.delete(url));
    });
  }, []);
  useEffect(() => {
    if (!mediaPosts.length) return undefined;
    const work = scheduleUiWork(prefetchMediaGrid);
    return () => work.cancel();
  }, [mediaPosts, prefetchMediaGrid]);
  const handleTabPressIn = useCallback((key: ProfileTabKey) => {
    if (key === "media") prefetchMediaGrid();
  }, [prefetchMediaGrid]);

  /* TAB SWITCH + PER-TAB SCROLL MEMORY. One list serves every tab, so the
     outgoing tab's offset is already recorded by onScroll; the incoming tab's
     is captured here — before the data swap can clamp the list and emit a
     scroll event that would overwrite it — and restored unanimated once the
     new rows commit. Recording is suppressed across the swap for the same
     reason. */
  const switchTab = useCallback((key: ProfileTabKey) => {
    if (key === activeTabRef.current) return;
    pendingScrollRestore.current = tabScrollOffsets.current[key] ?? 0;
    suppressScrollRecord.current = true;
    activeTabRef.current = key;
    setActiveTab(key);
  }, []);
  useEffect(() => {
    activeTabRef.current = activeTab;
    if (pendingScrollRestore.current === null) return undefined;
    const offset = pendingScrollRestore.current;
    pendingScrollRestore.current = null;
    let releaseTimer: ReturnType<typeof setTimeout> | null = null;
    const raf = globalThis.requestAnimationFrame ?? ((callback: FrameRequestCallback) => setTimeout(() => callback(Date.now()), 0) as unknown as number);
    const cancelRaf = globalThis.cancelAnimationFrame ?? ((id: number) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>));
    const frame = raf(() => {
      listRef.current?.scrollToOffset({ offset, animated: false });
      /* Let the restore's own scroll event pass before recording resumes. */
      releaseTimer = setTimeout(() => { suppressScrollRecord.current = false; }, 50);
    });
    return () => {
      cancelRaf(frame);
      if (releaseTimer) clearTimeout(releaseTimer);
    };
  }, [activeTab]);
  const handleListScroll = useCallback((event: { nativeEvent: { contentOffset: { y: number } } }) => {
    if (suppressScrollRecord.current) return;
    tabScrollOffsets.current[activeTabRef.current] = event.nativeEvent.contentOffset.y;
  }, []);

  /* THE PIN OUTLIVES THE PAGE. `fetchMyPosts` returns the newest forty, and the
     pinned whisper is whatever the account chose — usually recent, but not
     necessarily. When the pin is not among the loaded rows, it is fetched by id
     so the profile still opens with it, which is the whole point of pinning. The
     fetch is skipped whenever the row is already here, so the common case costs
     nothing. */
  useEffect(() => {
    if (!viewerId || resolvedId !== viewerId) { setPinnedExtras([]); return; }
    const missing = pins.postIds.filter((id) => !posts.some((post) => post.id === id));
    if (missing.length === 0) {
      setPinnedExtras([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      const found = await Promise.all(missing.map((id) => fetchPost(id).catch(() => null)));
      if (!cancelled) setPinnedExtras(renderableFeedRows(found));
    })();
    return () => {
      cancelled = true;
    };
  }, [pins.postIds, posts, viewerId, resolvedId]);

  /* A pinned *reply* still reads as a reply: the attribution line above its body
     has to know who it answered, exactly like the ones in the Replies tab.
     The list is built INSIDE the effect below: as a render-body expression it
     was a fresh array identity every render, which made the effect's deps
     change every render — and a setState with a fresh object inside an effect
     that re-runs every render is a render loop ("Maximum update depth
     exceeded" on every profile open). */

  useEffect(() => {
    let cancelled = false;
    const pinnedForAttribution = pinnedExtras.filter((post) => post.parent_post_id);
    const parentIds = [
      ...new Set(
        [...replyPosts, ...pinnedForAttribution]
          .map((post) => post.parent_post_id)
          .filter((value): value is string => Boolean(value))
      ),
    ];
    if (parentIds.length === 0) {
      /* Bail out on identity when nothing changes: an effect that sets a new
         object every run re-renders forever. */
      setReplyParents((prev) => (Object.keys(prev).length === 0 ? prev : {}));
      return;
    }

    void (async () => {
      try {
        const { data: parents } = await supabase
          .from("public_feed_posts")
          .select("id,author_id")
          .in("id", parentIds);

        const authorIds = [...new Set(((parents ?? []) as { author_id: string }[]).map((p) => p.author_id))];
        await ensureAnonNames(authorIds);

        const map: Record<string, string> = {};
        for (const parent of (parents ?? []) as { id: string; author_id: string }[]) {
          map[parent.id] = anonNameFor(parent.author_id);
        }
        if (!cancelled) {
          setReplyParents((prev) =>
            Object.keys(prev).length === Object.keys(map).length &&
            Object.keys(map).every((key) => prev[key] === map[key])
              ? prev
              : map
          );
        }
      } catch {
        /* Attribution is decoration; the card renders without it. */
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [replyPosts, pinnedExtras]);

  /* ------------------------------------------------------------------ */
  /* Actions — the old screen's flows, byte for byte where it matters    */
  /* ------------------------------------------------------------------ */

  const copyLink = async () => {
    vibrate("tap");
    try {
      await Clipboard.setStringAsync(whisperLink(profile?.username));
      showToast("Link copied!", { variant: "success" });
    } catch {
      showToast("Couldn't copy that link.", { variant: "error" });
    }
  };

  const pickAvatar = async () => {
    if (!viewerId || !session?.access_token) return;

    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      showToast("Photo access is off. Turn it on in your settings.", { variant: "warning" });
      return;
    }

    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
      quality: 0.8,
      aspect: [1, 1],
      allowsEditing: true,
    });

    if (picked.canceled || !picked.assets[0]) return;

    const asset = picked.assets[0];
    setUploadingAvatar(true);

    try {
      const uploaded = await uploadAvatar(
        {
          uri: asset.uri,
          mimeType: asset.mimeType ?? "image/jpeg",
          fileName: asset.fileName ?? `avatar-${viewerId}.jpg`,
        },
        viewerId,
        session.access_token
      );

      /* The URL is written to `profiles.avatar_url` before it is trusted in the
         UI: a picture that is on screen but not on the row is a picture that
         disappears on the next launch. */
      await saveAvatarUrl(viewerId, uploaded.url);
      setProfile((current) => (current ? { ...current, avatar_url: uploaded.url } : current));
      showToast("Avatar updated", { variant: "success" });
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Couldn't upload that picture.", {
        variant: "error",
      });
    } finally {
      setUploadingAvatar(false);
    }
  };

  /* Opening the editor seeds every field from the profile as it stands on
     screen, so a reopened sheet never shows yesterday's draft. */
  const openEditor = useCallback(() => {
    setDisplayName(profile?.display_name ?? "");
    setUsername(profile?.username ?? "");
    setBio(profile?.bio ?? "");
    setEditing(true);
  }, [profile]);

  /* USERNAME VALIDATION — the web form's rules, checked as the user types.
     `usernameError` is the shape of the name; `usernameTaken` is the server's
     answer about whether someone else already owns it. Both gate the save. */
  const trimmedUsername = username.trim().toLowerCase();
  const usernameChanged = trimmedUsername !== (profile?.username ?? "").toLowerCase();
  const usernameError = useMemo(() => validateUsername(trimmedUsername), [trimmedUsername]);
  const [usernameTaken, setUsernameTaken] = useState(false);
  const [usernameChecking, setUsernameChecking] = useState(false);

  useEffect(() => {
    if (!editing || !viewerId || !usernameChanged || usernameError) {
      setUsernameTaken(false);
      setUsernameChecking(false);
      return;
    }

    /* Debounced: a query per keystroke is a hammer on a unique index. */
    let cancelled = false;
    setUsernameChecking(true);
    const timer = setTimeout(() => {
      void isUsernameTaken(trimmedUsername, viewerId)
        .then((taken) => {
          if (cancelled) return;
          setUsernameTaken(taken);
          setUsernameChecking(false);
        })
        .catch(() => {
          if (!cancelled) setUsernameChecking(false);
        });
    }, 450);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [editing, viewerId, usernameChanged, usernameError, trimmedUsername]);

  const usernameFieldError =
    usernameChanged && !usernameChecking && usernameTaken ? "That username is already taken." : usernameError;

  const save = async () => {
    if (!viewerId) return;

    /* Save reuses the exact values the field is validating against: whatever
       the sheet would have shown, Save says — instead of discovering it a
       round trip later. The username rides along in the same write, but only
       when it actually changed, so an edit that touches nothing but the bio
       can never collide with someone else's handle. */
    if (usernameError) {
      showToast(usernameError, { variant: "error" });
      return;
    }
    if (usernameChanged && usernameTaken) {
      showToast("That username is already taken.", { variant: "error" });
      return;
    }

    setSaving(true);

    try {
      await saveProfile(viewerId, {
        displayName,
        bio: bio.slice(0, BIO_LIMIT),
        ...(usernameChanged ? { username: trimmedUsername } : {}),
      });
      invalidateIdentity(viewerId);
      setProfile((current) =>
        current
          ? {
              ...current,
              display_name: displayName,
              bio,
              ...(usernameChanged ? { username: trimmedUsername } : {}),
            }
          : current
      );
      patchAccountProfile(viewerId, {
        display_name: displayName,
        bio,
        ...(usernameChanged ? { username: trimmedUsername } : {}),
      });
      setEditing(false);
      showToast(usernameChanged ? "Profile saved — your link updated" : "Profile saved", {
        variant: "success",
      });
    } catch (error) {
      /* 23505 is Postgres' unique_violation — the one failure here a user can
         act on, and the database is the authority: the pre-flight check can
         lose a race, and losing it must still read as "taken", not "failed". */
      const code = (error as { code?: string } | null)?.code;
      const message = error instanceof Error ? error.message : "";
      const duplicate = code === "23505" || /duplicate key|unique/i.test(message);
      showToast(duplicate ? "That username is already taken." : message || "Couldn't save your profile.", {
        variant: "error",
      });
    } finally {
      setSaving(false);
    }
  };

  /**
   * Pin this whisper to the profile, or take it down.
   *
   * The refusal is checked *before* the request, so an expired whisper or a row
   * still sending gets a sentence instead of a failed round trip. The server
   * checks the same rules again — it has to, since nothing stops an older build
   * from asking.
   */
  const togglePin = async (post: FeedPost) => {
    if (!viewerId || pinBusy) return;
    const isPinned = pins.postIds.includes(post.id);

    if (!isPinned) {
      if (pins.postIds.length >= MAX_PROFILE_PINS) {
        showToast(pinLimitMessage(), { variant: "warning" });
        return;
      }
      const refusal = pinRefusal(post, viewerId, viewerVerified);
      if (refusal) {
        showToast(pinRefusalMessage(refusal), { variant: "warning" });
        return;
      }
    }

    setPinBusy(true);
    const ok = isPinned ? await unpinPost(viewerId, post.id) : await pinPost(viewerId, post.id);
    setPinBusy(false);

    if (!ok) {
      showToast("Couldn't change your pinned whisper.", { variant: "error" });
      /* The write can be the first thing to discover there is no
         `profile_pins` on this server; read once more so the option goes away
         instead of failing again. */
      void loadPin(viewerId);
      return;
    }

    setPins((current) => ({
      ...current,
      postIds: isPinned
        ? current.postIds.filter((id) => id !== post.id)
        : [...current.postIds, post.id],
    }));
    /* Re-read once: if the rail moved on another device, or this delete matched
       nothing because it had, the list follows the server rather than memory. */
    void loadPin(viewerId);
    showToast(isPinned ? "Unpinned from your profile." : "Pinned to your profile.", {
      variant: "subtle",
    });
  };

  /* Whose face and name a row wears: the profile's subject for their own
     writing (the verified badge from the shared store), the stored author
     identity for anything else — the Saved tab mixes other people's posts,
     and their rows must never wear the subject's identity. */
  const identityFor = (post: FeedPost) => {
    const subjectId = profile?.id ?? resolvedId ?? subjectIdProp ?? null;
    const verified = post.author_id === subjectId ? (mode === "own" ? selfVerified : otherVerified) : Boolean(post.author_verified);
    // Profile lists consistently use anonymous identity, including posts whose
    // public-feed presentation opted into a real name. Author badges remain.
    return { avatarUrl: null, displayName: anonNameFor(post.author_id), username: null, verified };
  };

  /* Optimistic like with rollback: the count on screen moves the moment the
     heart is tapped and moves back the moment the server refuses. */
  const handleLike = async (post: FeedPost) => {
    if (!viewerId || pendingLikes.current.has(post.id)) return;
    if (likedMap[post.id] === undefined && typeof post.viewer_liked !== "boolean") return;
    pendingLikes.current.add(post.id);
    likeRevisions.current[post.id] = (likeRevisions.current[post.id] ?? 0) + 1;
    const before = Boolean(likedMap[post.id] ?? post.viewer_liked);
    const baseCount = likeCountMap[post.id] ?? post.like_count ?? null;
    setLikedMap((current) => ({ ...current, [post.id]: !before }));
    if (baseCount !== null) setLikeCountMap((current) => ({
      ...current,
      [post.id]: Math.max(0, baseCount + (before ? -1 : 1)),
    }));
    try {
      await writeLike(post.id, viewerId, before);
    } catch {
      setLikedMap((current) => ({ ...current, [post.id]: before }));
      if (baseCount !== null) setLikeCountMap((current) => ({ ...current, [post.id]: baseCount }));
      showToast("Couldn't update that reaction.", { variant: "error" });
    } finally {
      pendingLikes.current.delete(post.id);
      likeSyncRef.current([post.id], true);
      const subject = profile?.id ?? resolvedId;
      if (subject) void loadStats(subject, postsRef.current);
    }
  };

  const handleRepost = async (post: FeedPost) => {
    const operation=`${profileScope}:${post.id}`;
    if (!viewerId || pendingReposts.current.has(operation)) return;
    pendingReposts.current.add(operation);
    const before = Boolean(repostedMap[post.id]);
    const baseCount = repostCounts[post.id] ?? 0;
    setRepostedMap((current) => ({ ...current, [post.id]: !before }));
    setRepostCounts((current) => ({
      ...current,
      [post.id]: Math.max(0, baseCount + (before ? -1 : 1)),
    }));
    try {
      const confirmed=await toggleRepost(post.id, viewerId, before);
      if(profileScopeRef.current!==profileScope)return;
      if(confirmed===null)throw new Error("Reposts are unavailable. Try again after the server update.");
      setRepostedMap(current=>({...current,[post.id]:confirmed}));
      setRepostCounts(current=>({...current,[post.id]:Math.max(0,baseCount+(confirmed===before?0:confirmed?1:-1))}));
      if(mode==="own")void load();
    } catch (error) {
      if(profileScopeRef.current!==profileScope)return;
      setRepostedMap((current) => ({ ...current, [post.id]: before }));
      setRepostCounts((current) => ({ ...current, [post.id]: baseCount }));
      showToast(error instanceof Error ? error.message : "Couldn't update that repost.", {
        variant: "error",
      });
    } finally {
      pendingReposts.current.delete(operation);
    }
  };

  const handleBookmark = async (post: FeedPost) => {
    if (!viewerId) return;
    const before = Boolean(savedMap[post.id]);
    /* While the toggle is in flight an engagement sync must not overwrite the
       optimistic state with its older read. */
    pendingSaves.current.add(post.id);
    setSavedMap((current) => ({ ...current, [post.id]: !before }));
    try {
      const nowSaved = await toggleSave(post.id);
      if (nowSaved === null) {
        setSavedMap((current) => ({ ...current, [post.id]: before }));
        return;
      }
      setSavedMap((current) => ({ ...current, [post.id]: nowSaved }));
    } catch {
      setSavedMap((current) => ({ ...current, [post.id]: before }));
      showToast("Couldn't update your saves.", { variant: "error" });
    } finally {
      pendingSaves.current.delete(post.id);
    }
  };

  const shareRow = (post: FeedPost) =>
    Share.share({
      message: `${post.body}\n\n${apiBase()}/post/${encodeURIComponent(post.id)}`,
    }).catch(() => {});

  const copyRowLink = async (post: FeedPost) => {
    await Clipboard.setStringAsync(`${apiBase()}/post/${encodeURIComponent(post.id)}`);
    showToast("Link copied.", { variant: "subtle" });
  };

  const removePost = async () => {
    const target = deleteTarget;
    if (!target) return;
    const scope = profileScope;
    if (!removals.begin(target.id, postsRef.current, subtreeIds(postsRef.current, target.id))) return;
    setDeleteTarget(null);
    setPosts(current => removals.filter(current));
    setDeleting(true);
    try {
      const { data, error } = await withOperationDeadline(signal => supabase.rpc("delete_own_feed_post", { p_post_id: target.id }).abortSignal(signal));
      if (error || (data?.success !== true && data?.error !== "not_found")) throw new Error("Delete failed");
      removals.confirm(target.id);
      if (profileScopeRef.current !== scope) return;
      setPins(current => ({ ...current, postIds: current.postIds.filter(id => id !== target.id) }));
      void loadStats(target.author_id, postsRef.current);
    } catch {
      if (profileScopeRef.current !== scope) return;
      setPosts(removals.reject(target.id));
      showToast("Couldn't delete that post. It has been restored.", { variant: "error" });
    } finally { if (profileScopeRef.current === scope) setDeleting(false); }
  };

  const openThread = (postId: string) =>
    router.push({ pathname: "/whisper-detail", params: { postId } });

  /* Other-user actions — the old /u screen's sheet, same queries. */

  const chatIntentOpened = useRef<string | null>(null);
  const messageUser = useCallback(async () => {
    if (!viewerId) { router.push(ROUTES.LOGIN); return; }
    if (!resolvedId || isSelfView || chatInFlight.current === profileScopeRef.current) return;
    if (blockedByMe) { setOptionsSheet(true); return; }
    const scope = profileScopeRef.current;
    chatInFlight.current = scope; setChatBusy(true);
    try {
      let result = await startChatWithFriend(viewerId, resolvedId);
      if (!result.ok) result = await openPendingThread(resolvedId);
      if (scope !== profileScopeRef.current) return;
      if (result.ok && result.conversationId) router.push({ pathname: "/chat/[conversationId]", params: { conversationId: result.conversationId } });
      else showToast(result.error || "Add this person as a friend to start a chat.", { variant: "error" });
    } catch { if (scope === profileScopeRef.current) showToast("Couldn't open this chat.", { variant: "error" }); }
    finally { if (chatInFlight.current === scope) chatInFlight.current = null; if (scope === profileScopeRef.current) setChatBusy(false); }
  }, [viewerId, resolvedId, isSelfView, blockedByMe, showToast]);
  useEffect(() => {
    if (!openChat || loading || !profile || profile.id !== resolvedId || loadedScopeRef.current !== profileScope || chatIntentOpened.current === profileScope) return;
    chatIntentOpened.current = profileScope;
    void messageUser();
  }, [openChat, loading, profile, resolvedId, profileScope, messageUser]);

  const applyBlockToggle = useCallback(
    (wasBlocked: boolean) => {
      if (!viewerId || !resolvedId) return;
      setBlockBusy(true);
      const action = wasBlocked ? unblockUser(resolvedId) : blockUser(resolvedId);
      action
        .then((result) => {
          if (!result.ok) {
            showToast(result.error, { variant: "error" });
            return;
          }
          setBlockedByMe(wasBlocked ? false : true);
          showToast(
            wasBlocked
              ? result.friendshipRestored
                ? "Unblocked — you're friends again."
                : "Unblocked."
              : "Blocked. Messages and calls are paused — your friendship waits in the blocked list.",
            { variant: "success" }
          );
          void loadFriendState(viewerId, resolvedId);
        })
        .catch(() => showToast("Couldn't update the block.", { variant: "error" }))
        .finally(() => setBlockBusy(false));
    },
    [viewerId, resolvedId, showToast, loadFriendState]
  );

  const friendRequestLock = useRef<string | null>(null);
  const onBellPress = async () => {
    if (!viewerId || !resolvedId || friendRequestLock.current === profileScope) return;
    vibrate("tap");

    if (friendState === "friends") {
      showToast("You're already friends", { variant: "subtle" });
      return;
    }
    if (friendState === "pending") {
      showToast("Friend request already sent", { variant: "subtle" });
      return;
    }

    const requestScope = profileScope;
    friendRequestLock.current = requestScope;
    const previous = friendState;
    setFriendState("pending");
    const result = await sendFriendRequest(viewerId, resolvedId);
    if (friendRequestLock.current === requestScope) friendRequestLock.current = null;
    if (profileScopeRef.current !== requestScope) return;
    if (!result.ok && (result.rateLimited || !result.duplicate)) setFriendState(previous);
    if (result.ok) {
      setFriendState("pending");
      showToast("Friend request sent", { variant: "success" });
    } else if (result.rateLimited) {
      showToast("Slow down — you're sending friend requests too quickly.", { variant: "warning" });
    } else if (result.duplicate) {
      setFriendState("pending");
      showToast(result.error ?? "Request already sent.", { variant: "subtle" });
    } else {
      showToast(result.error ?? "Couldn't send that request.", { variant: "error" });
    }
  };

  const reportUser = () => {
    setOptionsSheet(false);
    if (!viewerId || !resolvedId || isSelfView) {
      showToast("You can't report your own account.", { variant: "warning" });
      return;
    }
    setReportSheet(true);
  };

  const submitReportReason = async (reason: UserReportReason) => {
    if (!viewerId || !resolvedId || reportBusy) return;
    setReportBusy(true);
    const result = await submitUserReport(viewerId, resolvedId, reason);
    setReportBusy(false);
    setReportSheet(false);
    if (!result.ok) {
      showToast(result.error, { variant: "error" });
      return;
    }
    showToast(
      result.alreadyReported ? "You've already reported this account." : "Thanks — we'll take a look.",
      { variant: result.alreadyReported ? "subtle" : "success" }
    );
  };

  const blockUserAction = () => {
    setOptionsSheet(false);
    applyBlockToggle(blockedByMe);
  };

  /* ------------------------------------------------------------------ */
  /* Derived view data                                                  */
  /* ------------------------------------------------------------------ */

  /* Own mode: the store (server-confirmed, cached) paints the first frame, and
     `loadVerification` publishes the freshly reconciled answer into it, so the
     header and the drawer can never show different badges. */
  const verifiedBadge = mode === "own" ? selfVerified || Boolean(verification?.verified) : otherVerified;

  /* THE GOLD OFFICIAL SEAL IS NOT A USERNAME CHECK.
     It used to be `profile.username === "whisper"` — a mark of the official
     Whisper identity, decided from a handle any account can hold and edit.
     The database decides officiality instead: `public_feed_posts.author_role`
     can only be `whisper_creator` when the author's confirmed email is on the
     creator allowlist (a BEFORE trigger, frozen after insert), and the app
     already reads that flag for official posts. A creator with no posts on the
     first page falls back to the ordinary verified mark rather than claiming a
     privileged one from a string. */
  const officialIdentity = useMemo(() => posts.some(isCreatorPost), [posts]);

  /* The verified row's five faces — the web `VerifiedRow`'s states, in its
     order: verified → pending → rejected → expired → none. Reading the latest
     application's own status is what separates "under review" from "declined"
     from "lapsed", which is the difference between a row that says something
     and a row that says "verification". */
  const verificationRow: "verified" | "pending" | "rejected" | "expired" | "none" = verification?.verified
    ? "verified"
    : verification?.latest?.status === "pending"
      ? "pending"
      : verification?.latest?.status === "rejected"
        ? "rejected"
        : verification?.latest?.status === "expired"
          ? "expired"
          : "none";
  const expiringSoon = useMemo(() => {
    if (!verification?.verified || !verification.expiresAt) return false;
    const remaining = new Date(verification.expiresAt).getTime() - Date.now();
    /* A badge runs a month; warning for the whole window would mean the chip is
       always on, which is the same as no signal at all. Two days is a
       warning a user can act on. */
    return remaining <= 2 * 24 * 60 * 60 * 1000;
  }, [verification]);

  // The profile is also the public-facing preview. The private chat name is
  // editable in settings but must never label this surface or its timeline.
  /* The gate decides. An outside guest may see the owner's real name when
     the server released it; a signed-in visitor inside the app keeps the
     anonymous handle, so clicking a link can never de-anonymise a handle. */
  const name = mode === "own" ? (profile?.display_name?.trim() || profile?.username || fallbackName) : fallbackName;
  const bioLong = (profile?.bio ?? "").length > 90;

  const tabList = useMemo(
    () => (mode === "user" ? PROFILE_TABS.filter((tab) => tab.key !== "saved") : PROFILE_TABS),
    [mode]
  );

  const tabRows: TabRow[] = useMemo(() => {
    if (!viewerId || resolvedId !== viewerId) return [];
    if (activeTab === "media") {
      return mediaPosts.map((post) => ({ key: post.id, post, uri: post.photo_view_once === false ? publicFeedPhotoUrl(post.id, 0, "grid") : post.image_preview ?? null, fallbackUri: post.photo_view_once === false ? publicFeedPhotoUrl(post.id, 0, "feed") : undefined, preview: post.photo_view_once === false ? post.image_preview ?? null : null }));
    }
    if (activeTab === "replies") {
      return replyPosts.map((post) => ({
        key: post.id,
        post,
        header: replyParents[post.parent_post_id ?? ""]
          ? `Reply to ${replyParents[post.parent_post_id ?? ""]}`
          : "Reply",
        headerIcon: "return-up-back-outline",
      }));
    }
    if (activeTab === "saved") {
      return savedRows.map((post) => ({ key: post.id, post }));
    }
    /* THE PROFILE OPENS WITH ITS PINS, oldest pin first. `pinnedExtras` are the
       pinned whispers older than the loaded window; ones already in `topPosts`
       are reordered in place, so nothing renders twice. */
    const whisperRows: TabRow[] = [
      ...pinnedExtras
        .filter((post) => !topPosts.some((entry) => entry.id === post.id))
        .map((post) => ({ key: post.id, post })),
      ...topPosts.map((post) => ({ key: post.id, post,
        ...(post.profile_reposted ? {header:`${mode==="own"?"You":fallbackName} reposted`,headerIcon:"repeat-outline" as const}:{} ) })),
    ];
    const { rows, pinnedKeys } = applyPins(whisperRows, pins.postIds);
    return rows.map((row) => {
      if (!pinnedKeys.has(row.key)) return row;
      const parentName = row.post.parent_post_id ? replyParents[row.post.parent_post_id] : undefined;
      return {
        ...row,
        pinned: true,
        /* A pinned reply keeps its attribution: "Pinned" is the card's own line
           above the body, not a replacement for who it answered. */
        header: row.post.parent_post_id ? (parentName ? `Reply to ${parentName}` : "Reply") : row.header ?? null,
        headerIcon: row.post.parent_post_id ? "return-up-back-outline" : row.headerIcon,
      };
    });
  }, [activeTab, mediaPosts, pinnedExtras, pins.postIds, replyPosts, replyParents, savedRows, topPosts,mode,fallbackName,viewerId,resolvedId]);

  // Batch anonymous-name resolution and exact like state for every visible row,
  // including saved posts and older/pinned items.
  const listRows = useMemo(() => profileListRows(tabRows, activeTab === "media"), [tabRows, activeTab]);
  const visibleIdsKey = tabRows.map((row) => row.post.id).join("|");
  const authorIdsKey = [...new Set(tabRows.map((row) => row.post.author_id).filter(Boolean))].join("|");
  useSyncExternalStore(subscribeAnonNames, anonNamesVersion, anonNamesVersion);
  useEffect(() => { if (authorIdsKey) void ensureAnonNames(authorIdsKey.split("|")); }, [authorIdsKey]);
  /* ENGAGEMENT SYNC, ONCE PER ID-SET. Tab switches used to refetch like,
     repost and save state for rows the screen had synced seconds earlier —
     including on Media, whose cells show none of it — and every completion
     handed React fresh maps, re-rendering the header and every mounted row.
     Now: Media skips sync entirely; each exact id-set syncs once per TTL
     (switch-back paints from state); completions merge into the maps with an
     equality bail-out, so a sync that confirms what is already shown renders
     nothing. `force` is for events that know state moved: the viewer's own
     tap, a realtime like, a fresh load, a focus return. */
  const syncLikes = useCallback((ids: string[], force = false) => {
    const scope = profileScopeRef.current;
    const gateKey = `${scope}:${profileSyncKey(ids)}`;
    if (force) { likeSyncGate.current.release(gateKey); likeSyncGate.current.claim(gateKey); }
    else if (!likeSyncGate.current.claim(gateKey)) return Promise.resolve();
    const revisions = Object.fromEntries(ids.map((id) => [id, likeRevisions.current[id] ?? 0]));
    const requests = Object.fromEntries(ids.map((id) => [id, likeRequests.current[id] = (likeRequests.current[id] ?? 0) + 1]));
    return fetchProfileLikeSnapshots(ids, viewerId).then((snapshots) => {
      if (scope !== profileScopeRef.current || !profileFocused.current) return;
      const usable = Object.entries(snapshots).filter(([id]) => !pendingLikes.current.has(id) && (likeRevisions.current[id] ?? 0) === revisions[id] && likeRequests.current[id] === requests[id]);
      const counts: Record<string, number> = {};
      const liked: Record<string, boolean> = {};
      for (const [id, snapshot] of usable) {
        if (snapshot.count !== null) counts[id] = snapshot.count;
        if (snapshot.liked !== null) liked[id] = snapshot.liked;
      }
      setLikeCountMap((current) => mergeProfileRecord(current, counts));
      setLikedMap((current) => mergeProfileRecord(current, liked));
    }).catch((error) => {
      likeSyncGate.current.release(gateKey);
      console.warn("[profile] likes sync failed:", error);
    });
  }, [viewerId]);
  likeSyncRef.current = syncLikes;
  useEffect(() => {
    if (activeTab === "media" || !visibleIdsKey) return undefined;
    const work = scheduleUiWork(() => { void syncLikes(visibleIdsKey.split("|")); });
    return () => work.cancel();
  }, [activeTab, visibleIdsKey, syncLikes]);

  useEffect(() => {
    if (!viewerId || activeTab === "media") return undefined;
    const ids = tabRows.map((row) => row.post.id);
    if (ids.length === 0) return undefined;
    const scope = profileScopeRef.current;
    const gateKey = `${scope}:${profileSyncKey(ids)}`;
    if (!engagementSyncGate.current.claim(gateKey)) return undefined;
    let started = false;
    /* Deferred off the switch frame like the like sync: the rows paint from
       held state first, decorations reconcile at idle. A completion that
       lands after a tab switch still merges — it is state for real rows, and
       holding it is what makes switch-back instant. */
    const work = scheduleUiWork(() => {
      started = true;
      void (async () => {
        const [reposts, saves] = await Promise.all([
          fetchRepostStates(ids, viewerId),
          supabase
            .from("public_feed_saves")
            .select("post_id")
            .eq("user_id", viewerId)
            .in("post_id", ids),
        ]);
        if (scope !== profileScopeRef.current) return;
        const reposted: Record<string, boolean> = {};
        const repostCounts: Record<string, number> = {};
        for (const id of ids) {
          if (reposts.counts[id] === undefined || pendingReposts.current.has(`${profileScope}:${id}`)) continue;
          reposted[id] = reposts.mine.has(id);
          repostCounts[id] = reposts.counts[id];
        }
        const savedIds = new Set(((saves.data ?? []) as { post_id: string }[]).map((row) => row.post_id));
        const saved: Record<string, boolean> = {};
        for (const id of ids) {
          if (!pendingSaves.current.has(id)) saved[id] = savedIds.has(id);
        }
        setRepostedMap((current) => mergeProfileRecord(current, reposted));
        setRepostCounts((current) => mergeProfileRecord(current, repostCounts));
        /* Merge, never replace: replacing erased save state learned on other
           tabs, so bookmarks flickered off after a round trip through Saved. */
        setSavedMap((current) => mergeProfileRecord(current, saved));
      })().catch(() => {
        engagementSyncGate.current.release(gateKey);
        // These are optional row decorations; a failed read must not crash Profile.
      });
    });
    return () => {
      work.cancel();
      /* Claimed but never ran (a faster switch cancelled the idle work):
         release the set so returning to this tab syncs it for real. */
      if (!started) engagementSyncGate.current.release(gateKey);
    };
  }, [activeTab, tabRows, viewerId, profileScope]);

  const ownEmptyState = (
    <View style={styles.profileEmptyWrap}>
      <View style={styles.profileEmptyCard}>
        <CoinChestIllustration width={112} height={80} />
        <Text style={styles.profileEmptyTitle}>No whispers yet</Text>
        <Text style={styles.profileEmptyBody}>Whispers posted to the public feed will appear here.</Text>
      </View>
    </View>
  );

  /* ------------------------------------------------------------------ */
  /* Timeline rendering — one stable row renderer                        */
  /* ------------------------------------------------------------------ */

  /* "clicks on the profile page take time to respond" (2026-11-19).
     Every mounted row is a `React.memo(ProfilePostRow)`, but the inline
     `renderItem` handed each row a brand-new `onPress` / `onMenu` / `onLike` /
     `onShare` closure on every render of this screen — so the memo never held.
     A tap on one heart set `likedMap`, which re-rendered forty rows and created
     forty new closures *before* the press could paint, and the tab bar and the
     ⋯ menu felt it the same way.

     Two changes, both cheap: the handlers a row needs are cached per post id
     (identity stable for the life of the row, so `memo` skips the rows that did
     not change), and the live callbacks are read through `rowActions.current`,
     so a cached handler still calls today's `handleLike` with today's state
     rather than a snapshot from the render that created it. */
  const rowActions = useRef<{
    openThread: (postId: string) => void;
    like: (post: FeedPost) => void;
    repost: (post: FeedPost) => void;
    bookmark: (post: FeedPost) => void;
    share: (post: FeedPost) => void;
    menu: (post: FeedPost) => void;
    toggleExpanded: (postId: string) => void;
    canLike: (post: FeedPost) => boolean;
    canRepost: (post: FeedPost) => boolean;
  }>({
    openThread: () => {},
    like: () => {},
    repost: () => {},
    bookmark: () => {},
    share: () => {},
    menu: () => {},
    toggleExpanded: () => {},
    canLike: () => false,
    canRepost: () => false,
  });
  rowActions.current = {
    openThread,
    like: (post) => void handleLike(post),
    repost: (post) => setRepostMenu({ post, open: true, scope: profileScope }),
    bookmark: (post) => void handleBookmark(post),
    share: (post) => void shareRow(post),
    menu: (post) => setMenuPost(post),
    toggleExpanded: (postId) =>
      setExpandedMap((current) => ({ ...current, [postId]: !current[postId] })),
    canLike: (post) =>
      Boolean(viewerId && (likedMap[post.id] !== undefined || typeof post.viewer_liked === "boolean")),
    canRepost: () => Boolean(viewerId),
  };

  /* The identity resolver is rebuilt every render (it closes over the subject),
     but a cached row handler must not care. Read it through a ref. */
  const identityRef = useRef(identityFor);
  identityRef.current = identityFor;

  type RowHandlers = {
    onPress: () => void;
    onOpenQuote: () => void;
    onToggleExpanded: () => void;
    onMenu: () => void;
    onLike?: () => void;
    onRepost?: () => void;
    onBookmark?: () => void;
    onShare: () => void;
  };
  type RowEntry = { post: FeedPost; handlers: RowHandlers };
  const rowEntries = useRef(new Map<string, RowEntry>());

  /* A cached handler is a closure over the *entry*, never over a post snapshot:
     `rowEntries` is refreshed with the newest row object on every render, so a
     handler invoked later still acts on today's post. */
  const handlersFor = useCallback((row: TabRow): RowHandlers => {
    const id = row.post.id;
    const cached = rowEntries.current.get(id);
    if (cached) {
      cached.post = row.post;
      return cached.handlers;
    }
    /* Bounded: a long-lived profile can page in hundreds of rows and the cache
       must not outlive the ones that scrolled away. */
    if (rowEntries.current.size > 240) rowEntries.current.clear();
    const entry: RowEntry = { post: row.post, handlers: null as unknown as RowHandlers };
    entry.handlers = {
      onPress: () => rowActions.current.openThread(entry.post.id),
      onOpenQuote: () => {
        const quoted = entry.post.quoted_post;
        if (quoted) rowActions.current.openThread(quoted.id);
      },
      onToggleExpanded: () => rowActions.current.toggleExpanded(entry.post.id),
      onMenu: () => rowActions.current.menu(entry.post),
      onLike: () => {
        if (rowActions.current.canLike(entry.post)) rowActions.current.like(entry.post);
      },
      onRepost: () => {
        if (rowActions.current.canRepost(entry.post)) rowActions.current.repost(entry.post);
      },
      onBookmark: () => {
        if (rowActions.current.canRepost(entry.post)) rowActions.current.bookmark(entry.post);
      },
      onShare: () => rowActions.current.share(entry.post),
    };
    rowEntries.current.set(id, entry);
    return entry.handlers;
  }, []);

  /* A new subject or account means new rows: the cache is per scope. */
  useEffect(() => {
    rowEntries.current.clear();
  }, [profileScope]);

  const renderProfileRow = useCallback(
    ({ item }: { item: TabRow }) => {
      if (item.mediaCells) {
        return <View style={{ flexDirection: "row", width: "100%" }}>
          {item.mediaCells.map(cell => <View key={cell.key} style={{ width: "33.333333%", aspectRatio: 1, padding: 2 }}>
            {/* The cached per-post handler, not a fresh closure: a new onPress
                identity per render defeated MediaCell's memo on every switch. */}
            <MediaCell uri={cell.uri ?? null} fallbackUri={cell.fallbackUri} preview={cell.preview ?? null} onPress={handlersFor(cell).onPress} />
          </View>)}
        </View>;
      }
      const post = item.post;
      const handlers = handlersFor(item);
      const identity = identityRef.current(post);
      return (
        <ProfilePostRow
          key={post.id}
          postId={post.id}
          body={post.body}
          quotedPost={post.quoted_post}
          onOpenQuote={handlers.onOpenQuote}
          created_at={post.created_at}
          likeCount={likeCountMap[post.id] ?? post.like_count ?? null}
          replyCount={post.reply_count ?? 0}
          repostCount={repostCounts[post.id] ?? 0}
          viewCount={post.view_count ?? null}
          liked={Boolean(likedMap[post.id] ?? post.viewer_liked)}
          reposted={Boolean(repostedMap[post.id])}
          saved={areSavesAvailable() === false ? null : Boolean(savedMap[post.id])}
          hasMedia={Boolean(post.has_image)}
          mediaPreview={post.image_preview ?? null}
          ordinaryPhoto={post.photo_view_once === false}
          header={item.header}
          headerIcon={item.headerIcon}
          pinned={Boolean(item.pinned)}
          avatarUrl={identity.avatarUrl}
          authorId={post.author_id}
          displayName={identity.displayName}
          username={identity.username}
          verified={identity.verified}
          expanded={Boolean(expandedMap[post.id])}
          onToggleExpanded={handlers.onToggleExpanded}
          onPress={handlers.onPress}
          /* The ⋯ menu is for every row; what it OFFERS depends on who is
             reading — the sheet decides, never the gesture. */
          onMenu={handlers.onMenu}
          onLike={
            viewerId && (likedMap[post.id] !== undefined || typeof post.viewer_liked === "boolean")
              ? handlers.onLike
              : undefined
          }
          onRepost={viewerId ? handlers.onRepost : undefined}
          onBookmark={viewerId ? handlers.onBookmark : undefined}
          onShare={handlers.onShare}
        />
      );
    },
    [handlersFor, likeCountMap, repostCounts, likedMap, repostedMap, savedMap, expandedMap, viewerId]
  );

  const emptyState = loading || (activeTab === "saved" && savedPending) ? (
    /* Saved pending is a skeleton, never a false "No saved yet": its read is
       independent of the timeline and may still be in flight on a fast tap. */
    <PublicFeedSkeleton count={2} />
  ) : activeTab === "whispers" && mode === "own" ? (
    ownEmptyState
  ) : activeTab === "saved" && savedUnavailable ? (
    <EmptyState
      variant="tile"
      icon="cloud-offline-outline"
      title="Whispers unavailable"
      body="These whispers may have expired, or they are not available on this server yet."
    />
  ) : (
    /* EXACTLY THE WEB'S PROFILE BLOCK (`components/profile/ProfileContent.tsx`,
       and its local `EmptyState`). One generic three-line glyph on a `fill-1`
       tile — the site does not give each tab its own icon — the title
       `No <tab> yet`, and the same one-line detail for every tab. */
    <EmptyState
      variant="tile"
      icon="reorder-three-outline"
      title={activeTab === "whispers" ? "No whispers yet" : `No ${activeTab} yet`}
      body={mode === "own" ? "Whispers posted to the public feed will appear here." : "Nothing here yet."}
    />
  );

  /* ------------------------------------------------------------------ */
  /* Header                                                             */
  /* ------------------------------------------------------------------ */

  const statsItems: ProfileStat[] = useMemo(() => [
    { key: "whispers", label: "Whispers", value: stats.whispers },
    {
      key: "friends",
      label: "Friends",
      value: stats.friends,
      onPress:
        mode === "own"
          ? () => router.push({ pathname: "/friends", params: { tab: "friends" } })
          : undefined,
      onPressIn:
        mode === "own"
          ? () => prefetchRouteOnPressIn("/friends", resolvedId)
          : undefined,
    },
    { key: "reactions", label: "Reactions", value: stats.reactions },
  ], [stats, mode, resolvedId]);

  /* THE HEADER CHROME IS MEMOIZED AS AN ELEMENT, THE TAB BAR IS NOT PART OF
     IT. The header used to be rebuilt on every render of this screen, so a
     tab switch — and every engagement-sync completion — re-rendered the
     cover, avatar, stats and action rows just to move the tab chip. Now the
     chrome element's identity only changes when something it actually shows
     changes; a tab switch rebuilds only the wrapper and the (memoized) tab
     bar, and React bails out of the chrome subtree on element identity.
     Callbacks the chrome invokes are read through a ref so their per-render
     identities never invalidate the memo, while still calling today's
     handler with today's state. */
  const headerActions = useRef({ showToast, openEditor, pickAvatar, copyLink, messageUser, onBellPress, applyBlockToggle });
  headerActions.current = { showToast, openEditor, pickAvatar, copyLink, messageUser, onBellPress, applyBlockToggle };

  const headerChrome = useMemo(() => (
    <>
      {/* --- COVER ----------------------------------------------------- */}
      {mode === "own" ? (
        <CoverBanner
          height={140 + insets.top}
          avatarUrl={profile?.avatar_url}
          onPress={() => headerActions.current.showToast("Cover photo coming soon", { variant: "subtle" })}
          showEdit
          insetTop={insets.top + 8}
          onEditPress={() => headerActions.current.openEditor()}
          overlay={
            <BackButton
              onPress={() => {
                if (router.canGoBack && router.canGoBack()) router.back();
                else router.replace("/(tabs)/feed");
              }}
              /* Keep the back control readable on the theme-aware cover. */
              color={GLASS.tint === "light" ? "#39266f" : COLORS.brandInk}
            />
          }
        />
      ) : (
        <CoverBanner height={140} showEdit={false} />
      )}

      {/* --- IDENTITY -------------------------------------------------- */}
      <View style={styles.identity}>
        <Pressable
          onPress={mode === "own" ? () => void headerActions.current.pickAvatar() : undefined}
          disabled={mode !== "own"}
          accessibilityLabel={mode === "own" ? "Change your avatar" : undefined}
        >
          <View style={styles.avatarRingWrap}>
            {/* PLAIN (2026-12-28): the brand-gradient band around the profile
                picture is gone, like every other face in the product. The 3px
                geometry stays, so the picture keeps its size and a story ring
                would have exactly this slot to fill. */}
            <View style={styles.avatarRing}>
              <View style={styles.avatarInner}>
                <Avatar authorId={resolvedId || undefined} size={76} imageUrl={mode === "own" ? profile?.avatar_url : undefined} ring={false} />
              </View>
            </View>
            {mode === "own" ? (
              <LinearGradient
                colors={GRADIENT_COLORS}
                start={GRADIENT_START}
                end={GRADIENT_END}
                style={styles.cameraBadge}
              >
                <Ionicons
                  name={uploadingAvatar ? "hourglass-outline" : "camera"}
                  size={12}
                  color={COLORS.contrast}
                />
              </LinearGradient>
            ) : null}
          </View>
        </Pressable>

        <View style={styles.nameRow}>
          <Text style={styles.name} numberOfLines={1}>
            {name}
          </Text>
          {verifiedBadge ? <VerifiedBadge size={18} official={officialIdentity} userId={resolvedId} /> : null}
        </View>

        {(mode === "own") ? <Text style={styles.handle}>@{profile?.username ?? "profile"}</Text> : <Text style={styles.handle}>Anonymous profile</Text>}

        {(mode === "own") ? (
          <Pressable
            disabled={!bioLong}
            onPress={() => {
              vibrate("tap");
              setBioExpanded((value) => !value);
            }}
            accessibilityLabel={bioExpanded ? "Collapse bio" : "Expand bio"}
          >
            <Text style={styles.bioText} numberOfLines={bioExpanded ? undefined : 2}>
              {profile?.bio || "Just here for the honest whispers"}
              {bioLong && !bioExpanded ? <Text style={styles.bioMore}> …more</Text> : null}
            </Text>
          </Pressable>
        ) : null}
        {mode === "own" && wallet ? <ProfileWalletCard balance={wallet.balance} onPressIn={() => prefetchRouteOnPressIn("/coins", resolvedId)} onPress={() => router.push("/coins")} /> : null}

      </View>

      {/* --- STATS ----------------------------------------------------- */}
      <View style={styles.statsWrap}>
        <StatRow stats={statsItems} appearance={mode === "own" ? "own" : "default"} />
      </View>

      {/* --- VERIFIED ROW (own, in all five states) ----------------------
          It used to appear only once a badge was live or pending, which meant
          the app had no way to APPLY at all — the pitch lived on the website.
          The row is now always here, and each state opens the verification
          centre: "Get verified" to apply (free, a review — never an automatic
          badge), "pending" to watch it, "declined"/"expired" to see why and
          apply again, "verified" to see the expiry and renewal status. */}
      {mode === "own" ? (
        <ProfileSurface radius={17} style={{ marginHorizontal: 16, marginTop: 12 }}>
        <Pressable
          style={({ pressed }) => [
            styles.verifyRow,
            { marginHorizontal: 0, marginTop: 0 },
            expiringSoon && styles.verifyRowSoon,
            verificationRow === "rejected" && styles.verifyRowRejected,
            verificationRow === "expired" && styles.verifyRowExpired,
            pressed && { opacity: 0.6, transform: [{ scale: 0.98 }] },
          ]}
          onPressIn={preloadVerificationSheet}
          onPress={() => {
            vibrate("tap");
            setVerificationSheet(true);
          }}
          accessibilityRole="button"
          accessibilityLabel={
            verificationRow === "verified"
              ? "View Whisper Verified status"
              : verificationRow === "pending"
                ? "Verification pending"
                : verificationRow === "rejected"
                  ? "Verification declined — apply again"
                  : verificationRow === "expired"
                    ? "Verification expired — reapply"
                    : "Apply for Whisper verification"
          }
        >
          <LinearGradient pointerEvents="none" colors={["rgba(34,211,238,0.08)", "rgba(139,92,246,0.08)"]} style={StyleSheet.absoluteFill} />
          <LinearGradient colors={verificationRow === "verified" ? GRADIENT_COLORS : [COLORS.card, COLORS.card]} start={GRADIENT_START} end={GRADIENT_END} style={styles.verifyRowIcon}>
            {verificationRow === "verified" ? (
              <LucideIcon name="badge-check" size={20} color={COLORS.contrast} />
            ) : (
              <Ionicons
                name={
                  verificationRow === "pending"
                    ? "time-outline"
                    : verificationRow === "rejected"
                      ? "close-circle-outline"
                      : verificationRow === "expired"
                        ? "hourglass-outline"
                        : "shield-checkmark-outline"
                }
                size={20}
                color={
                  verificationRow === "pending"
                    ? COLORS.warning
                    : verificationRow === "rejected"
                      ? COLORS.danger
                      : verificationRow === "expired"
                        ? COLORS.warning
                        : COLORS.cyan
                }
              />
            )}
          </LinearGradient>
          <View style={styles.verifyRowText}>
            <View style={styles.verifyTitleLine}>
              <Text style={styles.verifyRowTitle}>
                {verificationRow === "verified"
                  ? `Verified until ${formatVerifiedUntil(verification?.expiresAt)}`
                  : verificationRow === "pending"
                    ? "Verification pending"
                    : verificationRow === "rejected"
                      ? "Verification declined"
                      : verificationRow === "expired"
                        ? "Verification expired"
                        : "Get verified"}
              </Text>
              {expiringSoon ? (
                <View style={styles.renewInline}>
                  <Ionicons name="warning-outline" size={12} color={COLORS.warning} />
                  <Text style={styles.renewChipText}>Renew soon</Text>
                </View>
              ) : null}
            </View>
            <Text style={styles.verifyRowSub}>
              {verificationRow === "verified"
                ? "Whisper Officials–approved badge"
                : verificationRow === "pending"
                  ? "A moderator is reviewing your application"
                  : verificationRow === "rejected"
                    ? "Tap to see why, and apply again"
                    : verificationRow === "expired"
                      ? "Your badge lapsed — reapply to get it back"
                      : "Apply for a badge — reviewed by Whisper Officials"}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={15} color={COLORS.subtle} />
        </Pressable>
        </ProfileSurface>
      ) : null}

      {/* --- BLOCKED NOTICE (their profile, while my block stands) -------
          The block used to be represented only by the primary CTA turning
          red, which is a colour and a shape where the state should be a
          sentence. This row names it: who is blocked, what the block paused,
          and the one action that lifts it. It is a banner with a 14pt radius
          like every other card on this screen — never a full-bleed red bar. */}
      {mode === "user" && blockedByMe ? (
        <View style={styles.blockedBanner}>
          <View style={styles.blockedBannerIcon}>
            <Ionicons name="ban-outline" size={16} color={COLORS.danger} />
          </View>
          <View style={styles.blockedBannerText}>
            <Text style={styles.blockedBannerTitle} numberOfLines={1}>
              {anonymousOther ? `You blocked ${fallbackName}` : `You blocked @${profile?.username ?? fallbackName}`}
            </Text>
            <Text style={styles.blockedBannerBody} numberOfLines={2}>
              Whispers and calls are paused. Your friendship waits in the blocklist — nothing is deleted.
            </Text>
          </View>
          <Pressable
            onPress={() => headerActions.current.applyBlockToggle(true)}
            disabled={blockBusy}
            style={styles.blockedUnblock}
            android_ripple={{ color: COLORS.dangerSoft }}
            accessibilityRole="button"
            accessibilityLabel="Unblock this account"
          >
            <Text style={styles.blockedUnblockText}>{blockBusy ? "Working…" : "Unblock"}</Text>
          </Pressable>
        </View>
      ) : null}

      {/* --- ACTIONS --------------------------------------------------- */}
      <View style={styles.actions}>
        {mode === "own" ? (
          <>
            <ProfileSurface radius={15} style={{ flex: 1 }}>
            <Pressable
              style={{ width: "100%" }}
              onPressIn={() => prefetchRouteOnPressIn("/analytics")}
              onPress={() => {
                vibrate("tap");
                router.push("/analytics");
              }}
              accessibilityRole="button"
              accessibilityLabel="My analytics"
            >
              <LinearGradient
                colors={GRADIENT_COLORS}
                start={GRADIENT_START}
                end={GRADIENT_END}
                style={styles.analyticsBorder}
              >
                <View style={styles.analyticsInner}>
                  <Ionicons name="bar-chart-outline" size={15} color={COLORS.contrast} />
                  <Text style={styles.analyticsText}>My Analytics</Text>
                </View>
              </LinearGradient>
            </Pressable>
            </ProfileSurface>
            <ProfileSurface radius={14}>
            <Pressable
              style={({ pressed }) => [
                styles.squareGhost,
                pressed && { opacity: 0.6, transform: [{ scale: 0.93 }] },
              ]}
              onPressIn={() => prefetchRouteOnPressIn("/settings")}
              onPress={() => {
                vibrate("tap");
                router.push("/settings");
              }}
              accessibilityRole="button"
              accessibilityLabel="Settings"
            >
              <Ionicons name="settings-outline" size={17} color={COLORS.muted} />
            </Pressable>
            </ProfileSurface>
            <ProfileSurface radius={14}>
            <Pressable
              style={({ pressed }) => [
                styles.squareGhost,
                pressed && { opacity: 0.6, transform: [{ scale: 0.93 }] },
              ]}
              onPressIn={preloadAccountOptionsSheet}
              onPress={() => {
                vibrate("tap");
                setAccountSheet(true);
              }}
              accessibilityRole="button"
              accessibilityLabel="More options"
            >
              <Ionicons name="ellipsis-horizontal" size={17} color={COLORS.muted} />
            </Pressable>
            </ProfileSurface>
          </>
        ) : isSelfView ? (
          <Pressable
            style={styles.selfButton}
            onPress={() => {
              vibrate("tap");
              openTab("profile");
            }}
            accessibilityRole="button"
            accessibilityLabel="This is you"
          >
            <View style={styles.selfButtonContent}>
              <Ionicons name="person-outline" size={15} color={COLORS.textSoft} />
              <Text style={styles.selfButtonText}>This is you — open your profile</Text>
            </View>
          </Pressable>
        ) : (
          <>
            {blockedByMe ? (
              <Pressable style={styles.ctaButton} onPress={() => void headerActions.current.messageUser()} disabled={chatBusy} accessibilityRole="button" accessibilityLabel="Blocked">
                <View style={styles.ctaBlockedFill}>
                  <Ionicons name="ban-outline" size={15} color={COLORS.danger} />
                  <Text style={styles.ctaBlockedText}>Blocked</Text>
                </View>
              </Pressable>
            ) : (
              <Pressable style={({ pressed }) => [styles.ctaButton, pressed && { opacity: 0.6, transform: [{ scale: 0.98 }] }]} onPress={() => void headerActions.current.messageUser()} disabled={chatBusy} accessibilityRole="button" accessibilityLabel="Open direct message">
                <LinearGradient
                  colors={GRADIENT_COLORS}
                  start={GRADIENT_START}
                  end={GRADIENT_END}
                  style={styles.ctaFill}
                >
                  <View style={styles.ctaContent}>
                    <Ionicons name="mail-outline" size={15} color={COLORS.contrast} />
                    <Text style={styles.ctaText}>{chatBusy ? "Opening…" : "Message"}</Text>
                  </View>
                </LinearGradient>
              </Pressable>
            )}
            <Pressable
              style={({ pressed }) => [
                styles.squareGhost,
                pressed && { opacity: 0.6, transform: [{ scale: 0.93 }] },
              ]}
              onPress={() => void headerActions.current.onBellPress()}
              disabled={friendState === null}
              accessibilityRole="button"
              accessibilityLabel={
                friendState === "friends" ? "Friends" : friendState === "pending" ? "Request sent" : "Add friend"
              }
            >
              <Ionicons
                name={
                  friendState === "friends"
                    ? "heart"
                    : friendState === "pending"
                      ? "hourglass-outline"
                      : "person-add-outline"
                }
                size={17}
                color={friendState === "friends" ? COLORS.cyan : COLORS.muted}
              />
            </Pressable>
            <Pressable
              style={styles.squareGhost}
              onPress={() => {
                vibrate("tap");
                setOptionsSheet(true);
              }}
              accessibilityRole="button"
              accessibilityLabel="More options"
            >
              <Ionicons name="ellipsis-horizontal" size={17} color={COLORS.muted} />
            </Pressable>
          </>
        )}
      </View>

      {/* --- WHISPER LINK ---------------------------------------------- */}
      {mode === "own" || !anonymousOther ? <ProfileSurface radius={17} style={{ marginHorizontal: 16, marginTop: 10 }}><Pressable
        style={[styles.linkRow, { marginHorizontal: 0, marginTop: 0 }]}
        onPress={() => void headerActions.current.copyLink()}
        accessibilityRole="button"
        accessibilityLabel="Copy whisper link"
      >
        
        <LinearGradient
          colors={GRADIENT_COLORS}
          start={GRADIENT_START}
          end={GRADIENT_END}
          style={styles.linkIcon}
        >
          <Ionicons name="link-outline" size={16} color={COLORS.brandInk} />
        </LinearGradient>
        <Text style={styles.linkText} numberOfLines={1}>
          {whisperLinkLabel(profile?.username)}
        </Text>
        <ProfileSurface radius={12}><View style={styles.copyPill}>
          <Ionicons name="copy-outline" size={15} color={COLORS.textSoft} />
          <Text style={styles.copyPillText}>Copy</Text>
        </View></ProfileSurface>
      </Pressable></ProfileSurface> : null}

    </>
  ), [styles, mode, insets.top, profile, uploadingAvatar, name, verifiedBadge, officialIdentity, resolvedId, bioLong, bioExpanded, wallet, statsItems, verificationRow, expiringSoon, verification, blockedByMe, fallbackName, blockBusy, isSelfView, chatBusy, friendState, anonymousOther]);

  const header = useMemo(() => (
    <View>
      {headerChrome}
      {/* --- TAB BAR ---------------------------------------------------- */}
      <View style={styles.tabBarWrap}>
        <ProfileTabBar appearance={mode === "own" ? "own" : "default"} active={activeTab} tabs={tabList} onChange={switchTab} onPressInTab={handleTabPressIn} />
      </View>
    </View>
  ), [headerChrome, styles, mode, activeTab, tabList, switchTab, handleTabPressIn]);

  /* ------------------------------------------------------------------ */
  /* Render                                                             */
  /* ------------------------------------------------------------------ */

  /* The grace window renders as the skeleton: a first failure (or a stalled
     body) holds here while the auto-retry below runs, so "Profile
     unavailable" can never flash ahead of a load that was about to heal. */
  const inRetryGrace = loadFailed && !profile && !autoRetryRef.current;
  if (loading || inRetryGrace || loadedScopeRef.current !== profileScope) {
    return (
      <Screen>
        <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false}>
          <PublicProfileSkeleton />
        </ScrollView>
      </Screen>
    );
  }

  if (loadFailed && !profile) {
    return (
      <Screen padded={false}>
        <EmptyState
          icon="cloud-offline-outline"
          title="Profile unavailable"
          body="We couldn't load this profile. Check your connection and try again."
          actionLabel="Try again"
          onAction={() => {
            setLoadFailed(false);
            setLoading(true);
            void load();
          }}
        />
      </Screen>
    );
  }

  if (mode === "user" && !profile) {
    return (
      <Screen padded={false}>
        <EmptyState
          icon="person-outline"
          title="Profile not found"
          body="That account doesn't exist, or the link has expired."
          actionLabel="Go back"
          onAction={() => router.back()}
        />
      </Screen>
    );
  }

  return (
    <Screen padded={false} edges={mode === "own" ? ["left", "right"] : ["top", "left", "right"]}>
      {/* Match the web profile canvas while retaining the recycled timeline. */}
      <View style={styles.base}>
        {mode === "user" ? (
          <View style={styles.topBar}>
            <BackButton onPress={() => router.back()} />
            <Text style={styles.topTitle} numberOfLines={1}>
              {anonymousOther ? fallbackName : `@${profile?.username ?? fallbackName}`}
            </Text>
            <IconButton
              icon="ellipsis-horizontal"
              size={40}
              onPress={() => {
                vibrate("tap");
                setOptionsSheet(true);
              }}
              accessibilityLabel="Options"
            />
          </View>
        ) : null}

        <FlashList
          key={profileScope}
          ref={listRef}
          data={listRows}
          onScroll={handleListScroll}
          scrollEventThrottle={16}
          onViewableItemsChanged={trackVisible}
          viewabilityConfig={viewabilityConfig}
          numColumns={1}
          keyExtractor={(item) => item.key}

          drawDistance={400}
          getItemType={(item) => item.mediaCells ? "media" : "post"}
          /* ONE column for everything that is read; the media tab keeps its
             dense three-column grid because photos are scanned, not read. */
          contentContainerStyle={styles.list}

          ListHeaderComponent={header}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              tintColor={COLORS.cyan}
              colors={[...GRADIENT_COLORS] as [string, string]}
              progressBackgroundColor={COLORS.surface}
              onRefresh={() => {
                setRefreshing(true);
                void load();
              }}
            />
          }
          renderItem={renderProfileRow}
          ListEmptyComponent={resolvedId !== viewerId ? (<EmptyState icon="lock-closed-outline" title="Private post history" body="Profile posts are visible only to their author." />) : activeTab !== "saved" && postsPending ? (
            <View style={styles.skeletonWrap}><PublicFeedSkeleton count={2} /></View>
          ) : activeTab !== "saved" && postsUnavailable ? (
            <EmptyState
              icon="cloud-offline-outline"
              title="Whispers unavailable"
              body="We couldn't load these whispers. Try again when you're connected."
              actionLabel="Try again"
              onAction={() => {
                setPostsUnavailable(false);
                setPostsPending(true);
                void load();
              }}
            />
          ) : emptyState}
        />

      </View>

      {/* --- OWN: account sheet + edit + post menu ---------------------- */}
      <MotionPresence>{mode === "own" ? (
        <>
          {accountSheetMounted ? (
            <Suspense fallback={null}>
              <LazyAccountOptionsSheet
                visible={accountSheet}
                onClose={() => setAccountSheet(false)}
                profile={profile}
                verification={verification}
                onOpenVerification={() => setVerificationSheet(true)}
              />
            </Suspense>
          ) : null}

          {verificationSheetMounted ? (
            <Suspense fallback={null}>
              <LazyVerificationSheet
                visible={verificationSheet}
                onClose={() => setVerificationSheet(false)}
                onStatusChange={setVerification}
                onOpenMembership={() => router.push("/coins")}
              />
            </Suspense>
          ) : null}

          {deleteSheetMounted ? <ConfirmSheet
            visible={Boolean(deleteTarget)}
            title="Delete this whisper?"
            message="It disappears from the feed for good."
            confirmLabel="Delete"
            destructive
            busy={deleting}
            onConfirm={() => void removePost()}
            onCancel={() => setDeleteTarget(null)}
          /> : null}

          {editSheetMounted ? <Sheet
            visible={editing}
            onClose={() => setEditing(false)}
            title="Edit profile"
            scroll
          >
            <View style={borderlessPopupStyle({ gap: 12, paddingBottom: 18 })}>
              {/* Avatar — tap the purple badge to pick a new picture (the same
                  Cloudinary upload the profile avatar uses). */}
              <View style={borderlessPopupStyle(styles.editAvatarRow)}>
                <View style={borderlessPopupStyle(styles.editAvatarWrap)}>
                  <Avatar authorId={resolvedId || undefined} size={72} imageUrl={profile?.avatar_url} ring={false} />
                  <Pressable
                    onPress={() => void pickAvatar()}
                    style={borderlessPopupStyle(styles.editAvatarBadge)}
                    accessibilityRole="button"
                    accessibilityLabel="Change profile picture"
                  >
                    {uploadingAvatar ? (
                      <Spinner size="small" color={COLORS.contrast} />
                    ) : (
                      <Ionicons name="image-outline" size={15} color={COLORS.contrast} />
                    )}
                  </Pressable>
                </View>
              </View>

              <Field
                label="DISPLAY NAME"
                value={displayName}
                onChangeText={setDisplayName}
                placeholder="What people call you"
                autoCapitalize="words"
                /* 50, the web form's cap: a name accepted on the website must
                   not be truncated by the phone. */
                maxLength={50}
              />

              {/* USERNAME — editable, exactly as it is on the web. The filter
                  runs on every keystroke (lowercased, [a-z0-9_.], 24 max) so
                  what the preview shows is what the database will accept, and
                  the availability line answers the question the web form only
                  answers after a failed save. */}
              <Field
                label="USERNAME"
                icon="at-outline"
                value={username}
                onChangeText={(value) => setUsername(sanitizeUsername(value).slice(0, USERNAME_MAX))}
                placeholder="username"
                autoCapitalize="none"
                autoComplete="username"
                maxLength={USERNAME_MAX}
                error={usernameFieldError}
              />

              {/* The link this handle produces. It is the reason the field is
                  editable at all: the username IS the address people whisper
                  to, so it has to be changeable here rather than on a website
                  the phone cannot reach. */}
              <View style={borderlessPopupStyle(styles.editLinkRow)}>
                <Ionicons name="link-outline" size={13} color={COLORS.subtle} />
                <Text style={styles.editLinkText} numberOfLines={1}>
                  {whisperLinkLabel(trimmedUsername || profile?.username)}
                </Text>
                {usernameChanged && !usernameError ? (
                  usernameChecking ? (
                    <Text style={styles.editLinkChecking}>Checking…</Text>
                  ) : usernameTaken ? null : (
                    <Text style={styles.editLinkFree}>
                      <Ionicons name="checkmark" size={11} color={COLORS.success} /> available
                    </Text>
                  )
                ) : null}
              </View>

              <Field
                label="BIO"
                value={bio}
                onChangeText={(value) => setBio(value.slice(0, BIO_LIMIT))}
                placeholder="A line about you"
                multiline
                maxLength={BIO_LIMIT}
              />
              <Text style={styles.counter}>
                {bio.length}/{BIO_LIMIT}
              </Text>

              <GradientButton
                label="Save changes"
                size="lg"
                fullWidth
                loading={saving}
                disabled={saving}
                onPress={() => void save()}
              />
            </View>
          </Sheet> : null}
        </>
      ) : optionsSheetMounted ? (
        /* --- USER: the /u sheet — the web profile action set ------------ */
        <Sheet
          visible={optionsSheet}
          onClose={() => setOptionsSheet(false)}
          title={anonymousOther ? fallbackName : `@${profile?.username ?? "profile"}`}
        >
          <View style={borderlessPopupStyle({ paddingBottom: 10 })}>
            {/* The web's one click-to-sign-in surface, kept line for line: a
                session-less reader gets this row *instead of* the action set,
                because share/report/block all need an account to mean anything.
                (`components/profile/ProfileOptionsSheet.tsx`, `blocked === null`
                branch.) */}
            {!viewerId ? (
              <SheetRow
                icon="person-add-outline"
                label="Sign in"
                detail="To add, report or block this user"
                showChevron={false}
                onPress={() => {
                  setOptionsSheet(false);
                  router.push(ROUTES.LOGIN);
                }}
              />
            ) : null}
            {viewerId ? (
            <>
            <SheetRow
              icon="share-social-outline"
              label="Share profile"
              detail="Share this profile"
              showChevron={false}
              onPress={() => {
                setOptionsSheet(false);
                void Share.share({
                  message: `${fallbackName} on Whisper\n${apiBase()}/people/${resolvedId}`,
                }).catch(() => {});
              }}
            />
            <SheetRow
              icon="flag-outline"
              label="Report user"
              detail="Send to moderators"
              showChevron={false}
              onPress={reportUser}
            />
            <SheetRow
              icon={blockedByMe ? "shield-checkmark-outline" : "ban-outline"}
              label={blockBusy ? "Working..." : blockedByMe ? "Unblock" : "Block"}
              danger={!blockedByMe}
              detail={
                blockedByMe
                  ? "Messages, calls and the friendship resume"
                  : "Pauses messages and calls; the friendship waits"
              }
              showChevron={false}
              onPress={blockUserAction}
            />
            </>
            ) : null}
          </View>
        </Sheet>
      ) : null}</MotionPresence>

      <MotionPresence>{mode === "user" && reportSheetMounted ? (
        <Sheet
          visible={reportSheet}
          onClose={() => setReportSheet(false)}
          title="Report this account"
          subtitle="Choose the reason that best describes the concern."
          scroll
        >
          <View style={borderlessPopupStyle({ paddingBottom: 10 })}>
            {USER_REPORT_REASONS.map(({ key, label }) => (
              <SheetRow
                key={key}
                icon="flag-outline"
                label={reportBusy ? "Sending report…" : label}
                showChevron={false}
                onPress={() => void submitReportReason(key)}
              />
            ))}
          </View>
        </Sheet>
      ) : null}</MotionPresence>

      {/* --- POST MENU: every row opens it; who may see what is decided
             here, from the row's author vs the viewer — never by gesture. */}
      <MotionPresence>{postMenuMounted ? <Sheet
        visible={Boolean(menuPost)}
        onClose={() => setMenuPost(null)}
        title={menuPost && viewerId && menuPost.author_id === viewerId ? "Your whisper" : "Whisper"}
      >
        {menuPost && (
          <View style={borderlessPopupStyle({ paddingBottom: 10 })}>
            {/* Offered only where the server would accept it: own whisper,
                nothing in flight, and a deployment that has `profile_pins` at
                all. A reply can be pinned too — X allows it, and the row
                keeps its "Reply to" line under "Pinned". */}
            {viewerId && menuPost.author_id === viewerId && pins.available && canPinPost(menuPost, viewerId, viewerVerified) ? (
              <SheetRow
                icon={pins.postIds.includes(menuPost.id) ? "pin" : "pin-outline"}
                label={pinMenuLabel(pins.postIds.includes(menuPost.id))}
                detail={PIN_DETAIL}
                onPress={() => {
                  const target = menuPost;
                  setMenuPost(null);
                  if (target) void togglePin(target);
                }}
              />
            ) : null}
            <SheetRow
              icon="chatbubbles-outline"
              label="Open the thread"
              detail={`${menuPost.reply_count ?? 0} replies`}
              onPress={() => {
                const target = menuPost;
                setMenuPost(null);
                if (target) {
                  router.push({ pathname: "/whisper-detail", params: { postId: target.id } });
                }
              }}
            />
            <SheetRow
              icon="link-outline"
              label="Copy link"
              onPress={() => {
                const target = menuPost;
                setMenuPost(null);
                if (target) void copyRowLink(target);
              }}
            />
            <SheetRow
              icon="share-social-outline"
              label="Share it"
              onPress={() => {
                const target = menuPost;
                setMenuPost(null);
                if (target) void shareRow(target);
              }}
            />
            {/* Visitor actions. Report routes into the account report sheet,
                which exists in other-user mode and names the profile's
                subject — offered only for the subject's own rows. */}
            {viewerId && menuPost.author_id !== viewerId ? (
              <>
                {mode === "user" && menuPost.author_id === resolvedId ? (
                  <SheetRow
                    icon="flag-outline"
                    label="Report"
                    detail="Anonymous. They never see who reported."
                    onPress={() => {
                      setMenuPost(null);
                      setReportSheet(true);
                    }}
                  />
                ) : null}
                <SheetRow
                  icon="shield-outline"
                  label="Block"
                  danger
                  detail="They can't see you either"
                  onPress={() => {
                    const target = menuPost;
                    setMenuPost(null);
                    if (!target) return;
                    void blockUser(target.author_id)
                      .then(() => showToast("Blocked.", { variant: "subtle" }))
                      .catch(() => showToast("Couldn't block that account.", { variant: "error" }));
                  }}
                />
              </>
            ) : null}
            {viewerId && menuPost.author_id === viewerId ? (
              <SheetRow
                icon="trash-outline"
                label="Delete"
                danger
                detail="This cannot be undone"
                onPress={() => {
                  setDeleteTarget(menuPost);
                  setMenuPost(null);
                }}
              />
            ) : null}
          </View>
        )}
      </Sheet> : null}</MotionPresence>

      {repostMenu?.scope===profileScope ? <FeedRepostMenu visible={repostMenu.open} reposted={Boolean(repostedMap[repostMenu.post.id])}
        onClose={()=>setRepostMenu(current=>current?{...current,open:false}:null)}
        onRepost={()=>void handleRepost(repostMenu.post)}
        onQuote={()=>router.push({pathname:"/create-whisper",params:{quotePostId:repostMenu.post.id,quoteBody:repostMenu.post.body.slice(0,120)}})}
        onInteractions={()=>setInteractionPost({post:repostMenu.post,scope:profileScope})} /> : null}
      <FeedInteractionsSheet post={interactionPost?.scope===profileScope?interactionPost.post:null} onClose={()=>setInteractionPost(null)} />

    </Screen>
  );
}

const makeProfileStyles = () => StyleSheet.create({
  /* The blocked CTA is a BUTTON, not a shape: the same 38pt height and 12pt
     radius as the gradient whisper button it replaces, so the row keeps one
     geometry whether or not the block stands. It used to be `height: "100%"`
     inside a parent with no height of its own (indefinite — so it collapsed to
     the text) plus `borderRadius: 999`, which is what read as a long red
     smear across the profile instead of the word "Blocked". */
  ctaBlockedFill: {
    height: 38,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.danger,
    backgroundColor: COLORS.dangerSoft,
  },
  ctaBlockedText: { color: COLORS.danger, fontSize: 13, fontWeight: "700" },
  /* Let Screen's shared web-parity canvas show through the profile content. */
  base: { flex: 1, backgroundColor: "transparent" },

  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 10,
    paddingTop: 8,
    paddingBottom: 4,
  },
  topTitle: { color: COLORS.text, fontSize: 15, fontWeight: "700", marginHorizontal: 8, flexShrink: 1 },

  list: { paddingBottom: TAB_BAR_SPACE + 40 },
  gridRow: { gap: 8, paddingHorizontal: 16, marginBottom: 10 },
  skeletonWrap: { paddingHorizontal: 16, paddingTop: 14, gap: 10 },
  /* `mt-6 px-6 py-10`. */
  profileEmptyWrap: { width: "100%", paddingHorizontal: 24, paddingTop: 24, paddingBottom: 20 },
  profileEmptyCard: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "transparent",
  },
  profileEmptyTitle: { color: COLORS.text, fontSize: 14, fontWeight: "700", marginTop: 12, textAlign: "center" },
  /* `mt-1 max-w-[280px] text-[12.5px]` — the profile's own detail register,
     one step under the site's 13pt body. */
  profileEmptyBody: {
    color: COLORS.muted,
    fontSize: 12.5,
    lineHeight: 19,
    textAlign: "center",
    marginTop: 4,
    maxWidth: 280,
  },

  identity: { alignItems: "center", marginTop: -40, paddingHorizontal: 16, zIndex: 5 },
  avatarRingWrap: { position: "relative" },
  avatarRing: {
    width: 88,
    height: 88,
    borderRadius: 44,
    padding: 3,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarInner: {
    width: 82,
    height: 82,
    borderRadius: 41,
    borderWidth: 3,
    borderColor: COLORS.background,
    backgroundColor: COLORS.background,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  cameraBadge: {
    position: "absolute",
    right: -2,
    bottom: -2,
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2.5,
    borderColor: COLORS.background,
    alignItems: "center",
    justifyContent: "center",
  },

  nameRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 15 },
  name: { color: COLORS.text, fontSize: 22, fontWeight: "700", letterSpacing: -0.55, maxWidth: "80%" },
  verifiedMark: {
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  handle: { color: COLORS.info, fontSize: 14, fontWeight: "500", marginTop: 5 },
  bioText: {
    color: COLORS.muted,
    fontSize: 13,
    lineHeight: 21,
    textAlign: "center",
    marginTop: 8,
    paddingHorizontal: 10,
  },
  bioMore: { color: COLORS.cyan, fontWeight: "600" },

  statsWrap: { marginHorizontal: 16, marginTop: 16 },

  verifyRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginHorizontal: 16,
    marginTop: 12,
    backgroundColor: COLORS.cyanSoft,
    borderWidth: 0,
    borderColor: GLASS.borderStrong,
    borderRadius: 17,
    overflow: "hidden",
    paddingHorizontal: 14,
    paddingVertical: 10,
  },

  /* The blocked state, as a banner that reads as a card: 14pt radius, a 1px
     error-tinted rim, a soft error wash — the same material the verified row
     wears in cyan. Sized by its copy, not stretched edge to edge. */
  blockedBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginHorizontal: 16,
    marginTop: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: COLORS.danger,
    backgroundColor: COLORS.dangerSoft,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  blockedBannerIcon: {
    width: 30,
    height: 30,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.dangerSoft,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    flexShrink: 0,
  },
  blockedBannerText: { flex: 1, gap: 2, minWidth: 0 },
  blockedBannerTitle: { color: COLORS.danger, fontSize: 13, fontWeight: "800" },
  blockedBannerBody: { color: COLORS.muted, fontSize: 11.5, lineHeight: 16 },
  blockedUnblock: {
    flexShrink: 0,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.danger,
    backgroundColor: GLASS.buttonSecondary.bg,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  blockedUnblockText: { color: COLORS.danger, fontSize: 12, fontWeight: "800" },
  verifyRowSoon: {
    backgroundColor: COLORS.warningSoft,
    borderColor: GLASS.borderStrong,
  },
  /* Declined and lapsed are not "not verified yet", so they do not wear the
     apply row's cyan: the row tints to the verdict it is reporting. */
  verifyRowRejected: {
    backgroundColor: COLORS.dangerSoft,
    borderColor: COLORS.danger,
  },
  verifyRowExpired: {
    backgroundColor: COLORS.warningSoft,
    borderColor: GLASS.borderStrong,
  },
  verifyRowIcon: {
    width: 42,
    height: 42,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  verifyRowText: { flex: 1, minWidth: 0 },
  verifyTitleLine: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  verifyRowTitle: { color: COLORS.text, fontSize: 13, fontWeight: "700", flexShrink: 1 },
  verifyRowSub: { color: COLORS.muted, opacity: 1, fontSize: 11.5, marginTop: 2 },
  renewInline: { flexDirection: "row", alignItems: "center", gap: 3 },
  /* A deadline is a status, not a brand moment: the amber stays semantic and
     theme-mapped (the light theme's amber is deeper so it reads on white). */
  renewChipText: { color: COLORS.warning, fontSize: 11, fontWeight: "700" },

  actions: { flexDirection: "row", gap: 8, marginHorizontal: 16, marginTop: 12, alignItems: "center" },
  analyticsButton: { flex: 1 },
  analyticsBorder: { borderRadius: 15, padding: 0 },
  analyticsInner: {
    height: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    borderRadius: 15,
    backgroundColor: "transparent",
  },
  analyticsText: { color: COLORS.contrast, fontSize: 13.5, fontWeight: "700" },
  squareGhost: {
    width: 48,
    height: 48,
    borderRadius: 14,
    overflow: "hidden",
    backgroundColor: COLORS.card,
    borderWidth: 0,
    borderColor: GLASS.buttonSecondary.border,
    alignItems: "center",
    justifyContent: "center",
  },
  ctaButton: { flex: 1, borderRadius: 12, overflow: "hidden" },
  ctaFill: {
    height: 38,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  ctaContent: { flexDirection: "row", alignItems: "center", gap: 6 },
  ctaText: { color: COLORS.contrast, fontSize: 13, fontWeight: "600" },
  selfButton: {
    flex: 1,
    height: 38,
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: COLORS.card,
    borderWidth: 1,
    borderColor: GLASS.buttonSecondary.border,
    alignItems: "center",
    justifyContent: "center",
  },
  selfButtonContent: { flexDirection: "row", alignItems: "center", gap: 6 },
  selfButtonText: { color: COLORS.textSoft, fontSize: 12.5, fontWeight: "600" },

  linkRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 58,
    marginHorizontal: 16,
    marginTop: 10,
    backgroundColor: COLORS.surfaceSolid,
    borderWidth: 0,
    borderColor: GLASS.buttonSecondary.border,
    borderRadius: 17,
    overflow: "hidden",
    paddingLeft: 10,
    paddingRight: 12,
    paddingVertical: 10,
  },
  linkIcon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  linkText: { flex: 1, color: COLORS.info, fontSize: 14, fontWeight: "600" },
  copyPill: {
    flexDirection: "row", alignItems: "center", gap: 6, minHeight: 40,
    backgroundColor: COLORS.card,
    borderWidth: 0,
    borderColor: GLASS.border,
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  copyPillText: { color: COLORS.textSoft, fontSize: 12, fontWeight: "700" },

  tabBarWrap: { marginHorizontal: 16, marginTop: 20 },

  counter: { color: COLORS.subtle, fontSize: 11.5, textAlign: "right" },

  /* --- Edit profile dialog (centered, per the web modal) -------------- */
  editAvatarRow: { alignItems: "center", paddingVertical: 6 },
  editAvatarWrap: { position: "relative" },
  /* The purple image-picker badge at the avatar's bottom-right, rimmed in the
     dialog surface so it reads as punched through it. */
  editAvatarBadge: {
    position: "absolute",
    right: -2,
    bottom: -2,
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: COLORS.cyan,
    borderWidth: 3,
    borderColor: COLORS.background,
    alignItems: "center",
    justifyContent: "center",
  },

  /* The link preview under the username field: the address the handle
     produces, and whether the handle is still free. */
  editLinkRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: -6, paddingHorizontal: 2 },
  editLinkText: { flex: 1, color: COLORS.muted, fontSize: 11.5, fontWeight: "600" },
  editLinkChecking: { color: COLORS.subtle, fontSize: 11, fontWeight: "600" },
  editLinkFree: { color: COLORS.success, fontSize: 11, fontWeight: "800" },
});

