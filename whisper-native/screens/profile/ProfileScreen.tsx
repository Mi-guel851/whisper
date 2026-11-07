import { useFeedImpressionTracker } from "@/lib/useFeedImpressions";
import { scheduleUiWork } from "@/lib/uiWork";
import { subscriptionTopic } from "@/lib/realtime";
import { FlashList } from "@shopify/flash-list";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { router, useFocusEffect } from "expo-router";
import { fetchWallet } from "@/lib/coins";
import type { Wallet } from "@/lib/types";
import * as Clipboard from "expo-clipboard";
import * as ImagePicker from "expo-image-picker";
import { BlurView } from "expo-blur";
import { BLUR_METHOD } from "@/lib/blur";
import { LinearGradient } from "expo-linear-gradient";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  Alert,
  AppState,
  Pressable,
  RefreshControl,
  Share,
  StyleSheet,
  Text,
  View,
  ScrollView,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AccountOptionsSheet } from "@/screens/profile/AccountOptionsSheet";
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
import { GhostMark } from "@/components/Logo";
import { CoinsGlyph } from "@/components/CoinsGlyph";
import { Field } from "@/components/Input";
import { IconButton, GradientButton } from "@/components/GradientButton";
import { BackButton } from "@/components/ui/BackButton";
import { EmptyState, LoadingScreen, Screen, SkeletonRow } from "@/components/Screen";
import { ConfirmSheet, Sheet, SheetRow } from "@/components/Sheet";
import { FeedRepostMenu } from "@/components/feed/FeedRepostMenu";
import { FeedInteractionsSheet } from "@/components/feed/FeedInteractionsSheet";
import { VerificationSheet } from "@/screens/profile/VerificationSheet";
import { formatVerifiedUntil, fetchMyVerificationStatus, type VerificationStatus } from "@/lib/verification";
import { accountSnapshotFor, patchAccountProfile, setAccountBalance, setAccountVerification } from "@/lib/account";
import { shouldRevalidate } from "@/lib/freshness";
import {
  apiBase,
  fetchMyPosts,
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
import { SendWhisperSheet } from "@/components/SendWhisperCard";
import { BeforeYouWhisperModal } from "@/components/ui/BeforeYouWhisperModal";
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
  sanitizeUsername,
  saveProfile,
  validateUsername,
  whisperLink,
  whisperLinkLabel,
  fetchPublicLinkIdentity,
  type PublicLinkIdentity,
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
  /** This is the whisper that opens the profile. */
  pinned?: boolean;
};

export type ProfileScreenProps = {
  verificationRequest?: string;
  /** Other-user mode: the profile id (the /u route's `userId` param). */
  userId?: string;
  /** Other-user mode: resolve by @username instead (the /u `username` param). */
  username?: string;
  /** Opens the anonymous-whisper sheet, matching `/u/<name>?send=1`. */
  openSend?: boolean;
  /** True only for the public shared-link route `/u/<username>`. */
  publicLinkIdentity?: boolean;
};

