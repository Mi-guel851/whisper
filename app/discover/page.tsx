"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import {
  ArrowRight,
  Check,
  ChevronRight,
  Compass,
  FileText,
  Gamepad2,
  Headphones,
  HelpCircle,
  Loader2,
  Lock,
  MessageSquareDiff,
  Newspaper,
  ScrollText,
  Sparkles,
  UserPlus,
  Users2,
  type LucideIcon,
} from "lucide-react";

import BottomNavigation from "@/components/BottomNavigation";
import VerifiedBadge from "@/components/verification/VerifiedBadge";
import { supabase } from "@/lib/supabase/client";
import { getCachedSession, peekSession } from "@/lib/supabase/session";
import { peekSwr, writeSwr, swrFresh, swrKey, invalidateSwr } from "@/lib/swrCache";
import { presenceManager } from "@/lib/realtime/presence";
import { useAnonNames } from "@/lib/anonNames";
import { useVerifiedUsers } from "@/lib/useVerifiedUsers";
import { generatedAvatarUrl } from "@/lib/generatedAvatar";
import { sendFriendRequest } from "@/lib/verification";
import { useToast } from "@/components/ToastProvider";
import { useSafeReducedMotion } from "@/lib/useSafeReducedMotion";
import { fadeUp, respectMotion } from "@/lib/motion";

/* ---------------------------------------------------------------------------
 * Discover — the hub for everything Whisper beyond the feed.
 *
 * Layout, top to bottom:
 *   1. Header: the Discover wordmark, its EXPLORE seal, the tagline, and a
 *      REAL live "friends online" chip driven by presence.
 *   2. Featured: Friends (with a REAL live online count from presence),
 *      Whisper Games, Public Feed — three immersive gradient hero cards that
 *      orbit the page like the rest of the product's artwork.
 *   3. People You May Know: real candidates from find_match_candidates,
 *      rendered with each person's Whisper identity (anon name, real avatar
 *      or generated face, verification seal), a real "N mutual" count from
 *      the mutual_friend_counts RPC, and a REAL Add button that goes through
 *      the rate-limited sendFriendRequest route — the same path as everywhere
 *      else. No emoji, no faked data, no follower counts.
 *   4. Support: feedback, contact, help, guidelines.
 *   5. Legal: privacy, terms.
 *
 * Presentation notes (2026-10 redesign):
 *   The page was restyled against a modern social-discovery reference (tall
 *   media cards, story-rail people chips, bold section rhythm, glass chips and
 *   layered art) WITHOUT importing any of that app's branding, copy, assets or
 *   layout. Every feature, string, datum and interaction below is the same one
 *   the page already shipped — only the visual layer moved.
 *
 * Theme: everything chrome reads --theme-* tokens; the three hero cards are
 * fixed brand gradients, the way the profile cover is — decorative art, not
 * interface — so their ink is fixed white via the `.on-dark` island. The
 * ambient glows behind the page are token-derived, so the light theme gets a
 * soft-tinted wash instead of dark blobs.
 * ------------------------------------------------------------------------- */

const RAIL_COUNT = 8;

type Candidate = {
  profile_id: string;
  country_code: string | null;
  active_recent: boolean;
};

type RailPerson = {
  id: string;
  displayName: string | null;
  username: string | null;
  avatarUrl: string | null;
  activeRecent: boolean;
};

type HeroTile = {
  href: string;
  title: string;
  desc: string;
  icon: LucideIcon;
  gradient: string;
  glow: string;
  /** Presentation-only accent ink for the title's final word on the art. */
  titleTint: string;
  badge?: { label: string; pulse?: boolean };
};

/* ORDER IS THE CONTRACT (2026-11-18): the Public Feed leads the rail on both
   surfaces, then Friends, then Whisper Games. Native (`app/(tabs)/discover.tsx`)
   carries the same list in the same order. */
