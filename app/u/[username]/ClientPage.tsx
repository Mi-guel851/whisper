"use client";

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { useParams } from "next/navigation";
import { motion } from "framer-motion";
import {
  Check,
  Clock,
  Loader2,
  MoreHorizontal,
  Send,
  ShieldOff,
  UserCheck,
  UserPlus,
} from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { useAnonNames } from "@/lib/anonNames";
import { generatedAvatarUrl } from "@/lib/generatedAvatar";
import WhisperWordCloud from "@/components/WhisperWordCloud";
import BottomNavigation from "@/components/BottomNavigation";
import ConfirmDialog from "@/components/ConfirmDialog";
import { Skeleton } from "@/components/Skeleton";
import { fadeUp, respectMotion, spring } from "@/lib/motion";
import useSafeReducedMotion from "@/lib/useSafeReducedMotion";
import { fetchProfileVerified } from "@/lib/verification";
import { useToast } from "@/components/ToastProvider";
import { SEND_INTENT_PARAM } from "@/lib/feed";
import { formatCooldown } from "@/lib/cooldownText";
import {
  acceptFriendRequest,
  addFriend,
  cancelFriendRequest,
  fetchRelationship,
  removeFriend,
  type Relationship,
} from "@/lib/friendship";
import {
  COVER_EDGE_CSS,
  IdentityBlock,
  ProfileAvatar,
  ProfileCover,
  ProfileStatsRow,
  useProfileStats,
  VerifiedRow,
  WhisperLinkRow,
} from "@/components/profile/ProfileShared";
import ProfileContent from "@/components/profile/ProfileContent";
import ProfileOptionsSheet from "@/components/profile/ProfileOptionsSheet";
import SendWhisperSheet from "@/components/profile/SendWhisperSheet";
import { unblockUser } from "@/lib/blocks";

/* --------------------------------------------------------------------------
 * The redesigned public profile (another user's /u/[username]).
 *
 * Same layout as /profile, other-user mode:
 *   Cover → Avatar → Name/handle/bio → Stats → Verified row (when verified) →
 *   Send anonymous whisper + Friend action + ⋯ → Whisper link row → Tabs → Grid
 *
 * Relationship model: Whisper uses FRIENDS, not followers. The middle action
 * is a real friend button driven by the shared relationship state machine
 * (lib/friendship): Add Friend → Requested (cancel) → incoming Accept →
 * Friends (remove after confirmation). Every state writes through the same
 * server paths the Friends hub uses; nothing here is a local-only flag.
 *
 * Preserved from the old page, end to end:
 *   - the anonymous send form (rotating placeholder, dice, image attach,
 *     server-observed hints, paper-plane flight, success state) — opened by the
 *     "Send anonymous whisper" button, every behaviour intact;
 *   - the realtime profile channel, so a bio or avatar edit crossfades in;
 *   - the profile_views insert on arrival;
 *   - the public verification boolean for the badge;
 *   - the not-found and loading states;
 *   - the ambient floaters and word wall behind the card.
 *
 * Theme: the page follows the global appearance setting; all surfaces read
 * the semantic --theme-* tokens.
 * ------------------------------------------------------------------------ */

/** The columns this page reads. One list, so the fetch and the realtime
 *  refetch can never drift apart and quietly stop showing a field. */
const PROFILE_COLUMNS = "id, username, avatar_url, bio";

type PublicProfileRow = {
  id: string;
  username: string;
  avatar_url: string | null;
  display_name?: string | null;
  bio: string | null;
};

/**
 * The gated public-link identity.
 *
 * `public_link_identity_for` is the only path by which a real display name
 * reaches this page, and the database decides whether it opens:
 *
 *   - a signed-in visitor (inside the web app or the native app) is always
 *     answered with the ANONYMOUS handle and a generated avatar, so clicking
 *     a link can never trace an anonymous name back to a username; and
 *   - an outside guest is answered with the real name and photo ONLY if the
 *     owner explicitly opted in (Settings → "Show my name on my public link").
 *
 * Because the decision is server-side, a stale or hostile client cannot
 * force the gate open.
 */
