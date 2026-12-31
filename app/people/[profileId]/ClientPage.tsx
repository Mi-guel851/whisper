"use client";

import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type CSSProperties } from "react";
import { useParams, useRouter } from "next/navigation";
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
import { getCachedSession } from "@/lib/supabase/session";
import { useAnonNames } from "@/lib/anonNames";
import { generatedAvatarUrl } from "@/lib/generatedAvatar";
import WhisperWordCloud from "@/components/WhisperWordCloud";
import BottomNavigation from "@/components/BottomNavigation";
import ConfirmDialog from "@/components/ConfirmDialog";
import { Skeleton } from "@/components/Skeleton";
import { fadeUp, respectMotion, spring } from "@/lib/motion";
import useSafeReducedMotion from "@/lib/useSafeReducedMotion";
import { fetchVerifiedAuthors } from "@/lib/verification";
import { useToast } from "@/components/ToastProvider";
import { openDirectConversation } from "@/lib/openDirectConversation";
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
} from "@/components/profile/ProfileShared";
import ProfileContent from "@/components/profile/ProfileContent";
import ProfileOptionsSheet from "@/components/profile/ProfileOptionsSheet";
import { peekSession } from "@/lib/supabase/session";
import {
  peekProfileCache,
  profileCacheFresh,
  writeProfileCache,
} from "@/lib/profilePageCache";

/** In-app anonymous profile. Public anonymous sending lives exclusively at /u/[username]. */

/** The columns this page reads. One list, so the fetch and the realtime
 *  refetch can never drift apart and quietly stop showing a field. */
const PROFILE_COLUMNS = "id";

type PublicProfileRow = {
  id: string;
};

type PeopleSnapshot = {
  profile: PublicProfileRow;
  ownerVerified: boolean;
  myId: string;
  relation: Relationship | null;
  relationRequestId: string | null;
};

