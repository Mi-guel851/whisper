import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import * as Clipboard from "expo-clipboard";
import * as ImagePicker from "expo-image-picker";
import { BlurView } from "expo-blur";
import { BLUR_METHOD } from "@/lib/blur";
import { LinearGradient } from "expo-linear-gradient";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  Share,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AccountOptionsSheet, formatVerifiedUntil, type VerificationSummary } from "@/screens/profile/AccountOptionsSheet";
import { CoverBanner, VerifiedBadge } from "@/components/profile/CoverBanner";
import { StatRow, type ProfileStat } from "@/components/profile/StatRow";
import {
  MediaCell,
  PROFILE_TABS,
  ProfileGridCard,
  ProfileTabBar,
  type ProfileTabKey,
} from "@/components/profile/ProfileTabBar";
import { Avatar } from "@/components/Avatar";
import { GhostMark } from "@/components/Logo";
import { Field } from "@/components/Input";
import { IconButton, GradientButton } from "@/components/GradientButton";
import { EmptyState, LoadingScreen, Screen, SkeletonRow } from "@/components/Screen";
import { ConfirmSheet, Sheet, SheetRow } from "@/components/Sheet";
import { WhispersAi } from "@/components/WhispersAi";
import { VerificationStatusSheet } from "@/screens/profile/VerificationStatusSheet";
import { apiBase, fetchMyPosts, fetchSavedPosts, reportPost, type SavedPost } from "@/lib/feed";
import { blockUser, fetchBlockedIds, unblockUser } from "@/lib/blocks";
import { SendWhisperSheet } from "@/components/SendWhisperCard";
import { fetchProfileByUsername, fetchRelatedUserIds, sendFriendRequest } from "@/lib/friends";
import { vibrate } from "@/lib/haptics";
import { useAnonName } from "@/lib/identity";
import { BIO_LIMIT, fetchProfile, invalidateIdentity, saveProfile, whisperLink, whisperLinkLabel } from "@/lib/profile";
import { useSession } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import { COLORS, GLASS, TAB_BAR_SPACE, useStyles } from "@/lib/theme";
import { useToast } from "@/lib/toast";
import { saveAvatarUrl, uploadAvatar } from "@/lib/uploads";
import type { FeedPost, Profile } from "@/lib/types";
import { Spinner } from "@/components/Spinner";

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
 *   VerificationScreen → purchase flows through the coin store (/coins),
 *     the only payment surface this app ships.
 *   AnalyticsScreen → /analytics, the native engagement dashboard.
 *
 * The profile uses the shared app canvas rather than a separate opaque backdrop,
 * so its web-parity ambient gradient remains visible behind the glass surfaces.
 * Zero database schema changes; every query reads existing tables/RPCs.
 */

const EMPTY_STATS: ProfileStats = { whispers: null, friends: null, reactions: null, views: null };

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
};

export type ProfileScreenProps = {
  /** Other-user mode: the profile id (the /u route's `userId` param). */
  userId?: string;
  /** Other-user mode: resolve by @username instead (the /u `username` param). */
  username?: string;
  /** Opens the anonymous-whisper sheet, matching `/u/<name>?send=1`. */
  openSend?: boolean;
};