const HERO_TILES: HeroTile[] = [
  {
    href: "/public-feed",
    title: "Public Feed",
    desc: "Whispers from across Whisper.",
    icon: Newspaper,
    gradient: "linear-gradient(145deg, #9d174d 0%, #ec4899 100%)",
    glow: "rgba(236, 72, 153, 0.4)",
    titleTint: "#fbcfe8",
  },
  {
    href: "/friends?tab=friends",
    title: "Friends",
    desc: "Connect, chat & meet new friends.",
    icon: Users2,
    gradient: "linear-gradient(145deg, #6d28d9 0%, #a855f7 100%)",
    glow: "rgba(139, 92, 246, 0.45)",
    titleTint: "#e9d5ff",
  },
  {
    href: "/games",
    title: "Whisper Games",
    desc: "Play, have fun and win rewards.",
    icon: Gamepad2,
    gradient: "linear-gradient(145deg, #0e7490 0%, #22d3ee 100%)",
    glow: "rgba(34, 211, 238, 0.4)",
    titleTint: "#a5f3fc",
  },
];

const SUPPORT_CARDS: { href: string; label: string; icon: LucideIcon; tint: string }[] = [
  { href: "/feedback", label: "Feedback", icon: MessageSquareDiff, tint: "#f59e0b" },
  { href: "/contact-support", label: "Support", icon: Headphones, tint: "#38bdf8" },
  { href: "/help-center", label: "Help Center", icon: HelpCircle, tint: "#a855f7" },
  { href: "/community-guidelines", label: "Guidelines", icon: ScrollText, tint: "#10b981" },
];

const LEGAL_ROWS: { href: string; label: string; desc: string; icon: LucideIcon; tint: string }[] = [
  {
    href: "/privacy",
    label: "Privacy Policy",
    desc: "How your data is handled",
    icon: Lock,
    tint: "#a855f7",
  },
  {
    href: "/terms",
    label: "Terms of Service",
    desc: "Read the app terms",
    icon: FileText,
    tint: "#38bdf8",
  },
];

function validCandidates(value: unknown): Candidate[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (row): row is Candidate =>
      Boolean(row) &&
      typeof row === "object" &&
      typeof (row as Candidate).profile_id === "string"
  );
}