export default function ProfileScreen({ userId: subjectIdProp, username: usernameParam, openSend = false, publicLinkIdentity = false, verificationRequest }: ProfileScreenProps) {
  const styles = useStyles(makeProfileStyles);
  const trackVisible = useFeedImpressionTracker((item) => item?.post?.id ?? null);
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
  const profileLoadRequest = useRef(0);
  const profileFocused = useRef(false);
  // Never reveal public-link identity while auth is still hydrating. A signed-in
  // viewer can open the link before the persisted session reaches this screen.
  const showPublicIdentity = mode === "user" && publicLinkIdentity && !sessionLoading && !viewerId;
  const anonymousOther = mode === "user"; // public links cannot reveal private display_name
  /* The gated public-link identity. The DATABASE decides whether the gate
     opens: a signed-in visitor inside the app keeps the anonymous handle,
     an outside guest is answered with the real name only when the owner
     opted in. A failed read stays null — never a fallback to some other
     route to a name. */
  const [publicIdentity, setPublicIdentity] = useState<PublicLinkIdentity | null>(null);

  const [subjectId, setSubjectId] = useState("");
  const [profile, setProfile] = useState<Profile | null>(null);
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const [posts, setPosts] = useState<FeedPost[]>([]);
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
  const [activeTab, setActiveTab] = useState<ProfileTabKey>("whispers");
  const [loading, setLoading] = useState(true);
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
  const likeSyncRef = useRef<(ids: string[]) => void>(() => {});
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
  const [sendSheet, setSendSheet] = useState(false);
  const [showBeforeWhisper, setShowBeforeWhisper] = useState(false);
  const [blockedByMe, setBlockedByMe] = useState(false);
  const [blockBusy, setBlockBusy] = useState(false);

  const accountSheetMounted = useOpenedOnce(accountSheet);
  const verificationSheetMounted = useOpenedOnce(verificationSheet);
  const deleteSheetMounted = useOpenedOnce(Boolean(deleteTarget));
  const editSheetMounted = useOpenedOnce(editing);
  const optionsSheetMounted = useOpenedOnce(optionsSheet);
  const guidanceMounted = useOpenedOnce(showBeforeWhisper);
  const reportSheetMounted = useOpenedOnce(reportSheet);
  const postMenuMounted = useOpenedOnce(Boolean(menuPost));
  const sendSheetMounted = useOpenedOnce(sendSheet);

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
    sendIntentOpened.current = false;
    setPins({ postIds: [], available: true });
    setPinnedExtras([]);
    setLikedMap({});
    setLikeCountMap({});
    setRepostedMap({});
    setRepostMenu(null); setInteractionPost(null); pendingReposts.current.clear();
    setRepostCounts({});
    setSavedMap({});
    setSavedRows([]);
    setActiveTab("whispers");
    setFriendState(null);
    setBlockedByMe(false);
    setWallet(null);
    setLoadFailed(false);
    setLoading(true);
  }, [profileScope]);
  const sendIntentOpened = useRef(false);

  const requestWhisper = useCallback(async () => {
    let hasSeenGuidance = false;
    try {
      hasSeenGuidance = (await AsyncStorage.getItem("whisper_before_shown")) === "true";
    } catch (cause) {
      console.warn("[profile] couldn't read before-whisper preference:", cause);
    }
    if (hasSeenGuidance) setSendSheet(true);
    else setShowBeforeWhisper(true);
  }, []);

  const dismissBeforeWhisper = useCallback(async () => {
    try {
      await AsyncStorage.setItem("whisper_before_shown", "true");
    } catch (cause) {
      console.warn("[profile] couldn't save before-whisper preference:", cause);
    }
    setShowBeforeWhisper(false);
    setSendSheet(true);
  }, []);

  /* `/u/<name>?send=1` — show the safety note on first use, then open the
     existing Cloudinary/Supabase whisper composer without bypassing its flow. */
  useEffect(() => {
    if (!openSend || sendIntentOpened.current || mode !== "user" || !profile || !resolvedId
      || loadedScopeRef.current !== profileScope || profile.id !== resolvedId) return;
    sendIntentOpened.current = true;
    if (isSelfView) return;
    void requestWhisper();
  }, [openSend, mode, profile, profileScope, resolvedId, isSelfView, requestWhisper]);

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
      setStats((current) => ({
        whispers: next.whispers ?? current.whispers,
        friends: next.friends ?? current.friends,
        reactions: next.reactions ?? current.reactions,
        views: next.views ?? current.views,
      }));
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
    }
  }, []);

  /* Whose whisper opens this profile. `loadProfilePin` never throws, and a
     missing `profile_pins` comes back as `available: false`, which is what hides
     the pin option instead of offering one that would fail when tapped. */
  const loadPin = useCallback(async (id: string) => {
    const scope = profileScopeRef.current;
    try {
      const next = await loadProfilePins(id);
      if (scope === profileScopeRef.current) setPins(next);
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
  const loadRef = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    const subjectId = profile?.id ?? resolvedId ?? subjectIdProp ?? null;
    if (!subjectId) return undefined;
    const visibleIds = () => new Set(postsRef.current.map((post) => post.id));
    let reloadTimer: ReturnType<typeof setTimeout> | null = null;
    let statsTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleStats = () => {
      if (statsTimer) return;
      statsTimer = setTimeout(() => {
        statsTimer = null;
        void loadStats(subjectId, postsRef.current);
      }, 1200);
    };
    const scheduleReload = () => {
      if (reloadTimer) return;
      /* Debounced: a burst of inserts must not stampede the profile fetch. */
      reloadTimer = setTimeout(() => {
        reloadTimer = null;
        void loadRef.current();
      }, 400);
    };
    const channel = supabase
      .channel(subscriptionTopic(`profile-live-${subjectId}`))
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "public_feed_posts",
          filter: `author_id=eq.${subjectId}`,
        },
        (payload) => {
          if (payload.eventType === "INSERT") {
            scheduleReload();
            return;
          }
          if (payload.eventType === "DELETE") {
            const id = (payload.old as { id?: string } | null)?.id;
            if (id) setPosts((current) => current.filter((post) => post.id !== id));
            scheduleReload();
            return;
          }
          const row = payload.new as FeedPost | null;
          if (!row?.id) return;
          scheduleStats();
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
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "public_feed_likes" },
        (payload) => {
          const row = (payload.eventType === "DELETE" ? payload.old : payload.new) as
            | { post_id?: string; user_id?: string }
            | null;
          const postId = row?.post_id;
          if (!postId || !visibleIds().has(postId)) return;
          // Read absolute counts: post updates and like events may both arrive,
          // and incrementing for each delivery double-counts or loses deletes.
          likeSyncRef.current([postId]);
          scheduleReload();
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "public_feed_reposts" },
        (payload) => {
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
      )
      .subscribe();
    return () => {
      if (reloadTimer) clearTimeout(reloadTimer);
      if (statsTimer) clearTimeout(statsTimer);
      void supabase.removeChannel(channel);
    };
  }, [profile?.id, resolvedId, subjectIdProp, viewerId, loadStats]);

  const load = useCallback(async () => {
    const request = ++profileLoadRequest.current;
    const stillCurrent = () => profileScopeRef.current === profileScope && profileLoadRequest.current === request;
    // Posts and the profile header settle independently. A slow profile query
    // must not keep an already-returned timeline behind a spinner (or vice versa).
    const startPosts = (id: string) => (viewerId === id ? fetchMyPosts(id, 40) : Promise.resolve([])).then((rawMine) => {
      if (!stillCurrent()) return;
      const mine = renderableFeedRows(rawMine);
      setPosts(mine);
      likeSyncRef.current(mine.map((post) => post.id));
      void ensureAnonNames(mine.map((post) => post.author_id));
      setPostsUnavailable(false);
      setPostsPending(false);
    }).catch(() => {
      if (!stillCurrent()) return;
      setPostsUnavailable(true);
      setPostsPending(false);
    });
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
        const postsRequest = startPosts(viewerId);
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
        void loadSaved();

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
      const row = safeProfile(await fetchProfile(id), id);
      if (!stillCurrent()) return;
      loadedScopeRef.current = profileScope;
      setLoadFailed(false);
      setProfile(row);
      setLoading(false);
      /* The gate. This RPC is the only route to a real display name on a
         public link, and the server decides whether it opens. */
      if (usernameParam) {
        const identity = await fetchPublicLinkIdentity(usernameParam);
        if (!stillCurrent()) return;
        setPublicIdentity(identity);
      } else {
        setPublicIdentity(null);
      }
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
  useReconnect(useCallback(() => { void load(); }, [load]));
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
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => { if (state === "active" && profileFocused.current) void loadRef.current(); });
    const timer = setInterval(() => { if (AppState.currentState === "active" && profileFocused.current) void loadRef.current(); }, 120_000);
    return () => { sub.remove(); clearInterval(timer); };
  }, []);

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
      if (!shouldRevalidate(focusLoadedAt.current, 15_000)) return () => { profileFocused.current = false; };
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

  /* Replies: resolve the parent posts' authors so the attribution header can
     say who a reply went to. Parents past their week-long window are gone from
     the table — those cards fall back to a plain "Reply" label. */
  const replyPosts = useMemo(() => posts.filter((post) => Boolean(post.parent_post_id) && !post.profile_reposted), [posts]);
  const topPosts = useMemo(() => posts.filter((post) => !post.parent_post_id || post.profile_reposted), [posts]);
  const mediaPosts = useMemo(() => posts.filter((post) => post.has_image && !post.profile_reposted), [posts]);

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
      likeSyncRef.current([post.id]);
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
    if (!deleteTarget) return;
    setDeleting(true);

    try {
      const { data, error } = await supabase.rpc("delete_own_feed_post", { p_post_id: deleteTarget.id });
      if (error) throw error;
      const result = data as { success?: boolean; error?: string } | null;
      if (result?.success !== true) {
        showToast(result?.error === "forbidden" ? "You can only delete your own posts."
          : result?.error === "unauthorized" ? "Not authenticated."
          : result?.error === "not_found" ? "Post not found."
          : "Couldn't delete that post.", { variant: "error" });
        return;
      }
    } catch {
      showToast("Couldn't delete that post.", { variant: "error" });
      return;
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
    }

    setPosts((current) => current.filter((post) => post.id !== deleteTarget.id));
    /* The database cascades the pin away with the whisper; this is the same
       answer for the copy already on screen. */
    setPins((current) => ({
      ...current,
      postIds: current.postIds.filter((id) => id !== deleteTarget.id),
    }));
    setStats((current) => ({
      ...current,
      whispers: current.whispers === null ? null : Math.max(0, current.whispers - 1),
    }));
    showToast("Whisper deleted", { variant: "subtle" });
  };

  const openThread = (postId: string) =>
    router.push({ pathname: "/whisper-detail", params: { postId } });

  /* Other-user actions — the old /u screen's sheet, same queries. */

  const sendAnonymous = () => {
    vibrate("tap");
    /* The write is a pop-up now — the centred glass card the web sheet wears,
       not a route push: the profile stays under the glass, which is what
       makes the material read as glass. */
    void requestWhisper();
  };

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

  const onBellPress = async () => {
    if (!viewerId || !resolvedId) return;
    vibrate("tap");

    if (friendState === "friends") {
      showToast("You're already friends", { variant: "subtle" });
      return;
    }
    if (friendState === "pending") {
      showToast("Friend request already sent", { variant: "subtle" });
      return;
    }

    const result = await sendFriendRequest(viewerId, resolvedId);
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
  const revealedName = showPublicIdentity ? publicIdentity?.display_name?.trim() ?? null : null;
  const name = revealedName ?? fallbackName;
  const bioLong = (profile?.bio ?? "").length > 90;

  const tabList = useMemo(
    () => (mode === "user" ? PROFILE_TABS.filter((tab) => tab.key !== "saved") : PROFILE_TABS),
    [mode]
  );

  const tabRows: TabRow[] = useMemo(() => {
    if (!viewerId || resolvedId !== viewerId) return [];
    if (activeTab === "media") {
      return mediaPosts.map((post) => ({ key: post.id, post, uri: post.image_preview ?? null }));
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
  const visibleIdsKey = tabRows.map((row) => row.post.id).join("|");
  const authorIdsKey = [...new Set(tabRows.map((row) => row.post.author_id).filter(Boolean))].join("|");
  useSyncExternalStore(subscribeAnonNames, anonNamesVersion, anonNamesVersion);
  useEffect(() => { if (authorIdsKey) void ensureAnonNames(authorIdsKey.split("|")); }, [authorIdsKey]);
  const syncLikes = useCallback((ids: string[]) => {
    const scope = profileScopeRef.current;
    const revisions = Object.fromEntries(ids.map((id) => [id, likeRevisions.current[id] ?? 0]));
    const requests = Object.fromEntries(ids.map((id) => [id, likeRequests.current[id] = (likeRequests.current[id] ?? 0) + 1]));
    void fetchProfileLikeSnapshots(ids, viewerId).then((snapshots) => {
      if (scope !== profileScopeRef.current) return;
      const usable = Object.entries(snapshots).filter(([id]) => !pendingLikes.current.has(id) && (likeRevisions.current[id] ?? 0) === revisions[id] && likeRequests.current[id] === requests[id]);
      setLikeCountMap((current) => {
        const next = { ...current };
        for (const [id, snapshot] of usable) if (snapshot.count !== null) next[id] = snapshot.count;
        return next;
      });
      setLikedMap((current) => {
        const next = { ...current };
        for (const [id, snapshot] of usable) if (snapshot.liked !== null) next[id] = snapshot.liked;
        return next;
      });
    }).catch((error) => console.warn("[profile] likes sync failed:", error));
  }, [viewerId]);
  likeSyncRef.current = syncLikes;
  useEffect(() => { if (visibleIdsKey) syncLikes(visibleIdsKey.split("|")); }, [visibleIdsKey, syncLikes]);

  useEffect(() => {
    if (!viewerId) return;
    const ids = tabRows.map((row) => row.post.id);
    if (ids.length === 0) return;
    let alive = true;
    const scope = profileScopeRef.current;
    void (async () => {
      const [reposts, saves] = await Promise.all([
        fetchRepostStates(ids, viewerId),
        supabase
          .from("public_feed_saves")
          .select("post_id")
          .eq("user_id", viewerId)
          .in("post_id", ids),
      ]);
      if (!alive || scope !== profileScopeRef.current) return;
      const reposted: Record<string, boolean> = {};
      reposts.mine.forEach((id) => {
        reposted[id] = true;
      });
      const saved: Record<string, boolean> = {};
      ((saves.data ?? []) as { post_id: string }[]).forEach((row) => {
        saved[row.post_id] = true;
      });
      setRepostedMap(current=>{
        const next={...current};
        for(const id of ids)if(reposts.counts[id]!==undefined&&!pendingReposts.current.has(`${profileScope}:${id}`))next[id]=Boolean(reposted[id]);
        return next;
      });
      setRepostCounts(current=>{
        const next={...current};for(const id of ids)if(reposts.counts[id]!==undefined&&!pendingReposts.current.has(`${profileScope}:${id}`))next[id]=reposts.counts[id];return next;
      });
      setSavedMap(saved);
    })().catch(() => {
      // These are optional row decorations; a failed read must not crash Profile.
    });
    return () => {
      alive = false;
    };
  }, [tabRows, viewerId]);

  const ownEmptyState = (
    <View style={styles.profileEmptyWrap}>
      <View style={styles.profileEmptyCard}>
        <BlurView
          intensity={GLASS.blurIntensity}
          tint={GLASS.tint}
          blurMethod={BLUR_METHOD}
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.profileEmptyIcon}>
          <GhostMark size={38} />
        </View>
        <Text style={styles.profileEmptyTitle}>No whispers yet</Text>
        <Text style={styles.profileEmptyBody}>Whispers posted to the public feed will appear here.</Text>
      </View>
    </View>
  );

  const emptyState = loading ? (
    <PublicFeedSkeleton count={2} />
  ) : activeTab === "whispers" && mode === "own" ? (
    ownEmptyState
  ) : activeTab === "whispers" ? (
    <EmptyState
      icon="sparkles-outline"
      title="No whispers yet"
      body={`${name} hasn't posted to the feed.`}
      actionLabel={isSelfView ? "Write one" : undefined}
      onAction={isSelfView ? () => router.push("/create-whisper") : undefined}
    />
  ) : activeTab === "replies" ? (
    <EmptyState icon="chatbubbles-outline" title="No replies yet" body="Answers to other whispers land here." />
  ) : activeTab === "saved" ? (
    savedUnavailable ? (
      <EmptyState
        icon="cloud-offline-outline"
        title="Saves unavailable"
        body="This server doesn't have saved posts yet."
      />
    ) : (
      <EmptyState
        icon="bookmark-outline"
        title="Nothing saved yet"
        body="Tap the bookmark on any whisper to keep it here."
      />
    )
  ) : (
    <EmptyState icon="images-outline" title="No media yet" body="Photo whispers appear here." />
  );

  /* ------------------------------------------------------------------ */
  /* Header                                                             */
  /* ------------------------------------------------------------------ */

  const statsItems: ProfileStat[] = [
    { key: "whispers", label: "Whispers", value: stats.whispers },
    {
      key: "friends",
      label: "Friends",
      value: stats.friends,
      onPress:
        mode === "own"
          ? () => router.push({ pathname: "/friends", params: { tab: "friends" } })
          : undefined,
    },
    { key: "reactions", label: "Reactions", value: stats.reactions },
  ];

  const header = (
    <View>
      {/* --- COVER ----------------------------------------------------- */}
      {mode === "own" ? (
        <CoverBanner
          height={140}
          onPress={() => showToast("Cover photo coming soon", { variant: "subtle" })}
          showEdit
          insetTop={insets.top + 8}
          onEditPress={openEditor}
          overlay={
            <BackButton
              onPress={() => {
                if (router.canGoBack && router.canGoBack()) router.back();
                else router.replace("/(tabs)/feed");
              }}
              /* The banner is always dark, so the arrow reads the theme's
                 constant white chrome (`--brand-ink`), not a page token. */
              color={COLORS.brandInk}
            />
          }
        />
      ) : (
        <CoverBanner height={140} showEdit={false} />
      )}

      {/* --- IDENTITY -------------------------------------------------- */}
      <View style={styles.identity}>
        <Pressable
          onPress={mode === "own" ? () => void pickAvatar() : undefined}
          disabled={mode !== "own"}
          accessibilityLabel={mode === "own" ? "Change your avatar" : undefined}
        >
          <View style={styles.avatarRingWrap}>
            <LinearGradient
              colors={GRADIENT_COLORS}
              start={GRADIENT_START}
              end={GRADIENT_END}
              style={styles.avatarRing}
            >
              <View style={styles.avatarInner}>
                <Avatar authorId={resolvedId || undefined} size={78} imageUrl={mode === "own" || showPublicIdentity ? (publicIdentity?.avatar_url ?? profile?.avatar_url) : undefined} ring={false} />
              </View>
            </LinearGradient>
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
          {verifiedBadge ? (
            <>
              <VerifiedBadge size={18} official={officialIdentity} userId={resolvedId} />
              <Text style={styles.verifiedLabel}>Verified</Text>
            </>
          ) : null}
        </View>

        {revealedName ? <Text style={styles.handle}>@{profile?.username ?? "profile"}</Text> : <Text style={styles.handle}>Anonymous profile</Text>}

        {/* COINS CHIP — the dock's sixth slot, moved here when the navbar
            became the five reference tabs. It is now the wallet pill: the brand
            ramp under the whole row, white ink, the coin mark in a translucent
            well, tabular numerals, and `flexWrap` so it wraps before anything
            overlaps on a 320dp screen. Same object `app/coins.tsx` and
            `app/coin-history.tsx` mount, so one balance design runs through the
            app instead of three. */}
        {mode === "own" && wallet ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Coin balance: ${wallet.balance}. Open the coin wallet`}
            onPress={() => {
              vibrate("tap");
              router.push("/coins");
            }}
            style={({ pressed }) => [styles.walletChip, pressed && styles.walletChipPressed]}
          >
            <FrostPanel variant="regular" pointerEvents="none" style={StyleSheet.absoluteFill} />
            <LinearGradient
              colors={GRADIENT_COLORS}
              start={{ x: 0, y: 0.5 }}
              end={{ x: 1, y: 0.5 }}
              style={StyleSheet.absoluteFill}
              pointerEvents="none"
            />
            <View style={styles.walletChipIcon}>
              <CoinsGlyph size={13} color={COLORS.contrast} strokeWidth={2.2} />
            </View>
            <Text style={styles.walletChipBalance} numberOfLines={1} maxFontSizeMultiplier={1.1}>
              {wallet.balance.toLocaleString()}
            </Text>
            <Text style={styles.walletChipLabel} numberOfLines={1}>coins</Text>
            <View style={styles.walletChipAction}>
              <Text style={styles.walletChipActionText} numberOfLines={1}>Get coins</Text>
            </View>
          </Pressable>
        ) : null}

        {((!anonymousOther || revealedName) && profile?.bio) ? (
          <Pressable
            disabled={!bioLong}
            onPress={() => {
              vibrate("tap");
              setBioExpanded((value) => !value);
            }}
            accessibilityLabel={bioExpanded ? "Collapse bio" : "Expand bio"}
          >
            <Text style={styles.bioText} numberOfLines={bioExpanded ? undefined : 2}>
              {profile.bio}
              {bioLong && !bioExpanded ? <Text style={styles.bioMore}> …more</Text> : null}
            </Text>
          </Pressable>
        ) : null}
      </View>

      {/* --- STATS ----------------------------------------------------- */}
      <View style={styles.statsWrap}>
        <StatRow stats={statsItems} />
      </View>

      {/* --- VERIFIED ROW (own, in all five states) ----------------------
          It used to appear only once a badge was live or pending, which meant
          the app had no way to APPLY at all — the pitch lived on the website.
          The row is now always here, and each state opens the verification
          centre: "Get verified" to apply (free, a review — never an automatic
          badge), "pending" to watch it, "declined"/"expired" to see why and
          apply again, "verified" to see the expiry and renewal status. */}
      {mode === "own" ? (
        <Pressable
          style={({ pressed }) => [
            styles.verifyRow,
            expiringSoon && styles.verifyRowSoon,
            verificationRow === "rejected" && styles.verifyRowRejected,
            verificationRow === "expired" && styles.verifyRowExpired,
            pressed && { opacity: 0.6, transform: [{ scale: 0.98 }] },
          ]}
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
          <FrostPanel variant="regular" pointerEvents="none" style={StyleSheet.absoluteFill} />
          <View style={styles.verifyRowIcon}>
            {verificationRow === "verified" ? (
              <VerifiedBadge size={22} official={officialIdentity} userId={resolvedId} />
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
          </View>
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
            onPress={() => applyBlockToggle(true)}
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
            <Pressable
              style={styles.analyticsButton}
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
            <Pressable
              style={({ pressed }) => [
                styles.squareGhost,
                pressed && { opacity: 0.6, transform: [{ scale: 0.93 }] },
              ]}
              onPress={() => {
                vibrate("tap");
                router.push("/settings");
              }}
              accessibilityRole="button"
              accessibilityLabel="Notification settings"
            >
              <Ionicons name="notifications-outline" size={17} color={COLORS.muted} />
            </Pressable>
            <Pressable
              style={({ pressed }) => [
                styles.squareGhost,
                pressed && { opacity: 0.6, transform: [{ scale: 0.93 }] },
              ]}
              onPress={() => {
                vibrate("tap");
                setAccountSheet(true);
              }}
              accessibilityRole="button"
              accessibilityLabel="More options"
            >
              <Ionicons name="ellipsis-horizontal" size={17} color={COLORS.muted} />
            </Pressable>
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
              <Pressable style={styles.ctaButton} onPress={sendAnonymous} accessibilityRole="button" accessibilityLabel="Blocked">
                <View style={styles.ctaBlockedFill}>
                  <Ionicons name="ban-outline" size={15} color={COLORS.danger} />
                  <Text style={styles.ctaBlockedText}>Blocked</Text>
                </View>
              </Pressable>
            ) : (
              <Pressable style={({ pressed }) => [styles.ctaButton, pressed && { opacity: 0.6, transform: [{ scale: 0.98 }] }]} onPress={sendAnonymous} accessibilityRole="button" accessibilityLabel="Send an anonymous whisper">
                <LinearGradient
                  colors={GRADIENT_COLORS}
                  start={GRADIENT_START}
                  end={GRADIENT_END}
                  style={styles.ctaFill}
                >
                  <View style={styles.ctaContent}>
                    <Ionicons name="mail-outline" size={15} color={COLORS.contrast} />
                    <Text style={styles.ctaText}>Send anonymous whisper</Text>
                  </View>
                </LinearGradient>
              </Pressable>
            )}
            <Pressable
              style={({ pressed }) => [
                styles.squareGhost,
                pressed && { opacity: 0.6, transform: [{ scale: 0.93 }] },
              ]}
              onPress={() => void onBellPress()}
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
      {mode === "own" || !anonymousOther ? <Pressable
        style={styles.linkRow}
        onPress={() => void copyLink()}
        accessibilityRole="button"
        accessibilityLabel="Copy whisper link"
      >
        <FrostPanel variant="subtle" pointerEvents="none" style={StyleSheet.absoluteFill} />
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
        <View style={styles.copyPill}>
          <Text style={styles.copyPillText}>Copy</Text>
        </View>
      </Pressable> : null}

      {/* --- TAB BAR ---------------------------------------------------- */}
      <View style={styles.tabBarWrap}>
        <ProfileTabBar active={activeTab} tabs={tabList} onChange={setActiveTab} />
      </View>
    </View>
  );

  /* ------------------------------------------------------------------ */
  /* Render                                                             */
  /* ------------------------------------------------------------------ */

  if (loading || loadedScopeRef.current !== profileScope) {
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
      {/* The profile is a dark-branded surface per its spec — the base sits
          under the banner, the grid and the sheets alike. */}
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
          key={activeTab}
          data={tabRows}
          onViewableItemsChanged={trackVisible}
          viewabilityConfig={viewabilityConfig}
          numColumns={activeTab === "media" ? 3 : 1}
          keyExtractor={(item) => item.key}

          drawDistance={800}
          getItemType={(item) => activeTab === "media" ? "media" : "post"}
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
          renderItem={({ item }) =>
            activeTab === "media" ? (
              <MediaCell uri={item.uri ?? null} onPress={() => openThread(item.post.id)} />
            ) : (
              <ProfilePostRow
                postId={item.post.id}
                body={item.post.body}
                quotedPost={item.post.quoted_post}
                onOpenQuote={()=>{if(item.post.quoted_post)openThread(item.post.quoted_post.id);}}
                created_at={item.post.created_at}
                likeCount={likeCountMap[item.post.id] ?? item.post.like_count ?? null}
                replyCount={item.post.reply_count ?? 0}
                repostCount={repostCounts[item.post.id] ?? 0}
                viewCount={item.post.view_count ?? null}
                liked={Boolean(likedMap[item.post.id] ?? item.post.viewer_liked)}
                reposted={Boolean(repostedMap[item.post.id])}
                saved={areSavesAvailable() === false ? null : Boolean(savedMap[item.post.id])}
                hasMedia={Boolean(item.post.has_image)}
                header={item.header}
                headerIcon={item.headerIcon}
                pinned={Boolean(item.pinned)}
                avatarUrl={identityFor(item.post).avatarUrl}
                authorId={item.post.author_id}
                displayName={identityFor(item.post).displayName}
                username={identityFor(item.post).username}
                verified={identityFor(item.post).verified}
                expanded={Boolean(expandedMap[item.post.id])}
                onToggleExpanded={() =>
                  setExpandedMap((current) => ({
                    ...current,
                    [item.post.id]: !current[item.post.id],
                  }))
                }
                onPress={() => openThread(item.post.id)}
                /* The ⋯ menu is for every row; what it OFFERS depends on who
                   is reading — the sheet below decides, never the gesture. */
                onMenu={() => setMenuPost(item.post)}
                onLike={viewerId && (likedMap[item.post.id] !== undefined || typeof item.post.viewer_liked === "boolean") ? () => void handleLike(item.post) : undefined}
                onRepost={viewerId ? () => setRepostMenu({post:item.post,open:true,scope:profileScope}) : undefined}
                onBookmark={viewerId ? () => void handleBookmark(item.post) : undefined}
                onShare={() => void shareRow(item.post)}
              />
            )
          }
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
      {mode === "own" ? (
        <>
          {accountSheetMounted ? <AccountOptionsSheet
            visible={accountSheet}
            onClose={() => setAccountSheet(false)}
            profile={profile}
            verification={verification}
            onOpenVerification={() => setVerificationSheet(true)}
          /> : null}

          {verificationSheetMounted ? <VerificationSheet
            visible={verificationSheet}
            onClose={() => setVerificationSheet(false)}
            onStatusChange={setVerification}
            onOpenMembership={() => router.push("/coins")}
          /> : null}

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
            <View style={{ gap: 12, paddingBottom: 18 }}>
              {/* Avatar — tap the purple badge to pick a new picture (the same
                  Cloudinary upload the profile avatar uses). */}
              <View style={styles.editAvatarRow}>
                <View style={styles.editAvatarWrap}>
                  <Avatar authorId={resolvedId || undefined} size={72} imageUrl={profile?.avatar_url} ring={false} />
                  <Pressable
                    onPress={() => void pickAvatar()}
                    style={styles.editAvatarBadge}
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
              <View style={styles.editLinkRow}>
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
          <View style={{ paddingBottom: 10 }}>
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
              detail="Send them a Whisper link"
              showChevron={false}
              onPress={() => {
                setOptionsSheet(false);
                void Share.share({
                  message: `Say something to @${profile?.username ?? "them"} on Whisper 👻\n${whisperLink(profile?.username)}`,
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
      ) : null}

      {mode === "user" && guidanceMounted ? (
        <BeforeYouWhisperModal
          visible={showBeforeWhisper}
          onDismiss={() => void dismissBeforeWhisper()}
          onViewGuidelines={() => {
            setShowBeforeWhisper(false);
            /* `/guidelines` is not a route in this app. Pushing it landed the
               reader on the not-found screen — from a modal that exists to
               explain the rules, which is the worst place to lose them. The
               guidelines live at `app/community-guidelines.tsx` (the same
               destination Settings links to). */
            router.push("/community-guidelines");
          }}
        />
      ) : null}

      {mode === "user" && reportSheetMounted ? (
        <Sheet
          visible={reportSheet}
          onClose={() => setReportSheet(false)}
          title="Report this account"
          subtitle="Choose the reason that best describes the concern."
          scroll
        >
          <View style={{ paddingBottom: 10 }}>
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
      ) : null}

      {/* --- POST MENU: every row opens it; who may see what is decided
             here, from the row's author vs the viewer — never by gesture. */}
      {postMenuMounted ? <Sheet
        visible={Boolean(menuPost)}
        onClose={() => setMenuPost(null)}
        title={menuPost && viewerId && menuPost.author_id === viewerId ? "Your whisper" : "Whisper"}
      >
        {menuPost && (
          <View style={{ paddingBottom: 10 }}>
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
      </Sheet> : null}

      {repostMenu?.scope===profileScope ? <FeedRepostMenu visible={repostMenu.open} reposted={Boolean(repostedMap[repostMenu.post.id])}
        onClose={()=>setRepostMenu(current=>current?{...current,open:false}:null)}
        onRepost={()=>void handleRepost(repostMenu.post)}
        onQuote={()=>router.push({pathname:"/create-whisper",params:{quotePostId:repostMenu.post.id,quoteBody:repostMenu.post.body.slice(0,120)}})}
        onInteractions={()=>setInteractionPost({post:repostMenu.post,scope:profileScope})} /> : null}
      <FeedInteractionsSheet post={interactionPost?.scope===profileScope?interactionPost.post:null} onClose={()=>setInteractionPost(null)} />
      {mode === "user" && sendSheetMounted && (
        <SendWhisperSheet
          visible={sendSheet}
          onClose={() => setSendSheet(false)}
          username={profile?.username ?? undefined}
          userId={resolvedId || undefined}
          blocked={blockedByMe}
          onUnblock={() => applyBlockToggle(true)}
          unblockBusy={blockBusy}
          publicIdentity={showPublicIdentity}
        />
      )}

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
  profileEmptyWrap: { width: "100%", paddingHorizontal: 16, paddingTop: 28 },
  profileEmptyCard: {
    minHeight: 226,
    borderRadius: 18,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
    paddingVertical: 28,
    backgroundColor: GLASS.card.bg,
    borderWidth: 1,
    borderColor: GLASS.card.border,
  },
  profileEmptyIcon: {
    width: 66,
    height: 66,
    borderRadius: 33,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.cyanSoft,
    borderWidth: 1,
    borderColor: GLASS.borderStrong,
    marginBottom: 12,
  },
  profileEmptyTitle: { color: COLORS.text, fontSize: 17, fontWeight: "800", textAlign: "center" },
  profileEmptyBody: {
    color: COLORS.muted,
    fontSize: 13,
    lineHeight: 20,
    textAlign: "center",
    marginTop: 7,
    maxWidth: 280,
  },

  identity: { alignItems: "center", marginTop: -44, paddingHorizontal: 16, zIndex: 5 },
  avatarRingWrap: { position: "relative" },
  avatarRing: {
    width: 88,
    height: 88,
    borderRadius: 44,
    padding: 2.5,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarInner: {
    width: 83,
    height: 83,
    borderRadius: 41.5,
    borderWidth: 2.5,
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

  nameRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 10 },
  name: { color: COLORS.text, fontSize: 20, fontWeight: "700", maxWidth: "72%" },
  verifiedMark: {
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  verifiedLabel: { color: COLORS.cyan, fontSize: 12, fontWeight: "700", marginLeft: -2 },
  handle: { color: COLORS.cyan, fontSize: 13, fontWeight: "500", marginTop: 2 },
  walletChip: {
    alignSelf: "stretch",
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    rowGap: 4,
    columnGap: 8,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(255,255,255,0.22)",
    backgroundColor: "transparent",
    /* The gradient is a child, so the pill's rounded shell has to clip it — and
       `overflow: hidden` is what keeps the frost layer under the ramp from
       bleeding past the ends on a wrapped row. */
    overflow: "hidden",
  },
  walletChipPressed: { opacity: 0.85 },
  walletChipIcon: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: withAlpha(COLORS.contrast, 0.16),
  },
  walletChipBalance: {
    color: COLORS.contrast,
    fontSize: 15,
    fontWeight: "900",
    fontVariant: ["tabular-nums"],
  },
  walletChipLabel: {
    color: COLORS.contrast,
    opacity: 0.8,
    fontSize: 10,
    fontWeight: "800",
    textTransform: "uppercase",
    letterSpacing: 0.6,
  },
  walletChipAction: {
    marginLeft: "auto",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: withAlpha(COLORS.contrast, 0.16),
  },
  walletChipActionText: { color: COLORS.contrast, fontSize: 11, fontWeight: "900" },
  bioText: {
    color: COLORS.muted,
    fontSize: 13,
    lineHeight: 18,
    textAlign: "center",
    marginTop: 6,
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
    borderWidth: 1,
    borderColor: GLASS.borderStrong,
    borderRadius: 14,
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
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  verifyRowText: { flex: 1, minWidth: 0 },
  verifyTitleLine: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  verifyRowTitle: { color: COLORS.text, fontSize: 13, fontWeight: "700", flexShrink: 1 },
  verifyRowSub: { color: COLORS.cyan, opacity: 0.75, fontSize: 11.5, marginTop: 2 },
  renewInline: { flexDirection: "row", alignItems: "center", gap: 3 },
  /* A deadline is a status, not a brand moment: the amber stays semantic and
     theme-mapped (the light theme's amber is deeper so it reads on white). */
  renewChipText: { color: COLORS.warning, fontSize: 11, fontWeight: "700" },

  actions: { flexDirection: "row", gap: 8, marginHorizontal: 16, marginTop: 12, alignItems: "center" },
  analyticsButton: { flex: 1 },
  analyticsBorder: { borderRadius: 12, padding: 0 },
  analyticsInner: {
    height: 38,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    borderRadius: 12,
    backgroundColor: "transparent",
  },
  analyticsText: { color: COLORS.contrast, fontSize: 12.5, fontWeight: "700" },
  squareGhost: {
    width: 38,
    height: 38,
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: COLORS.card,
    borderWidth: 1,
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
    marginHorizontal: 16,
    marginTop: 10,
    backgroundColor: "transparent",
    borderWidth: 1,
    borderColor: GLASS.buttonSecondary.border,
    borderRadius: 12,
    overflow: "hidden",
    paddingLeft: 10,
    paddingRight: 12,
    paddingVertical: 10,
  },
  linkIcon: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  linkText: { flex: 1, color: COLORS.cyan, fontSize: 12, fontWeight: "600" },
  copyPill: {
    backgroundColor: COLORS.card,
    borderWidth: 1,
    borderColor: GLASS.border,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  copyPillText: { color: COLORS.textSoft, fontSize: 11, fontWeight: "700" },

  tabBarWrap: { marginHorizontal: 16, marginTop: 14 },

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