export default function ProfileScreen({ userId: subjectIdProp, username: usernameParam, openSend = false }: ProfileScreenProps) {
  const styles = useStyles(makeProfileStyles);
  const { userId: viewerId, session } = useSession();
  const { showToast } = useToast();
  const insets = useSafeAreaInsets();

  const mode: "own" | "user" = subjectIdProp || usernameParam ? "user" : "own";

  const [subjectId, setSubjectId] = useState("");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [stats, setStats] = useState<ProfileStats>(EMPTY_STATS);
  const [verification, setVerification] = useState<VerificationSummary | null>(null);
  const [otherVerified, setOtherVerified] = useState(false);
  const [replyParents, setReplyParents] = useState<Record<string, string>>({});
  const [savedRows, setSavedRows] = useState<SavedPost[]>([]);
  const [savedUnavailable, setSavedUnavailable] = useState(false);
  const [activeTab, setActiveTab] = useState<ProfileTabKey>("whispers");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [bioExpanded, setBioExpanded] = useState(false);

  /* Own-profile edit sheet — the old screen's editor, unchanged in behaviour:
     display name + bio on `profiles`, username pointed at the website. */
  const [editing, setEditing] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [bio, setBio] = useState("");
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  /* Sheets. */
  const [accountSheet, setAccountSheet] = useState(false);
  const [verificationSheet, setVerificationSheet] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [menuPost, setMenuPost] = useState<FeedPost | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FeedPost | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [optionsSheet, setOptionsSheet] = useState(false);

  /* The add-friend bell (other-user mode): none → pending → friends, the
     three states the friend_requests flow can actually be in. */
  const [friendState, setFriendState] = useState<"none" | "pending" | "friends" | null>(null);

  /* The glass send pop-up and the block state that gates it. A block pauses
     the pair (202609190003): while mine stands, the CTA wears "Blocked" and
     the pop-up opens on its blocked face, with the unblock one tap inside. */
  const [sendSheet, setSendSheet] = useState(false);
  const [blockedByMe, setBlockedByMe] = useState(false);
  const [blockBusy, setBlockBusy] = useState(false);

  const resolvedId = mode === "own" ? viewerId ?? "" : subjectId;
  const isSelfView = Boolean(viewerId) && viewerId === resolvedId;
  const fallbackName = useAnonName(resolvedId || undefined);
  const sendIntentOpened = useRef(false);

  /* `/u/<name>?send=1` — the feed CTA lands here already asking to write. */
  useEffect(() => {
    if (!openSend || sendIntentOpened.current || mode !== "user" || !profile || !resolvedId) return;
    sendIntentOpened.current = true;
    if (isSelfView) return;
    setSendSheet(true);
  }, [openSend, mode, profile, resolvedId, isSelfView]);

  /* ------------------------------------------------------------------ */
  /* Data                                                               */
  /* ------------------------------------------------------------------ */

  const loadStats = useCallback(async (id: string, loadedPosts: FeedPost[]) => {
    /* Views are summed from the loaded rows — `view_count` rides on the same
       select the posts already used, so this costs nothing extra. */
    const views = loadedPosts.reduce((sum, post) => sum + Number(post.view_count ?? 0), 0);

    const whispersQuery = await supabase
      .from("public_feed_posts")
      .select("id", { count: "exact", head: true })
      .eq("author_id", id);

    const friendsQuery = await supabase
      .from("friends")
      .select("user_id", { count: "exact", head: true })
      .eq("user_id", id);

    /* Reactions: likes on this author's posts. The join runs through the post
       ids ( capped at 200 ) because `public_feed_likes` carries `post_id`,
       not the author. */
    let reactions: number | null = null;
    const idQuery = await supabase.from("public_feed_posts").select("id").eq("author_id", id).limit(200);
    const ids = ((idQuery.data ?? []) as { id: string }[]).map((row) => row.id);
    if (ids.length === 0) {
      reactions = 0;
    } else {
      const likesQuery = await supabase
        .from("public_feed_likes")
        .select("post_id", { count: "exact", head: true })
        .in("post_id", ids);
      if (!likesQuery.error) reactions = likesQuery.count ?? 0;
    }

    setStats({
      whispers: whispersQuery.error ? loadedPosts.length : (whispersQuery.count ?? loadedPosts.length),
      friends: friendsQuery.error ? null : (friendsQuery.count ?? null),
      reactions,
      views,
    });
  }, []);

  const loadVerification = useCallback(async () => {
    /* Server-computed: verified + live expiry + the latest application's
       status, from the definer RPC the web app reads. */
    const { data } = await supabase.rpc("my_verification_status");
    const payload = (data ?? null) as
      | {
          verified?: boolean;
          expires_at?: string | null;
          auto_renew?: boolean | null;
          latest?: {
            status?: string;
            submitted_at?: string | null;
            amount_paid?: number | null;
            expires_at?: string | null;
          } | null;
        }
      | null;
    if (!payload) {
      setVerification(null);
      return;
    }
    setVerification({
      verified: Boolean(payload.verified),
      expiresAt: payload.expires_at ?? payload.latest?.expires_at ?? null,
      pending: payload.latest?.status === "pending",
      autoRenew: payload.auto_renew ?? null,
      latest: payload.latest
        ? {
            submittedAt: payload.latest.submitted_at ?? null,
            amountPaid: payload.latest.amount_paid ?? null,
          }
        : null,
    });
  }, []);

  const loadOtherVerified = useCallback(async (uname: string) => {
    const { data } = await supabase.rpc("profile_is_verified_by_username", { uname });
    setOtherVerified(data === true);
  }, []);

  const loadFriendState = useCallback(async (viewer: string, subject: string) => {
    try {
      const related = await fetchRelatedUserIds(viewer);
      setFriendState(
        related.friendIds.has(subject) ? "friends" : related.pendingIds.has(subject) ? "pending" : "none"
      );
    } catch {
      setFriendState(null);
    }
  }, []);

  const loadBlockedState = useCallback(async (viewer: string, subject: string) => {
    const ids = await fetchBlockedIds(viewer);
    setBlockedByMe(ids.has(subject));
  }, []);

  const loadSaved = useCallback(async () => {
    try {
      const page = await fetchSavedPosts(0, 30);
      if (page.mode === "unavailable") {
        setSavedUnavailable(true);
        setSavedRows([]);
        return;
      }
      setSavedUnavailable(false);
      setSavedRows(page.rows);
    } catch {
      setSavedUnavailable(true);
      setSavedRows([]);
    }
  }, []);

  const load = useCallback(async () => {
    if (mode === "own") {
      if (!viewerId) return;

      const [row, mine] = await Promise.all([
        fetchProfile(viewerId),
        fetchMyPosts(viewerId, 40),
      ]);

      setProfile(row);
      setDisplayName(row?.display_name ?? row?.username ?? "");
      setBio(row?.bio ?? "");
      setPosts(mine);
      void loadVerification();
      void loadStats(viewerId, mine);
      void loadSaved();
      setLoading(false);
      setRefreshing(false);
      return;
    }

    /* Other-user mode: resolve by id, or by @username (the friends screen
       links /u with a username). */
    let id = subjectIdProp ?? "";
    if (!id && usernameParam) {
      const byName = await fetchProfileByUsername(usernameParam);
      id = byName?.id ?? "";
    }
    if (!id) {
      setLoading(false);
      return;
    }

    setSubjectId(id);
    const [row, mine] = await Promise.all([fetchProfile(id), fetchMyPosts(id, 40)]);
    setProfile(row);
    setPosts(mine);
    if (row?.username) void loadOtherVerified(row.username);
    if (viewerId && viewerId !== id) {
      void loadFriendState(viewerId, id);
      void loadBlockedState(viewerId, id);
    }
    void loadStats(id, mine);
    setLoading(false);
    setRefreshing(false);
  }, [mode, viewerId, subjectIdProp, usernameParam, loadVerification, loadStats, loadSaved, loadOtherVerified, loadFriendState, loadBlockedState]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  /* Replies: resolve the parent posts' authors so the attribution header can
     say who a reply went to. Parents past their 24-hour window are gone from
     the table — those cards fall back to a plain "Reply" label. */
  const replyPosts = useMemo(() => posts.filter((post) => Boolean(post.parent_post_id)), [posts]);
  const topPosts = useMemo(() => posts.filter((post) => !post.parent_post_id), [posts]);
  const mediaPosts = useMemo(() => posts.filter((post) => post.has_image), [posts]);

  useEffect(() => {
    let cancelled = false;
    const parentIds = [
      ...new Set(replyPosts.map((post) => post.parent_post_id).filter((value): value is string => Boolean(value))),
    ];
    if (parentIds.length === 0) {
      setReplyParents({});
      return;
    }

    void (async () => {
      try {
        const { data: parents } = await supabase
          .from("public_feed_posts")
          .select("id,author_id")
          .in("id", parentIds);

        const authorIds = [...new Set(((parents ?? []) as { author_id: string }[]).map((p) => p.author_id))];
        const usernames: Record<string, string> = {};
        if (authorIds.length > 0) {
          const { data: authors } = await supabase
            .from("profiles")
            .select("id,username")
            .in("id", authorIds);
          for (const author of (authors ?? []) as { id: string; username: string | null }[]) {
            if (author.username) usernames[author.id] = author.username;
          }
        }

        const map: Record<string, string> = {};
        for (const parent of (parents ?? []) as { id: string; author_id: string }[]) {
          const uname = usernames[parent.author_id];
          if (uname) map[parent.id] = uname;
        }
        if (!cancelled) setReplyParents(map);
      } catch {
        /* Attribution is decoration; the card renders without it. */
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [replyPosts]);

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

  const save = async () => {
    if (!viewerId) return;
    setSaving(true);

    try {
      await saveProfile(viewerId, {
        displayName,
        bio: bio.slice(0, BIO_LIMIT),
      });
      invalidateIdentity(viewerId);
      setProfile((current) => (current ? { ...current, display_name: displayName, bio } : current));
      setEditing(false);
      showToast("Profile saved", { variant: "success" });
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Couldn't save your profile.", {
        variant: "error",
      });
    } finally {
      setSaving(false);
    }
  };

  const removePost = async () => {
    if (!deleteTarget) return;
    setDeleting(true);

    let deleted = false;
    try {
      const { data, error } = await supabase.rpc("delete_own_feed_post", { p_post_id: deleteTarget.id });
      if (!error) {
        const result = data as { success?: boolean; error?: string } | null;
        if (!result || result.success !== false) {
          deleted = true;
        } else if (result.error === "forbidden") {
          setDeleting(false);
          setDeleteTarget(null);
          showToast("You can only delete your own posts.", { variant: "error" });
          return;
        }
      }
    } catch {}

    if (!deleted) {
      const { error } = await supabase.from("public_feed_posts").delete().eq("id", deleteTarget.id);
      setDeleting(false);
      setDeleteTarget(null);

      if (error) {
        showToast(error.message, { variant: "error" });
        return;
      }
    } else {
      setDeleting(false);
      setDeleteTarget(null);
    }

    setPosts((current) => current.filter((post) => post.id !== deleteTarget.id));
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
    setSendSheet(true);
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
    /* Reporting keys off a post row (`public_feed_reports` is post-scoped), so
       the earliest loaded post of theirs stands in — the old screen's exact
       behaviour, including the honest toast when there is nothing to report. */
    const target = posts[0]?.id;
    if (!target || !viewerId) {
      showToast("Nothing to report from here.", { variant: "subtle" });
      return;
    }
    void reportPost(target, viewerId, `Reported @${profile?.username ?? resolvedId}`)
      .then(() => showToast("Thanks — we'll take a look.", { variant: "success" }))
      .catch(() => showToast("Couldn't send that report.", { variant: "error" }));
  };

  const blockUserAction = () => {
    setOptionsSheet(false);
    applyBlockToggle(blockedByMe);
  };

  /* ------------------------------------------------------------------ */
  /* Derived view data                                                  */
  /* ------------------------------------------------------------------ */

  const verifiedBadge = mode === "own" ? Boolean(verification?.verified) : otherVerified;
  const expiringSoon = useMemo(() => {
    if (!verification?.verified || !verification.expiresAt) return false;
    const remaining = new Date(verification.expiresAt).getTime() - Date.now();
    return remaining <= 7 * 24 * 60 * 60 * 1000;
  }, [verification]);

  const name = profile?.display_name || profile?.username || (mode === "own" ? "You" : fallbackName);
  const bioLong = (profile?.bio ?? "").length > 90;

  const tabList = useMemo(
    () => (mode === "user" ? PROFILE_TABS.filter((tab) => tab.key !== "saved") : PROFILE_TABS),
    [mode]
  );

  const tabRows: TabRow[] = useMemo(() => {
    if (activeTab === "media") {
      return mediaPosts.map((post) => ({ key: post.id, post, uri: post.image_preview ?? null }));
    }
    if (activeTab === "replies") {
      return replyPosts.map((post) => ({
        key: post.id,
        post,
        header: replyParents[post.parent_post_id ?? ""]
          ? `Reply to @${replyParents[post.parent_post_id ?? ""]}`
          : "Reply",
        headerIcon: "return-up-back-outline",
      }));
    }
    if (activeTab === "saved") {
      return savedRows.map((post) => ({ key: post.id, post }));
    }
    return topPosts.map((post) => ({ key: post.id, post }));
  }, [activeTab, mediaPosts, replyPosts, replyParents, savedRows, topPosts]);

  const ownEmptyState = (
    <View style={styles.profileEmptyWrap}>
      <View style={styles.profileEmptyCard}>
        <BlurView
          intensity={GLASS.blurIntensity}
          tint={GLASS.tint}
          experimentalBlurMethod={BLUR_METHOD}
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
    <View style={styles.skeletonWrap}>
      <SkeletonRow height={120} />
      <SkeletonRow height={120} />
    </View>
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
          onEditPress={() => setEditing(true)}
          overlay={
            <IconButton
              icon="chevron-back"
              size={40}
              onPress={() => {
                if (router.canGoBack()) router.back();
                else router.replace("/(tabs)/feed");
              }}
              accessibilityLabel="Go back"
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
              colors={["#22d3ee", "#a855f7"]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.avatarRing}
            >
              <View style={styles.avatarInner}>
                <Avatar authorId={resolvedId || undefined} size={78} imageUrl={profile?.avatar_url} ring={false} />
              </View>
            </LinearGradient>
            {mode === "own" ? (
              <LinearGradient
                colors={["#22d3ee", "#a855f7"]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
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
              <VerifiedBadge />
              <Text style={styles.verifiedLabel}>Verified</Text>
            </>
          ) : null}
        </View>

        <Text style={styles.handle}>
          @{profile?.username ?? (mode === "own" ? "set-a-username" : "anonymous")}
        </Text>

        {profile?.bio ? (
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

      {/* --- VERIFIED EXPIRY ROW (own, when the badge is live/pending) -- */}
      {mode === "own" && verification && (verification.verified || verification.pending) ? (
        <Pressable
          style={[styles.verifyRow, expiringSoon && styles.verifyRowSoon]}
          onPress={() => {
            vibrate("tap");
            setVerificationSheet(true);
          }}
          accessibilityRole="button"
          accessibilityLabel="View Whisper Verified status"
        >
          <BlurView intensity={GLASS.blurIntensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
          <LinearGradient
            colors={["#22d3ee", "#a855f7"]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.verifyRowIcon}
          >
            <Ionicons name="checkmark-circle" size={16} color={COLORS.contrast} />
          </LinearGradient>
          <View style={styles.verifyRowText}>
            <View style={styles.verifyTitleLine}>
              <Text style={styles.verifyRowTitle}>
                {verification.verified
                  ? `Verified until ${formatVerifiedUntil(verification.expiresAt)}`
                  : "Verification pending"}
              </Text>
              {expiringSoon ? (
                <View style={styles.renewInline}>
                  <Ionicons name="warning-outline" size={12} color={COLORS.warning} />
                  <Text style={styles.renewChipText}>Renew soon</Text>
                </View>
              ) : null}
            </View>
            <Text style={styles.verifyRowSub}>
              {verification.verified
                ? "Whisper Officials–approved badge"
                : "A moderator is reviewing your application"}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={15} color={COLORS.subtle} />
        </Pressable>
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
                colors={["#22d3ee", "#a855f7"]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.analyticsBorder}
              >
                <View style={styles.analyticsInner}>
                  <Ionicons name="bar-chart-outline" size={15} color={COLORS.contrast} />
                  <Text style={styles.analyticsText}>My Analytics</Text>
                </View>
              </LinearGradient>
            </Pressable>
            <Pressable
              style={styles.squareGhost}
              onPress={() => {
                vibrate("tap");
                router.push("/settings");
              }}
              accessibilityRole="button"
              accessibilityLabel="Notification settings"
            >
              <BlurView intensity={GLASS.buttonSecondary.intensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
              <Ionicons name="notifications-outline" size={17} color={COLORS.muted} />
            </Pressable>
            <Pressable
              style={styles.squareGhost}
              onPress={() => {
                vibrate("tap");
                setAccountSheet(true);
              }}
              accessibilityRole="button"
              accessibilityLabel="More options"
            >
              <BlurView intensity={GLASS.buttonSecondary.intensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
              <Ionicons name="ellipsis-horizontal" size={17} color={COLORS.muted} />
            </Pressable>
          </>
        ) : isSelfView ? (
          <Pressable
            style={styles.selfButton}
            onPress={() => {
              vibrate("tap");
              router.push("/(tabs)/profile");
            }}
            accessibilityRole="button"
            accessibilityLabel="This is you"
          >
            <BlurView intensity={GLASS.buttonSecondary.intensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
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
              <Pressable style={styles.ctaButton} onPress={sendAnonymous} accessibilityRole="button" accessibilityLabel="Send an anonymous whisper">
                <LinearGradient
                  colors={["#22d3ee", "#a855f7"]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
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
              style={styles.squareGhost}
              onPress={() => void onBellPress()}
              disabled={friendState === null}
              accessibilityRole="button"
              accessibilityLabel={
                friendState === "friends" ? "Friends" : friendState === "pending" ? "Request sent" : "Add friend"
              }
            >
              <BlurView intensity={GLASS.buttonSecondary.intensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
              <Ionicons
                name={
                  friendState === "friends"
                    ? "heart"
                    : friendState === "pending"
                      ? "hourglass-outline"
                      : "person-add-outline"
                }
                size={17}
                color={friendState === "friends" ? COLORS.violet : COLORS.muted}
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
              <BlurView intensity={GLASS.buttonSecondary.intensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
              <Ionicons name="ellipsis-horizontal" size={17} color={COLORS.muted} />
            </Pressable>
          </>
        )}
      </View>

      {/* --- WHISPER LINK ---------------------------------------------- */}
      <Pressable
        style={styles.linkRow}
        onPress={() => void copyLink()}
        accessibilityRole="button"
        accessibilityLabel="Copy whisper link"
      >
        <BlurView intensity={GLASS.blurIntensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
        <LinearGradient
          colors={["rgba(34,211,238,0.2)", "rgba(168,85,247,0.2)"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.linkIcon}
        >
          <Ionicons name="link-outline" size={16} color="#c084fc" />
        </LinearGradient>
        <Text style={styles.linkText} numberOfLines={1}>
          {whisperLinkLabel(profile?.username)}
        </Text>
        <View style={styles.copyPill}>
          <Text style={styles.copyPillText}>Copy</Text>
        </View>
      </Pressable>

      {/* --- TAB BAR ---------------------------------------------------- */}
      <View style={styles.tabBarWrap}>
        <ProfileTabBar active={activeTab} tabs={tabList} onChange={setActiveTab} />
      </View>
    </View>
  );

  /* ------------------------------------------------------------------ */
  /* Render                                                             */
  /* ------------------------------------------------------------------ */

  if (mode === "user" && (loading || !resolvedId)) {
    return <LoadingScreen label="Opening profile" />;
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
            <IconButton icon="chevron-back" size={40} onPress={() => router.back()} accessibilityLabel="Go back" />
            <Text style={styles.topTitle} numberOfLines={1}>
              @{profile?.username ?? fallbackName}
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

        <FlatList
          key={activeTab}
          data={tabRows}
          numColumns={activeTab === "media" ? 3 : 2}
          keyExtractor={(item) => item.key}
          contentContainerStyle={styles.list}
          columnWrapperStyle={styles.gridRow}
          ListHeaderComponent={header}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              tintColor="#22d3ee"
              colors={["#22d3ee", "#a855f7"]}
              progressBackgroundColor="#0f0a2e"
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
              <ProfileGridCard
                body={item.post.body}
                likeCount={item.post.like_count}
                replyCount={item.post.reply_count}
                hasMedia={Boolean(item.post.has_image)}
                header={item.header}
                headerIcon={item.headerIcon}
                onPress={() => openThread(item.post.id)}
                /* The owner menu (share / delete) is for the viewer's own
                   whispers only — the Saved tab mixes in other people's
                   posts, and their rows must not offer to delete them. */
                onLongPress={
                  mode === "own" && item.post.author_id === viewerId
                    ? () => setMenuPost(item.post)
                    : undefined
                }
              />
            )
          }
          ListEmptyComponent={emptyState}
        />

        {/* The profile's floating sparkle shortcut opens Whispers AI, matching
            the authenticated profile artwork while compose remains available
            from the account actions and feed. */}
        {mode === "own" ? (
          <View style={[styles.fab, { bottom: TAB_BAR_SPACE + 4 }]}>
            <IconButton
              icon="sparkles"
              gradient
              size={54}
              onPress={() => setAiOpen(true)}
              accessibilityLabel="Open Whispers AI"
            />
          </View>
        ) : null}
      </View>

      {/* --- OWN: account sheet + AI + edit + post menu ------------------ */}
      {mode === "own" ? (
        <>
          <AccountOptionsSheet
            visible={accountSheet}
            onClose={() => setAccountSheet(false)}
            profile={profile}
            verification={verification}
            onAskAi={() => setAiOpen(true)}
            onOpenVerification={() => setVerificationSheet(true)}
          />

          <VerificationStatusSheet
            visible={verificationSheet}
            onClose={() => setVerificationSheet(false)}
            verification={verification}
            onOpenCoins={() => router.push("/coins")}
          />

          {/* The old floating sparkle button's replacement: the AI panel,
              opened from the sheet, with no launcher of its own here. */}
          <WhispersAi showLauncher={false} open={aiOpen} onOpenChange={setAiOpen} />

          <Sheet visible={Boolean(menuPost)} onClose={() => setMenuPost(null)} title="Your whisper">
            {menuPost && (
              <View style={{ paddingBottom: 10 }}>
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
                  icon="share-social-outline"
                  label="Share it"
                  onPress={() => {
                    const target = menuPost;
                    setMenuPost(null);
                    if (!target) return;
                    void Share.share({
                      message: `${target.body}\n\n${apiBase()}/public-feed?post=${target.id}`,
                    }).catch(() => {});
                  }}
                />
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
              </View>
            )}
          </Sheet>

          <ConfirmSheet
            visible={Boolean(deleteTarget)}
            title="Delete this whisper?"
            message="It disappears from the feed for good."
            confirmLabel="Delete"
            destructive
            busy={deleting}
            onConfirm={() => void removePost()}
            onCancel={() => setDeleteTarget(null)}
          />

          <Sheet
            visible={editing}
            onClose={() => setEditing(false)}
            title="Edit profile"
            subtitle="Changes save to your Whisper profile instantly."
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
                maxLength={40}
              />

              {/* USERNAME — display-only on native (usernames are set at signup
                  and changed on the website); tapping it says so, exactly like
                  the row this field replaces. */}
              <Pressable
                onPress={() => showToast("Usernames are set at signup and changed on the website.", { variant: "subtle" })}
                accessibilityRole="button"
                accessibilityLabel={`Username ${profile?.username ?? "not set"}`}
              >
                <Text style={styles.editFieldLabel}>USERNAME</Text>
                <View style={styles.editUserField}>
                  <Text style={styles.editUserText} numberOfLines={1}>
                    {whisperLinkLabel(profile?.username)}
                  </Text>
                </View>
              </Pressable>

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
          </Sheet>
        </>
      ) : (
        /* --- USER: the /u sheet — the web profile action set ------------ */
        <Sheet
          visible={optionsSheet}
          onClose={() => setOptionsSheet(false)}
          title={`@${profile?.username ?? "profile"}`}
          subtitle="What you can do with this profile."
        >
          <View style={{ paddingBottom: 10 }}>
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
          </View>
        </Sheet>
      )}

      {mode === "user" && (
        <SendWhisperSheet
          visible={sendSheet}
          onClose={() => setSendSheet(false)}
          username={profile?.username ?? undefined}
          userId={resolvedId || undefined}
          blocked={blockedByMe}
          onUnblock={() => applyBlockToggle(true)}
          unblockBusy={blockBusy}
        />
      )}

    </Screen>
  );
}

const makeProfileStyles = () => StyleSheet.create({
  ctaBlockedFill: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    height: "100%",
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.danger,
    backgroundColor: COLORS.dangerSoft,
  },
  ctaBlockedText: { color: COLORS.danger, fontSize: 14.5, fontWeight: "800" },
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
  verifiedLabel: { color: COLORS.cyan, fontSize: 12, fontWeight: "700", marginLeft: -2 },
  handle: { color: COLORS.violet, fontSize: 13, fontWeight: "500", marginTop: 2 },
  bioText: {
    color: COLORS.muted,
    fontSize: 13,
    lineHeight: 18,
    textAlign: "center",
    marginTop: 6,
    paddingHorizontal: 10,
  },
  bioMore: { color: COLORS.violet, fontWeight: "600" },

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
  verifyRowSoon: {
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
  verifyRowSub: { color: COLORS.violet, opacity: 0.75, fontSize: 11.5, marginTop: 2 },
  renewInline: { flexDirection: "row", alignItems: "center", gap: 3 },
  renewChipText: { color: "#fbbf24", fontSize: 11, fontWeight: "700" },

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
    backgroundColor: GLASS.buttonSecondary.bg,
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
    backgroundColor: GLASS.buttonSecondary.bg,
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
    backgroundColor: GLASS.buttonSecondary.bg,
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
  linkText: { flex: 1, color: COLORS.violet, fontSize: 12, fontWeight: "600" },
  copyPill: {
    backgroundColor: GLASS.buttonSecondary.bg,
    borderWidth: 1,
    borderColor: GLASS.border,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  copyPillText: { color: COLORS.textSoft, fontSize: 11, fontWeight: "700" },

  tabBarWrap: { marginHorizontal: 16, marginTop: 14 },

  fab: { position: "absolute", right: 18 },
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
    backgroundColor: COLORS.violet,
    borderWidth: 3,
    borderColor: COLORS.background,
    alignItems: "center",
    justifyContent: "center",
  },
  editFieldLabel: {
    color: COLORS.muted,
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 1.4,
    marginBottom: 6,
  },
  /* The username well — matches the Field geometry (18px radius) but is a
     display-only control on native. */
  editUserField: {
    borderWidth: 1,
    borderColor: GLASS.border,
    borderRadius: 18,
    backgroundColor: GLASS.buttonSecondary.bg,
    paddingHorizontal: 16,
    minHeight: 52,
    justifyContent: "center",
  },
  editUserText: { color: COLORS.text, fontSize: 15, fontWeight: "600" },
});