export default function DiscoverPage() {
  const reduced = useSafeReducedMotion();
  const { showToast } = useToast();

  /* SWR seed: revisit paints the rail instantly; fresh (<30s) skips the
     friends query + candidates/mutuals RPCs entirely. */
  const [seed] = useState(() => {
    const uid = peekSession()?.user?.id;
    return uid ? peekSwr<{ friendIds: string[]; people: RailPerson[]; mutuals: Record<string, number> }>(swrKey(uid, "discover")) : null;
  });
  const [friendIds, setFriendIds] = useState<string[]>(seed?.value.friendIds ?? []);
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);

  const [people, setPeople] = useState<RailPerson[]>(seed?.value.people ?? []);
  const [mutuals, setMutuals] = useState<Record<string, number>>(seed?.value.mutuals ?? {});
  const [railError, setRailError] = useState(false);
  const [railLoading, setRailLoading] = useState(!seed);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [requested, setRequested] = useState<Set<string>>(new Set());

  const itemVariants = useMemo(() => respectMotion(fadeUp, reduced), [reduced]);

  /* Presence: the "N online" badge on the Friends card is a real presence
     roster, not a static number. */
  useEffect(() => {
    let cancelled = false;
    let unsubscribePresence: (() => void) | undefined;

    async function load() {
      const session = await getCachedSession();
      if (!session || cancelled) return;

      const cached = peekSwr<{ friendIds: string[] }>(swrKey(session.user.id, "discover"));
      if (!cached || !swrFresh(cached, "page")) {
        const { data: friends } = await supabase
          .from("friends")
          .select("friend_id")
          .eq("user_id", session.user.id);
        if (!cancelled) {
          const ids = (friends || []).map((f) => f.friend_id);
          setFriendIds(ids);
          const prev = peekSwr<{ friendIds: string[]; people: RailPerson[]; mutuals: Record<string, number> }>(swrKey(session.user.id, "discover"));
          if (prev) writeSwr(swrKey(session.user.id, "discover"), { ...prev.value, friendIds: ids });
        }
      }

      unsubscribePresence = presenceManager.subscribe((users) => {
        if (!cancelled) setOnlineUserIds(users.map((u) => u.id));
      });
      void presenceManager.connect(session.user.id);
    }

    load();
    return () => {
      cancelled = true;
      unsubscribePresence?.();
    };
  }, []);

  /* People You May Know: server-ranked candidates (excludes self, friends,
     blocks, pending requests, opt-outs, bans), then the display fields,
     then the shared-friend count. Each step degrades quietly — a missing
     RPC just hides its one embellishment. */
  useEffect(() => {
    let cancelled = false;

    async function loadRail() {
      const session = await getCachedSession();
      if (!session) {
        setRailLoading(false);
        return;
      }
      const cached = peekSwr<{ friendIds: string[]; people: RailPerson[]; mutuals: Record<string, number> }>(swrKey(session.user.id, "discover"));
      if (cached && swrFresh(cached, "page")) {
        setPeople(cached.value.people);
        setMutuals(cached.value.mutuals);
        setRailLoading(false);
        return;
      }

      const { data, error } = await supabase.rpc("find_match_candidates", { p_page: 0 });
      if (cancelled) return;
      if (error) {
        console.warn("Discover people scan unavailable:", error.message);
        setRailError(true);
        setRailLoading(false);
        return;
      }

      const candidates = validCandidates(data)
        .filter((candidate) => candidate.profile_id !== session.user.id)
        .slice(0, RAIL_COUNT);

      if (candidates.length === 0) {
        setPeople([]);
        writeSwr(swrKey(session.user.id, "discover"), { friendIds: cached?.value.friendIds ?? [], people: [], mutuals: {} });
        setRailLoading(false);
        return;
      }

      const ids = candidates.map((c) => c.profile_id);

      /* Display fields in one batched fetch; the anon name and verification
         seal come from the shared hooks, exactly like the friends hub. */
      const railPeople = candidates.map((c) => {

          return {
            id: c.profile_id,
            displayName: null,
            username: null,
            avatarUrl: null,
            activeRecent: c.active_recent,
          };
        });
      setPeople(railPeople);

      /* Shared-friend counts. Input order is preserved by the RPC, but we
         zip by id to be safe. Without the migration this 404s — the rail
         still ships, just without the mutuals chip. */
      const { data: counts } = await supabase.rpc("mutual_friend_counts", {
        p_candidate_ids: ids,
      });
      if (cancelled) return;
      const countsById: Record<string, number> = {};
      for (const row of (counts || []) as { candidate_id: string; mutual_count: number }[]) {
        countsById[row.candidate_id] = row.mutual_count;
      }
      setMutuals(countsById);
      writeSwr(swrKey(session.user.id, "discover"), {
        friendIds: cached?.value.friendIds ?? friendIds,
        people: railPeople,
        mutuals: countsById,
      });

      setRailLoading(false);
    }

    loadRail();
    return () => {
      cancelled = true;
    };
  }, []);

  const railIds = useMemo(() => people.map((p) => p.id), [people]);
  const nameOf = useAnonNames(railIds);
  const isVerified = useVerifiedUsers(railIds);

  const onlineFriendCount = useMemo(() => {
    const online = new Set(onlineUserIds);
    let count = 0;
    for (const id of friendIds) if (online.has(id)) count += 1;
    return count;
  }, [friendIds, onlineUserIds]);

  async function addFriend(personId: string) {
    if (busyId) return;
    setBusyId(personId);
    /* Optimistic: the card reads "Requested" on the tap, not on the round
       trip. The busy spinner stays on the button while the write is in
       flight; a refusal (or the rate limit) takes the card back to "+ Add". */
    setRequested((current) => new Set(current).add(personId));
    const unrequest = () =>
      setRequested((current) => {
        const next = new Set(current);
        next.delete(personId);
        return next;
      });

    /* The rate-limited server route: cooldown state lives in the database,
       duplicate/self/blocked checks live in send_friend_request. */
    const result = await sendFriendRequest(personId);

    if (result.ok) {
      const uid = peekSession()?.user?.id;
      if (uid) invalidateSwr(swrKey(uid, "discover"));
      showToast(result.duplicate ? "Already sent — it's still waiting for them." : "Friend request sent.", {
        variant: "success",
      });
      setBusyId(null);
      return;
    }

    unrequest();
    if (!result.ok && result.rateLimited) {
      showToast("Slow down! You're sending friend requests too quickly. Try again shortly.", {
        variant: "error",
      });
      setBusyId(null);
      return;
    }

    showToast((result as { error?: string }).error ?? "Friend request failed.", {
      variant: "error",
    });
    setBusyId(null);
  }

  return (
    <main className="discover-page min-h-dvh pb-28">
      {/* Ambient glows — token-derived, so the light theme gets a soft tint
          instead of dark blobs. `.discover-ambient` already halves them in
          light mode. */}
      <div className="discover-ambient pointer-events-none fixed inset-0 -z-10 overflow-hidden" aria-hidden>
        <div
          className="absolute -top-32 -left-32 h-[520px] w-[520px] rounded-full blur-[110px]"
          style={{ background: "color-mix(in srgb, var(--theme-accent-purple) 20%, transparent)" }}
        />
        <div
          className="absolute -top-20 right-0 h-[420px] w-[420px] rounded-full blur-[100px]"
          style={{ background: "color-mix(in srgb, var(--theme-info) 12%, transparent)" }}
        />
        <div
          className="absolute bottom-0 left-1/2 h-[600px] w-[700px] -translate-x-1/2 rounded-full blur-[120px]"
          style={{ background: "color-mix(in srgb, var(--theme-accent-pink) 10%, transparent)" }}
        />
      </div>

      <div className="mx-auto w-full max-w-[1180px] px-4 pb-4 pt-8 sm:px-7 sm:pt-10">
        <motion.div
          initial="hidden"
          animate="visible"
          transition={{ staggerChildren: 0.06, delayChildren: 0.04 }}
        >
          {/* ── HEADER ─────────────────────────────────────────────── */}
          <motion.header variants={itemVariants} className="relative mb-8 sm:mb-10">
            <div className="relative flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h1
                  className="text-[42px] font-black leading-[0.95] tracking-[-0.045em] sm:text-[58px]"
                  style={{
                    fontFamily: "Georgia, 'Times New Roman', Times, serif",
                    fontStyle: "italic",
                    fontWeight: 900,
                    color: "var(--theme-text)",
                  }}
                >
                  Discover
                </h1>
                {/* Gradient rule under the wordmark — ties the header to the
                    brand gradient without tinting the ink. */}
                <div
                  aria-hidden
                  className="mt-2.5 h-[3px] w-16 rounded-full sm:w-20"
                  style={{
                    background:
                      "linear-gradient(90deg, var(--theme-accent-from), var(--theme-accent-purple), transparent)",
                  }}
                />
                <p
                  className="mt-3 max-w-[420px] text-[15px] font-medium leading-[1.5] sm:text-[16.5px]"
                  style={{ color: "var(--theme-text-secondary)", letterSpacing: "-0.012em" }}
                >
                  Your world, expanded.
                </p>
              </div>

              {/* `on-dark` + an explicit white: the seal sits on a fixed
                  accent gradient in both themes, and the bare `text-white`
                  this replaces is rewritten by the theme bridge — which would
                  flip the label to dark ink on a dark gradient in light mode. */}
              <span
                className="inline-flex flex-none items-center gap-1.5 rounded-full px-3.5 py-2 text-[10px] font-black tracking-[0.16em]"
                style={{
                  color: "var(--profile-brand-ink)",
                  background: "linear-gradient(135deg, var(--theme-accent-from), var(--theme-accent-purple))",
                  boxShadow: "var(--elev-1)",
                  marginTop: "0.4rem",
                }}
              >
                <Sparkles size={12} strokeWidth={2.6} aria-hidden />
                EXPLORE
              </span>
            </div>

            {onlineFriendCount > 0 && (
              <div
                className="relative mt-3.5 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold"
                style={{
                  background: "color-mix(in srgb, var(--theme-success) 12%, transparent)",
                  color: "var(--theme-success)",
                  border: "1px solid color-mix(in srgb, var(--theme-success) 25%, transparent)",
                }}
              >
                <span className="h-1.5 w-1.5 animate-pulse rounded-full" style={{ background: "var(--theme-success)" }} />
                {onlineFriendCount} friend{onlineFriendCount === 1 ? "" : "s"} online now
              </div>
            )}
          </motion.header>

          {/* ── FEATURED ───────────────────────────────────────────── */}
          <motion.section variants={itemVariants} aria-label="Featured">
            <SectionHeader icon={Compass} title="Featured" />

            <div
              className="dc-rail -mx-4 flex snap-x gap-3.5 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0 md:grid md:grid-cols-3 md:overflow-visible md:pb-0"
              style={{ scrollbarWidth: "none" }}
            >
              {HERO_TILES.map((tile) => (
                <HeroTileCard
                  key={tile.href}
                  tile={tile}
                  onlineCount={tile.href.startsWith("/friends") ? onlineFriendCount : 0}
                />
              ))}
            </div>
          </motion.section>

          {/* ── PEOPLE YOU MAY KNOW ────────────────────────────────── */}
          <motion.section variants={itemVariants} className="mt-9 sm:mt-11">
            <SectionHeader
              icon={Users2}
              title="People You May Know"
              action={
                <Link
                  href="/friends?tab=discover"
                  className="inline-flex items-center gap-1 text-[12px] font-bold transition-opacity hover:opacity-75"
                  style={{ color: "var(--theme-accent-purple)" }}
                >
                  See all <ArrowRight size={13} strokeWidth={2.6} />
                </Link>
              }
            />

            {railLoading ? (
              <div
                className="dc-rail -mx-4 flex gap-3.5 overflow-hidden px-4 sm:mx-0 sm:px-0"
                style={{ scrollbarWidth: "none" }}
              >
                {Array.from({ length: 4 }).map((_, index) => (
                  <div
                    key={index}
                    className="flex w-[152px] flex-none flex-col items-center gap-2 rounded-[20px] p-4"
                    style={{ background: "var(--fill-1)", border: "1px solid var(--hairline)" }}
                  >
                    <span className="skeleton h-[68px] w-[68px] rounded-full" />
                    <span className="skeleton h-3 w-24 rounded" />
                    <span className="skeleton h-3 w-16 rounded-full" />
                    <span className="skeleton mt-1 h-9 w-full rounded-[12px]" />
                  </div>
                ))}
              </div>
            ) : people.length === 0 ? (
              <div
                className="flex flex-col items-center gap-2 rounded-[22px] px-6 py-9 text-center"
                style={{
                  background:
                    "radial-gradient(90% 120% at 50% 0%, color-mix(in srgb, var(--theme-accent-purple) 8%, transparent), transparent 70%), var(--fill-1)",
                  border: "1px dashed color-mix(in srgb, var(--theme-accent-purple) 25%, var(--hairline))",
                }}
              >
                <span
                  className="grid h-11 w-11 place-items-center rounded-full"
                  style={{
                    background: "color-mix(in srgb, var(--theme-accent-purple) 13%, transparent)",
                    border: "1px solid color-mix(in srgb, var(--theme-accent-purple) 22%, transparent)",
                  }}
                >
                  <Users2 size={20} style={{ color: "var(--theme-accent-purple)" }} />
                </span>
                <p className="mt-1 text-[13.5px] font-semibold" style={{ color: "var(--theme-text)" }}>
                  {railError ? "People could not be loaded" : "Your next friend is out there"}
                </p>
                <p className="max-w-[300px] text-[12.5px]" style={{ color: "var(--theme-text-muted)" }}>
                  Run a private match scan in the friends hub to find people near you.
                </p>
                <Link
                  href="/friends?tab=discover"
                  className="mt-1.5 inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[12px] font-bold"
                  style={{
                    color: "var(--profile-brand-ink)",
                    background: "linear-gradient(135deg, var(--theme-accent-from), var(--theme-accent-purple))",
                    boxShadow: "var(--elev-1)",
                  }}
                >
                  Find a match <ArrowRight size={13} strokeWidth={2.6} />
                </Link>
              </div>
            ) : (
              <div
                className="dc-rail -mx-4 flex snap-x gap-3.5 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0"
                style={{ scrollbarWidth: "none" }}
              >
                {people.map((person) => {
                  const sent = requested.has(person.id);
                  const busy = busyId === person.id;
                  const mutualCount = mutuals[person.id] ?? 0;
                  const name = nameOf(person.id);
                  return (
                    <div
                      key={person.id}
                      className="dc-person group flex w-[152px] flex-none snap-start flex-col items-center gap-2 rounded-[20px] p-4 text-center"
                      style={{
                        background: "var(--fill-1)",
                        border: "1px solid var(--hairline)",
                      }}
                    >
                      {/* Face: the generated picture Whisper assigns every
                          account. PLAIN (2026-12-28): the gradient pad is
                          transparent now — the ring was borrowing the
                          story-ring language for "recently active", which is
                          exactly the language a real story ring will need. The
                          presence dot below still says who is around. */}
                      <div
                        className="rounded-full p-[2.5px]"
                        style={{
                          background: "transparent",
                          boxShadow: "none",
                        }}
                      >
                        <div className="relative">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={generatedAvatarUrl(person.id)}
                            alt=""
                            loading="lazy"
                            className="h-[68px] w-[68px] rounded-full object-cover"
                            style={{ border: "2.5px solid var(--theme-bg)" }}
                          />
                          {person.activeRecent && (
                            <span
                              className="absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full"
                              title="Recently active"
                              style={{
                                background: "var(--theme-success)",
                                border: "2.5px solid var(--theme-bg)",
                              }}
                            />
                          )}
                        </div>
                      </div>

                      <div className="flex max-w-full items-center gap-1">
                        <span
                          className="truncate text-[13px] font-bold"
                          style={{ color: "var(--theme-text)" }}
                          title={name}
                        >
                          {name}
                        </span>
                        {isVerified(person.id) && <VerifiedBadge size="compact" userId={person.id} />}
                      </div>

                      {mutualCount > 0 ? (
                        <span
                          className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
                          style={{
                            background: "var(--fill-2)",
                            color: "var(--theme-text-secondary)",
                          }}
                        >
                          <Users2 size={11} aria-hidden />
                          {mutualCount} mutual{mutualCount === 1 ? "" : "s"}
                        </span>
                      ) : (
                        <span className="text-[10.5px] font-medium" style={{ color: "var(--theme-text-muted)" }}>
                          {person.activeRecent ? "Recently active" : "Suggested for you"}
                        </span>
                      )}

                      <button
                        type="button"
                        disabled={sent || busy}
                        onClick={() => void addFriend(person.id)}
                        aria-label={
                          sent
                            ? `Friend request sent to ${name}`
                            : `Add ${name} as a friend`
                        }
                        /* No bare `text-white`: the theme bridge rewrites that
                           class with !important, which beat the inline colour
                           the "Requested" state sets below and left both
                           states fighting over one label colour. Each state
                           now owns its colour outright. */
                        className="mt-auto inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-[12px] text-[12px] font-bold transition-transform duration-150 active:scale-[0.97] disabled:opacity-70"
                        style={
                          sent
                            ? {
                                background:
                                  "color-mix(in srgb, var(--theme-success) 14%, transparent)",
                                color: "var(--theme-success)",
                                border:
                                  "1px solid color-mix(in srgb, var(--theme-success) 30%, transparent)",
                              }
                            : {
                                background:
                                  "linear-gradient(135deg, var(--theme-accent-from), var(--theme-accent-purple))",
                                boxShadow: "var(--elev-1)",
                                color: "var(--profile-brand-ink)",
                              }
                        }
                      >
                        {sent ? (
                          <Check size={13} strokeWidth={3} />
                        ) : busy ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          <UserPlus size={13} strokeWidth={2.6} />
                        )}
                        {sent ? "Requested" : busy ? "Sending" : "+ Add"}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </motion.section>

          {/* ── SUPPORT ────────────────────────────────────────────── */}
          <motion.section variants={itemVariants} className="mt-9 sm:mt-11">
            <SectionHeader icon={Headphones} title="Support" />
            <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-4">
              {SUPPORT_CARDS.map((card) => (
                <SupportCard key={card.href} card={card} />
              ))}
            </div>
          </motion.section>

          {/* ── LEGAL ──────────────────────────────────────────────── */}
          <motion.section variants={itemVariants} className="mt-9 sm:mt-11">
            <SectionHeader icon={Lock} title="Legal" />
            <div className="grid gap-2.5 sm:grid-cols-2 sm:gap-3.5">
              {LEGAL_ROWS.map((row) => (
                <LegalRow key={row.href} row={row} />
              ))}
            </div>
          </motion.section>

          {/* ── FOOTER MARK ────────────────────────────────────────── */}
          <motion.div variants={itemVariants} className="mt-10 flex items-center justify-center gap-2.5 opacity-40">
            <div className="h-px w-8" style={{ background: "linear-gradient(to right, transparent, var(--theme-text-muted))" }} />
            <span
              className="text-[10px] font-bold uppercase tracking-[0.2em]"
              style={{ color: "var(--theme-text)" }}
            >
              Whisper
            </span>
            <div className="h-px w-8" style={{ background: "linear-gradient(to left, transparent, var(--theme-text-muted))" }} />
          </motion.div>
        </motion.div>
      </div>

      <BottomNavigation />
    </main>
  );
}

/* ------------------------------------------------------------------------ */

/** Shared section rhythm: tinted icon medallion + bold sentence-case title. */
function SectionHeader({
  icon: Icon,
  title,
  action,
}: {
  icon: LucideIcon;
  title: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-4 flex items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-2.5">
        <span
          className="grid h-[27px] w-[27px] flex-none place-items-center rounded-[9px]"
          style={{
            background: "color-mix(in srgb, var(--theme-accent-purple) 13%, transparent)",
            border: "1px solid color-mix(in srgb, var(--theme-accent-purple) 22%, transparent)",
            color: "var(--theme-accent-purple)",
            boxShadow: "inset 0 1px 0 color-mix(in srgb, var(--theme-glass-sheen) 60%, transparent)",
          }}
        >
          <Icon size={14} strokeWidth={2.4} aria-hidden />
        </span>
        <h2
          className="truncate text-[16px] font-extrabold tracking-[-0.022em] sm:text-[19px]"
          style={{ color: "var(--theme-text)" }}
        >
          {title}
        </h2>
      </div>
      {action}
    </div>
  );
}

/**
 * The three featured destinations as immersive art cards — the media treatment
 * of a modern discovery feed, painted with Whisper's own fixed brand gradients.
 * Content, links and the live online badge are the ones the page always had.
 */
function HeroTileCard({ tile, onlineCount }: { tile: HeroTile; onlineCount: number }) {
  const Icon = tile.icon;
  const badge =
    tile.badge ??
    (onlineCount > 0 ? { label: `${onlineCount} online`, pulse: true } : undefined);

  const words = tile.title.split(" ");
  const lastWord = words.length > 1 ? words.pop() : undefined;

  return (
    <Link
      href={tile.href}
      className="dc-hero-link group block w-[272px] flex-none snap-start no-press sm:w-[300px] md:w-auto"
    >
      <article
        className="dc-hero on-dark relative isolate flex h-full min-h-[198px] flex-col overflow-hidden rounded-[22px] p-4 sm:min-h-[212px] sm:p-[18px] lg:min-h-[236px]"
        style={{
          background: tile.gradient,
          boxShadow: "0 2px 12px rgba(0, 0, 0, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.24)",
        }}
      >
        {/* Layered art: a bloom high-right, a legibility vignette low, and a
            static diagonal gloss the hover gently slides. Fixed white ink on
            fixed brand gradients — decorative art, like the profile cover. */}
        <div
          aria-hidden
          className="pointer-events-none absolute -right-12 -top-16 h-44 w-44 rounded-full blur-2xl"
          style={{ background: "rgba(255, 255, 255, 0.22)" }}
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 h-3/5"
          style={{
            background:
              "linear-gradient(to top, rgba(10, 6, 24, 0.5), rgba(10, 6, 24, 0.16) 46%, transparent)",
          }}
        />
        <div
          aria-hidden
          className="dc-hero-sweep pointer-events-none absolute inset-y-[-42%] left-[-62%] w-[52%]"
          style={{
            background:
              "linear-gradient(100deg, transparent, rgba(255, 255, 255, 0.2), transparent)",
          }}
        />

        <div className="relative flex items-start justify-between gap-2">
          <span
            className="grid h-11 w-11 flex-none place-items-center rounded-[14px]"
            style={{
              background: "rgba(255, 255, 255, 0.18)",
              border: "1px solid rgba(255, 255, 255, 0.28)",
              boxShadow: "inset 0 1px 0 rgba(255, 255, 255, 0.35)",
            }}
          >
            <Icon size={21} strokeWidth={2.05} color="#ffffff" aria-hidden />
          </span>

          {badge && (
            <span
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-bold tracking-wide"
              style={{
                background: "rgba(12, 8, 24, 0.5)",
                border: "1px solid rgba(255, 255, 255, 0.22)",
                color: "#ffffff",
                backdropFilter: "blur(6px)",
                WebkitBackdropFilter: "blur(6px)",
              }}
            >
              {badge.pulse && (
                <span
                  className="h-1.5 w-1.5 animate-pulse rounded-full"
                  style={{ background: "var(--theme-success)" }}
                />
              )}
              {badge.label}
            </span>
          )}
        </div>

        <div className="relative mt-auto flex items-end justify-between gap-3 pt-6">
          <div className="min-w-0">
            <h3
              className="text-[21px] font-black leading-[1.08] tracking-[-0.025em] sm:text-[23px]"
              style={{ color: "#ffffff", textShadow: "0 2px 14px rgba(10, 6, 24, 0.35)" }}
            >
              {lastWord ? (
                <>
                  {words.join(" ")}{" "}
                  <span style={{ color: tile.titleTint }}>{lastWord}</span>
                </>
              ) : (
                tile.title
              )}
            </h3>
            <p
              className="mt-1.5 line-clamp-2 text-[12.5px] font-medium leading-[1.45]"
              style={{ color: "rgba(255, 255, 255, 0.86)" }}
            >
              {tile.desc}
            </p>
          </div>

          <span
            className="grid h-9 w-9 flex-none place-items-center rounded-full transition-transform duration-300 group-hover:translate-x-0.5"
            style={{
              background: "rgba(255, 255, 255, 0.2)",
              border: "1px solid rgba(255, 255, 255, 0.3)",
              color: "#ffffff",
            }}
            aria-hidden
          >
            <ChevronRight size={17} strokeWidth={2.6} />
          </span>
        </div>
      </article>
    </Link>
  );
}

function SupportCard({
  card,
}: {
  card: { href: string; label: string; icon: LucideIcon; tint: string };
}) {
  const Icon = card.icon;
  return (
    <Link
      href={card.href}
      className="dc-card group relative flex flex-col items-start gap-3 overflow-hidden rounded-[18px] p-4"
      style={{
        background: "var(--fill-1)",
        border: "1px solid var(--hairline)",
      }}
    >
      {/* A whisper of the tile's own tint, high-right — depth without noise. */}
      <span
        aria-hidden
        className="pointer-events-none absolute -right-7 -top-9 h-[72px] w-[72px] rounded-full blur-xl"
        style={{ background: `color-mix(in srgb, ${card.tint} 16%, transparent)` }}
      />
      <div className="relative flex w-full items-start justify-between gap-2">
        <span
          className="grid h-[44px] w-[44px] flex-none place-items-center rounded-[13px]"
          style={{
            background: `color-mix(in srgb, ${card.tint} 13%, transparent)`,
            border: `1px solid color-mix(in srgb, ${card.tint} 22%, transparent)`,
            color: card.tint,
            boxShadow: "inset 0 1px 0 color-mix(in srgb, var(--theme-glass-sheen) 55%, transparent)",
          }}
        >
          <Icon size={20} strokeWidth={2.1} />
        </span>
        <span
          className="grid h-7 w-7 flex-none place-items-center rounded-full opacity-70 transition-all duration-200 group-hover:translate-x-0.5 group-hover:opacity-100"
          style={{ background: "var(--fill-2)", border: "1px solid var(--hairline)", color: "var(--theme-text-muted)" }}
          aria-hidden
        >
          <ChevronRight size={14} strokeWidth={2.4} />
        </span>
      </div>
      <span
        className="relative w-full truncate text-[13px] font-bold tracking-[-0.01em] sm:text-[13.5px]"
        style={{ color: "var(--theme-text)" }}
      >
        {card.label}
      </span>
    </Link>
  );
}

function LegalRow({
  row,
}: {
  row: { href: string; label: string; desc: string; icon: LucideIcon; tint: string };
}) {
  const Icon = row.icon;
  return (
    <Link
      href={row.href}
      className="dc-card group flex items-center gap-3 rounded-[18px] p-4"
      style={{
        background: "var(--fill-1)",
        border: "1px solid var(--hairline)",
      }}
    >
      <span
        className="grid h-10 w-10 flex-none place-items-center rounded-[12px]"
        style={{
          background: `color-mix(in srgb, ${row.tint} 13%, transparent)`,
          border: `1px solid color-mix(in srgb, ${row.tint} 20%, transparent)`,
          color: row.tint,
        }}
      >
        <Icon size={18} strokeWidth={2.1} />
      </span>
      <span className="min-w-0 flex-1">
        <span
          className="block truncate text-[14px] font-bold"
          style={{ color: "var(--theme-text)" }}
        >
          {row.label}
        </span>
        <span className="block truncate text-[12px]" style={{ color: "var(--theme-text-muted)" }}>
          {row.desc}
        </span>
      </span>
      <span
        className="grid h-7 w-7 flex-none place-items-center rounded-full transition-transform duration-200 group-hover:translate-x-0.5"
        style={{ background: "var(--fill-2)", border: "1px solid var(--hairline)", color: "var(--theme-text-muted)" }}
        aria-hidden
      >
        <ChevronRight size={14} strokeWidth={2.4} />
      </span>
    </Link>
  );
}