type PublicLinkIdentity = {
  profile_id: string;
  username: string;
  anon_name: string | null;
  display_name: string | null;
  avatar_url: string | null;
  bio: string | null;
  public_identity_revealed: boolean;
};

export default function PublicProfile() {
  const params = useParams();
  const username = params.username as string;
  const [forceAnonymous] = useState(
    () => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("anonymous") === "1"
  );
  const reduced = useSafeReducedMotion();
  const { showToast } = useToast();

  const [profile, setProfile] = useState<PublicProfileRow | null>(null);
  const [checkingProfile, setCheckingProfile] = useState(true);
  /* Server-computed (profile_is_verified_by_username): true only while the
     owner has Whisper Officials–approved verification that hasn't expired. */
  const [ownerVerified, setOwnerVerified] = useState(false);
  const [myId, setMyId] = useState<string | null>(null);
  /* The gated identity answer. Null until the RPC resolves; a failed or
     denied read leaves the page on the anonymous surface rather than
     falling back to a name from any other source. */
  const [publicIdentity, setPublicIdentity] = useState<PublicLinkIdentity | null>(null);
  /* Signed-in viewers always see the anonymous surface, even when they follow
     a shared URL; only a signed-out recipient sees the public link identity. */
  const anonymousMode = forceAnonymous || Boolean(myId);
  const nameOf = useAnonNames(profile?.id ? [profile.id] : []);
  /* The anonymous handle is always the fallback. A real name appears only
     when the server gate opened it for an outside visitor. */
  const anonymousLabel = nameOf(profile?.id);
  const revealedLabel = publicIdentity?.display_name ?? null;
  const profileLabel = revealedLabel ?? anonymousLabel;

  /* Friendship state — loaded on arrival so the button never flashes the
     wrong verb, then kept current by every action below. */
  const [relation, setRelation] = useState<Relationship | null>(null);
  const [relationRequestId, setRelationRequestId] = useState<string | null>(null);
  const [friendBusy, setFriendBusy] = useState(false);
  const [removeConfirmOpen, setRemoveConfirmOpen] = useState(false);
  const [blockBusy, setBlockBusy] = useState(false);

  /* Arriving from a public-feed post.
   *
   * The feed's "Send me an anonymous Whisper" line is still this page's link —
   * `/u/<username>` — and it carries `?send=1`, which opens the write box as soon
   * as the profile row lands (the sheet needs the recipient, so it waits for the
   * fetch rather than flashing an empty panel). That is what keeps the CTA the
   * writing experience it has always been while the avatar is what opens the
   * profile.
   *
   * Read once, at first render, from the URL: not in an effect, and not through
   * `useSearchParams` — one query flag is not worth a Suspense boundary around a
   * statically rendered shell. Nothing in the loading markup reads it, so the
   * flag cannot differ between the server's render and the client's. */
  const [sendOpen, setSendOpen] = useState(
    () =>
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get(SEND_INTENT_PARAM) === "1"
  );
  const [optionsOpen, setOptionsOpen] = useState(false);

  const itemVariants = useMemo(() => respectMotion(fadeUp, reduced), [reduced]);

  /* Closing also drops the flag, so the address bar goes back to the person's
     plain link and a reload doesn't spring the box open again. `replaceState`
     rather than a router push: the route never changed, only its query. */
  const closeSendSheet = useCallback(() => {
    setSendOpen(false);
    if (typeof window === "undefined") return;
    const { pathname, search } = window.location;
    if (search) window.history.replaceState(null, "", pathname);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let channel: ReturnType<typeof supabase.channel> | null = null;

    async function loadProfile() {
      const { data: { session } } = await supabase.auth.getSession();
      if (!cancelled && session) setMyId(session.user.id);

      const { data } = await supabase
        .from("profiles")
        .select(PROFILE_COLUMNS)
        .eq("username", username)
        .single<PublicProfileRow>();

      /* The gate. This RPC is the ONLY route to a real display name on this
         page, and it decides for itself: a signed-in caller is answered with
         the anonymous handle, an outside guest is answered with the real name
         only when the owner opted in. The answer is per-visit and is never
         written to a cache or an offline store. */
      const { data: identityRow } = await supabase.rpc("public_link_identity_for", {
        p_username: username,
      });
      const identity = (Array.isArray(identityRow) ? identityRow[0] : identityRow) as PublicLinkIdentity | null;
      if (!cancelled && identity) setPublicIdentity(identity);

      if (cancelled) return;

      if (data) {
        setProfile(data);

        /* Fire-and-forget: the badge is one boolean, answered by the server.
           Fails quiet — a fetch error reads as "not verified", never as a
           broken page. */
        fetchProfileVerified(username)
          .then((verified) => {
            if (!cancelled) setOwnerVerified(verified);
          })
          .catch(() => {});

        /* Subscribe by id rather than username, so the filter keeps matching if
           the owner renames themselves mid-visit — and so the row this page is
           actually showing is the only one it listens to.

           Filtered server-side: an unfiltered `profiles` subscription would push
           every profile edit in the app to every open link page.

           Degrades quietly. Until
           202608190001_profiles_realtime_public_fields.sql is applied, profiles
           isn't in the realtime publication and this channel simply never fires
           — the bio still renders from the fetch above, just not live. */
        channel = supabase
          .channel(`public-profile-${data.id}-${Date.now()}`)
          .on(
            "postgres_changes",
            {
              event: "UPDATE",
              schema: "public",
              table: "profiles",
              filter: `id=eq.${data.id}`,
            },
            (payload) => {
              if (cancelled) return;
              /* Merged, not replaced. `payload.new` carries only the columns
                 the publication publishes, which is a deliberately narrow list
                 (see the migration) and could narrow further. Merging means a
                 partial payload updates what it covers instead of blanking the
                 avatar on a bio-only edit. */
              setProfile((current) =>
                current
                  ? { ...current, ...(payload.new as Partial<PublicProfileRow>) }
                  : current
              );
            }
          )
          .subscribe();

        /* Fire-and-forget: a view count is not worth delaying first paint for. */
        void supabase.from("profile_views").insert({ profile_id: data.id });

        /* The relationship read happens here, once both ids are known. */
        if (session) {
          fetchRelationship(session.user.id, data.id)
            .then((state) => {
              if (cancelled) return;
              setRelation(state.relation);
              setRelationRequestId(state.requestId);
            })
            .catch(() => {
              if (!cancelled) showToast("Could not load friendship status. Please reload.");
            });
        } else {
          setRelation("none");
        }
      }

      setCheckingProfile(false);
    }

    loadProfile();

    return () => {
      cancelled = true;
      if (channel) supabase.removeChannel(channel);
    };
  }, [username, showToast]);

  const profileId = profile?.id ?? null;
  const stats = useProfileStats(profileId);

  /* ----------------------------------------------------------------------
   * Friend actions. Each one talks to the server first and only moves local
   * state after the server agrees — the same discipline as the Friends hub.
   * -------------------------------------------------------------------- */

  const handleAddFriend = useCallback(async () => {
    if (!profileId || friendBusy) return;
    setFriendBusy(true);

    const result = await addFriend(profileId);

    if (result.ok) {
      const fresh = await fetchRelationship(myId, profileId);
      setRelation(fresh.relation);
      setRelationRequestId(fresh.requestId);
      showToast("Friend request sent.", { variant: "success" });
    } else if (!result.ok && result.rateLimited) {
      showToast(
        `Slow down — try again in ${formatCooldown(result.retryAfterSeconds)}.`,
        { variant: "error" }
      );
    } else if (!result.ok) {
      showToast(result.error || "Friend request failed. Please try again.", {
        variant: "error",
      });
    }
    setFriendBusy(false);
  }, [profileId, friendBusy, showToast, myId]);

  const handleCancelRequest = useCallback(async () => {
    if (!relationRequestId || friendBusy) return;
    setFriendBusy(true);

    const result = await cancelFriendRequest(relationRequestId);

    if (result.ok) {
      setRelation("none");
      setRelationRequestId(null);
      showToast("Friend request cancelled.");
    } else {
      showToast(result.error || "Please try again.", { variant: "error" });
    }
    setFriendBusy(false);
  }, [relationRequestId, friendBusy, showToast]);

  const handleAcceptRequest = useCallback(async () => {
    if (!relationRequestId || friendBusy) return;
    setFriendBusy(true);

    const result = await acceptFriendRequest(relationRequestId);

    if (result.ok) {
      setRelation("friend");
      setRelationRequestId(null);
      showToast("Friend added.", { variant: "success" });
    } else {
      showToast(result.error || "Please try again.", { variant: "error" });
      /* Re-read the pair's true state — a stale request id means the world
         moved while we were looking at it. */
      if (myId && profileId) {
        const fresh = await fetchRelationship(myId, profileId);
        setRelation(fresh.relation);
        setRelationRequestId(fresh.requestId);
      }
    }
    setFriendBusy(false);
  }, [relationRequestId, friendBusy, showToast, myId, profileId]);

  const handleRemoveFriend = useCallback(async () => {
    if (!profileId || friendBusy) return;
    setFriendBusy(true);

    const result = await removeFriend(profileId);

    if (result.ok) {
      setRelation("none");
      showToast("Removed from your friends.");
    } else {
      showToast(result.error || "Please try again.", { variant: "error" });
      if (result.error === "They're no longer in your friends list.") {
        setRelation("none");
      }
    }
    setFriendBusy(false);
  }, [profileId, friendBusy, showToast]);

  /* Unblock, from the blocked face of the whisper popup (and from the ⋯ sheet,
     which reports back through `refreshRelation`). A block is a pause now:
     the server's unblock answer carries `friendship_restored`, so the toast
     can say the true sentence — "you're friends again" — instead of the old
     "friendship is not restored", which stopped being the case the day
     blocking stopped deleting friendships (202609190003). */
  const refreshRelation = useCallback(async () => {
    if (!myId || !profileId) return;
    const fresh = await fetchRelationship(myId, profileId);
    setRelation(fresh.relation);
    setRelationRequestId(fresh.requestId);
  }, [myId, profileId]);

  const handleUnblock = useCallback(async () => {
    if (!profileId || blockBusy) return;
    setBlockBusy(true);
    const result = await unblockUser(profileId);
    if (result.ok) {
      await refreshRelation();
      const handle = profile?.username ?? username;
      showToast(
        result.friendshipRestored
          ? `Unblocked. You and @${handle} are friends again.`
          : `Unblocked @${handle}.`,
        { variant: "success" }
      );
    } else {
      showToast(result.error, { variant: "error" });
    }
    setBlockBusy(false);
  }, [profileId, blockBusy, refreshRelation, showToast, username, profile?.username]);

  /* ---------------------------------------------------------------------- */

  if (checkingProfile) {
    return (
      <main className="relative min-h-dvh overflow-hidden" style={{ color: "var(--theme-text)" }}>
        <WhisperWordCloud />
        <div className="relative z-10">
          <ProfileCover />
          <div className="mx-auto w-full max-w-xl px-4">
            <div className="mx-auto -mt-11" style={{ width: 88, height: 88 }}>
              <Skeleton width="5.5rem" height="5.5rem" rounded="full" />
            </div>
            <div className="mt-4 flex flex-col items-center gap-2.5">
              <Skeleton height="1.4rem" width="45%" rounded="md" />
              <Skeleton height="0.85rem" width="30%" rounded="sm" />
              <Skeleton className="mt-1" height="0.75rem" width="70%" rounded="sm" />
            </div>
            <div
              className="mt-4"
              style={{
                background: "var(--fill-1)",
                border: "1px solid var(--hairline)",
                borderRadius: 16,
                padding: 16,
              }}
            >
              <Skeleton height="2rem" width="100%" rounded="lg" />
            </div>
          </div>
        </div>
      </main>
    );
  }

  if (!profile) {
    return (
      <main
        className="flex min-h-dvh items-center justify-center px-6 text-center"
        style={{ color: "var(--theme-text)" }}
      >
        <div>
          <h1 className="page-title mb-2">User not found</h1>
          <p className="page-subtitle">@{username} doesn&apos;t exist on Whisper.</p>
        </div>
      </main>
    );
  }

  const isSelfView = Boolean(myId && profile.id === myId);

  /* The friend button's label, icon and behaviour for the current state. */
  const friendButton = (() => {
    if (isSelfView || relation === null || !myId) return null;

    /* Cased tiles, not strokes: every relationship state sits in a solid
       elevated square with a visible border and ink, readable in both
       themes. */
    const base =
      "grid h-11 w-11 flex-none place-items-center transition-colors disabled:opacity-60";
    const glassStyle: CSSProperties = {
      borderRadius: 14,
      background: "var(--theme-elevated)",
      border: "1px solid var(--theme-border)",
      color: "var(--theme-text)",
      boxShadow: "var(--elev-1)",
    };

    switch (relation) {
      case "none":
        return (
          <motion.button
            key="add"
            type="button"
            aria-label="Add friend"
            title="Add friend"
            onClick={() => void handleAddFriend()}
            disabled={friendBusy}
            whileTap={reduced ? undefined : { scale: 0.96 }}
            transition={spring.snappy}
            className={base}
            style={{
              borderRadius: 14,
              background:
                "var(--profile-brand-gradient)",
              color: "#ffffff",
              textShadow: "0 1px 10px rgba(5, 5, 20, 0.28)",
              boxShadow:
                "0 4px 20px color-mix(in srgb, var(--brand-blue) 34%, transparent), inset 0 1px 0 rgba(255,255,255,0.24)",
            }}
          >
            {friendBusy ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <UserPlus size={16} aria-hidden />
            )}
          </motion.button>
        );
      case "outgoing":
        return (
          <motion.button
            key="outgoing"
            type="button"
            aria-label="Friend request pending — tap to cancel"
            title="Request pending — tap to cancel"
            onClick={() => void handleCancelRequest()}
            disabled={friendBusy}
            whileTap={reduced ? undefined : { scale: 0.96 }}
            transition={spring.snappy}
            className={base}
            style={{
              ...glassStyle,
              color: "var(--theme-warning)",
              borderColor: "color-mix(in srgb, var(--theme-warning) 40%, transparent)",
            }}
          >
            {friendBusy ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Clock size={16} aria-hidden />
            )}
          </motion.button>
        );
      case "incoming":
        return (
          <motion.button
            key="incoming"
            type="button"
            aria-label="Accept friend request"
            title="Accept friend request"
            onClick={() => void handleAcceptRequest()}
            disabled={friendBusy}
            whileTap={reduced ? undefined : { scale: 0.96 }}
            transition={spring.snappy}
            className={base}
            style={{
              borderRadius: 12,
              background: "var(--theme-success)",
              color: "#05050a",
              boxShadow:
                "0 4px 20px color-mix(in srgb, var(--theme-success) 30%, transparent)",
            }}
          >
            {friendBusy ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Check size={16} strokeWidth={2.6} aria-hidden />
            )}
          </motion.button>
        );
      case "friend":
        return (
          <motion.button
            key="friend"
            type="button"
            aria-label="Friends — tap to manage"
            title="Friends"
            onClick={() => setRemoveConfirmOpen(true)}
            disabled={friendBusy}
            whileTap={reduced ? undefined : { scale: 0.96 }}
            transition={spring.snappy}
            className={base}
            style={{
              ...glassStyle,
              color: "var(--profile-brand-blue-ink)",
              background:
                "color-mix(in srgb, var(--brand-cyan) 12%, var(--theme-elevated))",
              borderColor:
                "color-mix(in srgb, var(--brand-blue) 32%, transparent)",
            }}
          >
            <UserCheck size={16} aria-hidden />
          </motion.button>
        );
      case "blocked":
        /* A blocked person gets no friend affordance; the ⋯ sheet carries
           the unblock action. */
        return null;
    }
  })();

  return (
    <main
      /* `.profile-page` carries the shared cover/ambient brand tokens, so this
         page and /profile are the same surface in two modes. */
      className={`profile-page relative min-h-dvh overflow-x-clip ${myId ? "pb-28" : "pb-10"}`}
      style={{ color: "var(--theme-text)" }}
    >
      {/* Behind everything, as before: the drifting emoji and the word wall. */}
      <WhisperWordCloud />

      <motion.div
        className="relative z-10 mx-auto w-full max-w-5xl"
        initial="hidden"
        animate="visible"
        transition={{ staggerChildren: 0.06, delayChildren: 0.04 }}
      >
        {/* ── COVER ─────────────────────────────────────────────────── */}
        <motion.div variants={itemVariants}>
          <ProfileCover />
        </motion.div>

        <div className="px-4">
          {/* ── AVATAR + IDENTITY ───────────────────────────────────── */}
          <motion.div variants={itemVariants}>
            <ProfileAvatar
              avatarUrl={revealedLabel ? (publicIdentity?.avatar_url ?? profile.avatar_url) : generatedAvatarUrl(profile.id)}
              displayName={profileLabel}
              username={anonymousMode ? null : profile.username}
            />
          </motion.div>

          <motion.div variants={itemVariants}>
            <IdentityBlock
              displayName={profileLabel}
              username={anonymousMode ? null : profile.username}
              bio={anonymousMode ? null : profile.bio}
              verified={ownerVerified}
              userId={profile.id}
              anonymous={anonymousMode}
            />
          </motion.div>

          {/* An outside visitor who was given the real identity sees a small,
              explicit marker. Without it the page reads as if the anonymous
              handle were the account's name, which is exactly the confusion
              this gate exists to remove. */}
          {revealedLabel && (
            <motion.div variants={itemVariants}>
              <p className="mt-1 text-[11px] theme-text-subtle">
                This is the public identity behind the anonymous link. Your display name is
                shown here because the owner allowed it.
              </p>
            </motion.div>
          )}

          {/* ── STATS ─────────────────────────────────────────────────
              Friends is the relationship column. Other people's rosters
              are private by RLS, so the count is display-only — no link
              to a list the viewer is not allowed to see. */}
          <motion.div variants={itemVariants}>
            <ProfileStatsRow stats={stats} />
          </motion.div>

          {/* ── VERIFIED ROW (when the owner is verified) ─────────────── */}
          {ownerVerified && (
            <motion.div variants={itemVariants}>
              <VerifiedRow
                state="verified"
                expiresAt={null}
                label="Verified by Whisper Officials"
              />
            </motion.div>
          )}

          {/* ── ACTION BUTTONS ──────────────────────────────────────── */}
          <motion.div variants={itemVariants} className="flex gap-2" style={{ marginTop: 12 }}>
            {relation === "blocked" ? (
              /* THE BLOCKED STATE. A block pauses everything between the two
                 of you, so the whisper CTA becomes what is true: a Blocked
                 button. It opens the same glass container as the send form,
                 wearing the block panel instead of the write box, with the
                 unblock action one tap inside. */
              <motion.button
                type="button"
                onClick={() => setSendOpen(true)}
                whileTap={reduced ? undefined : { scale: 0.985 }}
                transition={spring.snappy}
                className="flex h-11 flex-1 items-center justify-center gap-1.5 font-semibold"
                style={{
                  borderRadius: 14,
                  fontSize: 13.5,
                  fontWeight: 600,
                  background:
                    "color-mix(in srgb, var(--theme-error) 12%, var(--theme-elevated))",
                  border: "1px solid color-mix(in srgb, var(--theme-error) 30%, transparent)",
                  color: "var(--theme-error)",
                }}
              >
                <ShieldOff size={14} aria-hidden /> Blocked
              </motion.button>
            ) : (
              <motion.button
                type="button"
                onClick={() => setSendOpen(true)}
                whileTap={reduced ? undefined : { scale: 0.985 }}
                transition={spring.snappy}
                className="flex h-11 flex-1 items-center justify-center gap-1.5 font-bold"
                style={{
                  color: "#ffffff",
                  textShadow: "0 1px 10px rgba(5, 5, 20, 0.28)",
                  borderRadius: 14,
                  fontSize: 13.5,
                  fontWeight: 700,
                  background:
                    "var(--profile-brand-gradient)",
                  boxShadow:
                    "0 4px 20px color-mix(in srgb, var(--brand-blue) 34%, transparent), inset 0 1px 0 rgba(255,255,255,0.24)",
                }}
              >
                <Send size={14} aria-hidden /> Send anonymous whisper
              </motion.button>
            )}

            {/* Friend action — real state, real writes. See the state
                machine above; the follow system this replaces never
                existed in Whisper's relationship model. */}
            {friendButton}

            <motion.button
              type="button"
              aria-label="Profile options"
              onClick={() => setOptionsOpen(true)}
              whileTap={reduced ? undefined : { scale: 0.96 }}
              transition={spring.snappy}
              className="grid h-11 w-11 flex-none place-items-center transition-colors hover:bg-[var(--fill-2)]"
              style={{
                borderRadius: 14,
                background: "var(--theme-elevated)",
                border: "1px solid var(--theme-border)",
                color: "var(--theme-text)",
                boxShadow: "var(--elev-1)",
              }}
            >
              <MoreHorizontal size={17} aria-hidden />
            </motion.button>
          </motion.div>

          {/* ── WHISPER LINK ROW ────────────────────────────────────── */}
          {!anonymousMode && (
            <motion.div variants={itemVariants}>
              <WhisperLinkRow username={profile.username} />
            </motion.div>
          )}

          {/* ── TABS + CONTENT GRID ─────────────────────────────────── */}
          <motion.div variants={itemVariants}>
            <ProfileContent profileId={profile.id} myId={myId} isOwn={false} />
          </motion.div>
        </div>
      </motion.div>

      {/* The tab bar arrives with signed-in users, exactly as on /profile.
          Anonymous visitors get the page chrome-free, as before. */}
      {myId && <BottomNavigation />}

      {/* ── Overlays ──────────────────────────────────────────────────── */}
      <SendWhisperSheet
        open={sendOpen}
        onClose={closeSendSheet}
        blocked={relation === "blocked"}
        onUnblock={() => void handleUnblock()}
        unblockBusy={blockBusy}
        receiver={{
          id: profile.id,
          username: profile.username,
          displayName: profileLabel,
          avatarUrl: anonymousMode ? null : (revealedLabel ? publicIdentity?.avatar_url ?? profile.avatar_url : profile.avatar_url),
          bio: anonymousMode ? null : profile.bio,
          verified: ownerVerified,
          anonymousIdentity: anonymousMode,
        }}
      />

      <ProfileOptionsSheet
        open={optionsOpen}
        onClose={() => setOptionsOpen(false)}
        mode="other"
        onRelationChanged={() => void refreshRelation()}
        profile={{
          id: profile.id,
          username: profile.username,
          displayName: profileLabel,
        }}
        identityLabel={anonymousMode ? profileLabel : undefined}
      />

      <ConfirmDialog
        open={removeConfirmOpen}
        onCancel={() => setRemoveConfirmOpen(false)}
        title="Remove friend?"
        description={`${profileLabel} will be removed from your friends. You can send a new friend request any time.`}
        confirmLabel={friendBusy ? "Removing..." : "Remove friend"}
        tone="danger"
        loading={friendBusy}
        onConfirm={() => {
          setRemoveConfirmOpen(false);
          void handleRemoveFriend();
        }}
      />

      <style>{COVER_EDGE_CSS}</style>
    </main>
  );
}