export default function PublicProfile() {
  const params = useParams();
  const router = useRouter();
  const subjectId = params.profileId as string;
  const reduced = useSafeReducedMotion();
  const { showToast } = useToast();

  /* Cache-first revisit (lib/profilePageCache.ts): seed from the session
     snapshot keyed by viewer+subject so returning to this profile paints
     instantly; the load effect below revalidates silently when stale.
     Account-keyed, so a switch never paints another viewer's relation. */
  const [seed] = useState(() => {
    const viewer = peekSession()?.user?.id;
    return viewer
      ? peekProfileCache<PeopleSnapshot>(`people-profile:${viewer}:${subjectId}`)
      : null;
  });
  const [profile, setProfile] = useState<PublicProfileRow | null>(
    seed?.value.profile ?? null
  );
  const [checkingProfile, setCheckingProfile] = useState(!seed?.value);
  /* Server-computed (profile_is_verified_by_username): true only while the
     owner has Whisper Officials–approved verification that hasn't expired. */
  const [ownerVerified, setOwnerVerified] = useState(seed?.value.ownerVerified ?? false);
  const [myId, setMyId] = useState<string | null>(seed?.value.myId ?? null);
  const anonymousMode = true;
  const nameOf = useAnonNames(profile?.id ? [profile.id] : []);
  const profileLabel = nameOf(profile?.id);

  /* Friendship state — loaded on arrival so the button never flashes the
     wrong verb, then kept current by every action below. */
  const [relation, setRelation] = useState<Relationship | null>(seed?.value.relation ?? null);
  const [relationRequestId, setRelationRequestId] = useState<string | null>(seed?.value.relationRequestId ?? null);
  /* Friend actions write through: without this a revisit inside the TTL
     resurrects the pre-action relation from the snapshot. */
  useEffect(() => {
    if (!myId || relation === null) return;
    const key = `people-profile:${myId}:${subjectId}`;
    const snap = peekProfileCache<PeopleSnapshot>(key);
    if (snap && (snap.value.relation !== relation || snap.value.relationRequestId !== relationRequestId)) {
      writeProfileCache<PeopleSnapshot>(key, { ...snap.value, relation, relationRequestId });
    }
  }, [myId, subjectId, relation, relationRequestId]);
  const [friendBusy, setFriendBusy] = useState(false);
  const [removeConfirmOpen, setRemoveConfirmOpen] = useState(false);

  const [chatBusy, setChatBusy] = useState(false);
  const chatInFlight = useRef<string | null>(null);
  const chatScope = useRef("");
  const scope = `${myId}:${subjectId}`;
  useEffect(() => {
    chatScope.current = scope;
  }, [scope]);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const chatIntentOpened = useRef<string | null>(null);
  const openChat = useCallback(async () => {
    if (!profile || profile.id !== subjectId || chatInFlight.current === scope) return;
    if (!myId) { router.push("/login"); return; }
    if (myId === profile.id) { router.push("/inbox"); return; }
    if (relation === "blocked") { setOptionsOpen(true); return; }
    chatInFlight.current = scope;
    setChatBusy(true);
    try { const id = await openDirectConversation(myId, profile.id); if (chatScope.current === scope) router.push(`/chat/${id}`); }
    catch (error) { showToast(error instanceof Error ? error.message : "Couldn't open this chat."); }
    finally { if (chatInFlight.current === scope) chatInFlight.current = null; if (chatScope.current === scope) setChatBusy(false); }
  }, [profile, subjectId, myId, relation, router, showToast, scope]);
  const openChatFromIntent = useEffectEvent(() => void openChat());
  useEffect(() => {
    if (!profile || !myId || relation === null || chatIntentOpened.current === profile.id) return;
    const query = new URLSearchParams(window.location.search);
    if (query.get("chat") !== "1" && query.get("send") !== "1") return;
    chatIntentOpened.current = profile.id;
    queueMicrotask(openChatFromIntent);
  }, [profile, myId, relation]);

  const itemVariants = useMemo(() => respectMotion(fadeUp, reduced), [reduced]);

  useEffect(() => {
    let cancelled = false;

    async function loadProfile() {
      /* Seeded revisit: keep everything painted. Only a cold load (or a
         different subject) resets to the skeleton. */
      const seededHere = profile?.id === subjectId;
      if (!seededHere) {
        setCheckingProfile(true); setProfile(null); setRelation(null); setOwnerVerified(false);
      }
      setChatBusy(false);
      if (seededHere && profileCacheFresh(seed)) return;
      const session = await getCachedSession();
      if (cancelled) return;
      if (!session) { if (!cancelled) router.replace("/login"); return; }
      if (!cancelled) setMyId(session.user.id);

      if (!/^[0-9a-f-]{36}$/i.test(subjectId)) { setCheckingProfile(false); return; }
      const { data } = await supabase
        .from("profiles")
        .select(PROFILE_COLUMNS)
        .eq("id", subjectId)
        .single<PublicProfileRow>();

      if (cancelled) return;

      if (data) {
        setProfile(data);

        /* Fire-and-forget: the badge is one boolean, answered by the server.
           Fails quiet — a fetch error reads as "not verified", never as a
           broken page. */
        fetchVerifiedAuthors([data.id])
          .then((verified) => {
            if (cancelled) return;
            const isVerified = verified.has(data.id);
            setOwnerVerified(isVerified);
            const key = `people-profile:${session.user.id}:${data.id}`;
            const existing = peekProfileCache<PeopleSnapshot>(key)?.value;
            if (existing) {
              writeProfileCache<PeopleSnapshot>(key, {
                ...existing,
                ownerVerified: isVerified,
              });
            }
          })
          .catch(() => {});

        /* Fire-and-forget: a view count is not worth delaying first paint for. */
        void supabase.from("profile_views").insert({ profile_id: data.id });

        /* The relationship read happens here, once both ids are known. */
        if (session) {
          fetchRelationship(session.user.id, data.id)
            .then((state) => {
              if (cancelled) return;
              setRelation(state.relation);
              setRelationRequestId(state.requestId);
              writeProfileCache<PeopleSnapshot>(
                `people-profile:${session.user.id}:${data.id}`,
                {
                  profile: data,
                  ownerVerified,
                  myId: session.user.id,
                  relation: state.relation,
                  relationRequestId: state.requestId,
                }
              );
            })
            .catch(() => {
              if (!cancelled) showToast("Could not load friendship status. Please reload.");
            });
        } else {
          setRelation("none");
        }
      }

      if (!cancelled) setCheckingProfile(false);
    }

    void loadProfile().catch(() => { if (!cancelled) { setProfile(null); setCheckingProfile(false); showToast("Couldn't load this profile."); } });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subjectId, showToast, router]);

  const profileId = profile?.id ?? null;
  const stats = useProfileStats(profileId);

  /* ----------------------------------------------------------------------
   * Friend actions. Each one talks to the server first and only moves local
   * state after the server agrees — the same discipline as the Friends hub.
   * -------------------------------------------------------------------- */

  const handleAddFriend = useCallback(async () => {
    if (!profileId || friendBusy) return;
    setFriendBusy(true);
    /* Optimistic: the button reads "Requested" on the tap. The refusal
       branches below put the previous relation back; the success branch
       still re-reads the pair so the cancel affordance gets its real
       request id. */
    const previousRelation = relation;
    setRelation("outgoing");

    const result = await addFriend(profileId);

    if (result.ok) {
      const fresh = await fetchRelationship(myId, profileId);
      setRelation(fresh.relation);
      setRelationRequestId(fresh.requestId);
      showToast("Friend request sent.", { variant: "success" });
    } else if (!result.ok && result.rateLimited) {
      setRelation(previousRelation);
      showToast(
        `Slow down — try again in ${formatCooldown(result.retryAfterSeconds)}.`,
        { variant: "error" }
      );
    } else if (!result.ok) {
      setRelation(previousRelation);
      showToast(result.error || "Friend request failed. Please try again.", {
        variant: "error",
      });
    }
    setFriendBusy(false);
  }, [profileId, friendBusy, showToast, myId, relation]);

  const handleCancelRequest = useCallback(async () => {
    if (!relationRequestId || friendBusy) return;
    setFriendBusy(true);
    /* Optimistic: back to "+ Add" on the tap, restored on refusal. */
    const previousRequestId = relationRequestId;
    setRelation("none");
    setRelationRequestId(null);

    const result = await cancelFriendRequest(previousRequestId);

    if (result.ok) {
      showToast("Friend request cancelled.");
    } else {
      setRelation("outgoing");
      setRelationRequestId(previousRequestId);
      showToast(result.error || "Please try again.", { variant: "error" });
    }
    setFriendBusy(false);
  }, [relationRequestId, friendBusy, showToast]);

  const handleAcceptRequest = useCallback(async () => {
    if (!relationRequestId || friendBusy) return;
    setFriendBusy(true);
    /* Optimistic: "Friends" on the tap; the refusal branch re-reads the
       pair below, which settles the button back to whatever is true. */
    const previousRequestId = relationRequestId;
    setRelation("friend");
    setRelationRequestId(null);

    const result = await acceptFriendRequest(previousRequestId);

    if (result.ok) {
      showToast("Friend added.", { variant: "success" });
    } else {
      setRelation("incoming");
      setRelationRequestId(previousRequestId);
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
    /* Optimistic: "+ Add" on the tap; only a refusal that is not already
       the desired end state brings "Friends" back. */
    setRelation("none");

    const result = await removeFriend(profileId);

    if (result.ok) {
      showToast("Removed from your friends.");
    } else {
      showToast(result.error || "Please try again.", { variant: "error" });
      if (result.error !== "They're no longer in your friends list.") {
        setRelation("friend");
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


  /* ---------------------------------------------------------------------- */

  if (checkingProfile || (profile && profile.id !== subjectId)) {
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
          <p className="page-subtitle">This profile is unavailable.</p>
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
            
            transition={spring.snappy}
            className={base}
            style={{
              borderRadius: 14,
              background:
                "var(--profile-brand-gradient)",
              color: "var(--profile-brand-ink)",
              boxShadow: "var(--elev-1)",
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
            
            transition={spring.snappy}
            className={base}
            style={{
              borderRadius: 12,
              background: "var(--theme-success)",
              color: "#05050a",
              boxShadow: "var(--elev-1)",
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
              avatarUrl={generatedAvatarUrl(profile.id)}
              displayName={profileLabel}
              username={null}
            />
          </motion.div>

          <motion.div variants={itemVariants}>
            <IdentityBlock
              displayName={profileLabel}
              username={null}
              bio={null}
              verified={ownerVerified}
              userId={profile.id}
              anonymous={anonymousMode}
            />
          </motion.div>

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
                onClick={() => void openChat()}
                disabled={chatBusy}
                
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
                onClick={() => void openChat()}
                disabled={chatBusy}
                
                transition={spring.snappy}
                className="flex h-11 flex-1 items-center justify-center gap-1.5 font-bold"
                style={{
                  color: "var(--profile-brand-ink)",
                  borderRadius: 14,
                  fontSize: 13.5,
                  fontWeight: 700,
                  background:
                    "var(--profile-brand-gradient)",
                  boxShadow: "var(--elev-1)",
                }}
              >
                <Send size={14} aria-hidden /> {chatBusy ? "Opening…" : "Message"}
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
      <ProfileOptionsSheet
        open={optionsOpen}
        onClose={() => setOptionsOpen(false)}
        mode="other"
        onRelationChanged={() => void refreshRelation()}
        profile={{
          id: profile.id,
          username: profileLabel,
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

