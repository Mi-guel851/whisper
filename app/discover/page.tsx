"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import {
  ArrowRight,
  Check,
  ChevronRight,
  FileText,
  Gamepad2,
  Headphones,
  HelpCircle,
  Loader2,
  Lock,
  MessageSquareDiff,
  Newspaper,
  ScrollText,
  UserPlus,
  Users2,
  type LucideIcon,
} from "lucide-react";

import BottomNavigation from "@/components/BottomNavigation";
import VerifiedBadge from "@/components/verification/VerifiedBadge";
import { supabase } from "@/lib/supabase/client";
import { getCachedSession } from "@/lib/supabase/session";
import { presenceManager } from "@/lib/realtime/presence";
import { useAnonNames } from "@/lib/anonNames";
import { useVerifiedUsers } from "@/lib/useVerifiedUsers";
import { generatedAvatarUrl } from "@/lib/generatedAvatar";
import { sendFriendRequest } from "@/lib/verification";
import { useToast } from "@/components/ToastProvider";
import { useSafeReducedMotion } from "@/lib/useSafeReducedMotion";
import { fadeUp, respectMotion } from "@/lib/motion";

/* --------------------------------------------------------------------------
 * Discover — the hub for everything Whisper beyond the feed.
 *
 * Layout, top to bottom:
 *   1. Featured tiles: Friends (with a REAL live online count from presence),
 *      Whisper Games, Public Feed — three gradient hero tiles that orbit the
 *      page like the rest of the product's artwork.
 *   2. People You May Know: real candidates from find_match_candidates,
 *      rendered with each person's Whisper identity (anon name, real avatar
 *      or generated face, verification seal), a real "N mutual" count from
 *      the mutual_friend_counts RPC, and a REAL Add button that goes through
 *      the rate-limited sendFriendRequest route — the same path as everywhere
 *      else. No emoji, no faked data, no follower counts.
 *   3. Support: feedback, contact, help, guidelines.
 *   4. Legal: privacy, terms.
 *
 * Theme: everything chrome reads --theme-* tokens; the three hero tiles are
 * fixed brand gradients, the way the profile cover is — decorative art, not
 * interface. The ambient glows behind the page are token-derived, so the
 * light theme gets a soft-tinted wash instead of dark blobs.
 * ------------------------------------------------------------------------ */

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
  badge?: { label: string; pulse?: boolean };
};

const HERO_TILES: HeroTile[] = [
  {
    href: "/friends?tab=friends",
    title: "Friends",
    desc: "Connect, chat and discover new people.",
    icon: Users2,
    gradient: "linear-gradient(145deg, #6d28d9 0%, #a855f7 100%)",
    glow: "rgba(139, 92, 246, 0.45)",
  },
  {
    href: "/games",
    title: "Whisper Games",
    desc: "Play, have fun and win rewards.",
    icon: Gamepad2,
    gradient: "linear-gradient(145deg, #0e7490 0%, #22d3ee 100%)",
    glow: "rgba(34, 211, 238, 0.4)",
  },
  {
    href: "/public-feed",
    title: "Public Feed",
    desc: "Whispers from across Whisper.",
    icon: Newspaper,
    gradient: "linear-gradient(145deg, #9d174d 0%, #ec4899 100%)",
    glow: "rgba(236, 72, 153, 0.4)",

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

  const [friendIds, setFriendIds] = useState<string[]>([]);
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);

  const [people, setPeople] = useState<RailPerson[]>([]);
  const [mutuals, setMutuals] = useState<Record<string, number>>({});
  const [railError, setRailError] = useState(false);
  const [railLoading, setRailLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [requested, setRequested] = useState<Set<string>>(new Set());

  const itemVariants = useMemo(() => respectMotion(fadeUp, reduced), [reduced]);

  /* Presence: the "N online" badge on the Friends tile is a real presence
     roster, not a static number. */
  useEffect(() => {
    let cancelled = false;
    let unsubscribePresence: (() => void) | undefined;

    async function load() {
      const session = await getCachedSession();
      if (!session || cancelled) return;

      const { data: friends } = await supabase
        .from("friends")
        .select("friend_id")
        .eq("user_id", session.user.id);

      if (!cancelled) {
        setFriendIds((friends || []).map((f) => f.friend_id));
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
        setRailLoading(false);
        return;
      }

      const ids = candidates.map((c) => c.profile_id);

      /* Display fields in one batched fetch; the anon name and verification
         seal come from the shared hooks, exactly like the friends hub. */
      setPeople(
        candidates.map((c) => {

          return {
            id: c.profile_id,
            displayName: null,
            username: null,
            avatarUrl: null,
            activeRecent: c.active_recent,
          };
        })
      );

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

    /* The rate-limited server route: cooldown state lives in the database,
       duplicate/self/blocked checks live in send_friend_request. */
    const result = await sendFriendRequest(personId);

    if (result.ok) {
      setRequested((current) => new Set(current).add(personId));
      showToast("Friend request sent.", { variant: "success" });
      setBusyId(null);
      return;
    }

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

      <div className="mx-auto w-full max-w-[1600px] px-4 py-8 sm:px-7 sm:py-10">
        <motion.div
          initial="hidden"
          animate="visible"
          transition={{ staggerChildren: 0.05, delayChildren: 0.03 }}
        >
          {/* ── HEADER ─────────────────────────────────────────────── */}
          <motion.div variants={itemVariants} className="mb-7 sm:mb-9">
            <div className="flex items-center gap-3 sm:gap-4">
              <h1
                className="text-[40px] font-black leading-none tracking-[-0.04em] sm:text-[54px]"
                style={{
                  fontFamily: "Georgia, 'Times New Roman', Times, serif",
                  fontStyle: "italic",
                  fontWeight: 900,
                  color: "var(--theme-text)",
                }}
              >
                Discover
              </h1>
              {/* `on-dark` + an explicit white: the badge sits on a fixed
                  accent gradient in both themes, and the bare `text-white`
                  this replaces is rewritten by the theme bridge — which would
                  flip the label to dark ink on a dark gradient in light mode. */}
              <span
                className="on-dark inline-flex items-center rounded-full px-3 py-1 text-[10px] font-black tracking-[0.14em] sm:px-3.5 sm:py-1.5 sm:text-[11px]"
                style={{
                  color: "#ffffff",
                  background: "linear-gradient(135deg, var(--theme-accent-from), var(--theme-accent-purple))",
                  boxShadow:
                    "0 0 22px color-mix(in srgb, var(--theme-accent-purple) 55%, transparent), inset 0 1px 0 rgba(255,255,255,0.25)",
                }}
              >
                EXPLORE
              </span>
            </div>
            <p
              className="mt-3 text-[15px] font-medium leading-[1.5] sm:text-[16px]"
              style={{ color: "var(--theme-text-secondary)", letterSpacing: "-0.01em" }}
            >
              Your world, expanded.
            </p>
            {onlineFriendCount > 0 && (
              <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold"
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
          </motion.div>

          {/* ── FEATURED TILES ─────────────────────────────────────── */}
          <motion.section
            variants={itemVariants}
            aria-label="Featured"
            className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0 md:grid md:grid-cols-3 md:overflow-visible"
            style={{ scrollbarWidth: "none" }}
          >
            {HERO_TILES.map((tile) => (
              <HeroTileCard
                key={tile.href}
                tile={tile}
                onlineCount={tile.href.startsWith("/friends") ? onlineFriendCount : 0}
              />
            ))}
          </motion.section>

          {/* ── PEOPLE YOU MAY KNOW ────────────────────────────────── */}
          <motion.section variants={itemVariants} className="mt-8 sm:mt-10">
            <div className="mb-3.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users2 size={15} style={{ color: "var(--theme-text-muted)" }} />
                <h2
                  className="text-[11px] font-bold uppercase tracking-[0.14em]"
                  style={{ color: "var(--theme-text-secondary)" }}
                >
                  People You May Know
                </h2>
              </div>
              <Link
                href="/friends?tab=discover"
                className="inline-flex items-center gap-1 text-[12px] font-bold transition-opacity hover:opacity-75"
                style={{ color: "var(--theme-accent-purple)" }}
              >
                See all <ArrowRight size={13} strokeWidth={2.6} />
              </Link>
            </div>

            {railLoading ? (
              <div className="-mx-4 flex gap-3 overflow-hidden px-4 sm:mx-0 sm:px-0">
                {Array.from({ length: 4 }).map((_, index) => (
                  <div
                    key={index}
                    className="flex w-[150px] flex-none flex-col items-center gap-2 rounded-[18px] p-3.5"
                    style={{ background: "var(--fill-1)", border: "1px solid var(--hairline)" }}
                  >
                    <span className="skeleton h-16 w-16 rounded-full" />
                    <span className="skeleton h-3 w-24 rounded" />
                    <span className="skeleton h-3 w-14 rounded-full" />
                    <span className="skeleton mt-1 h-8 w-full rounded-[10px]" />
                  </div>
                ))}
              </div>
            ) : people.length === 0 ? (
              <div
                className="flex flex-col items-center gap-2 rounded-[18px] px-6 py-8 text-center"
                style={{ background: "var(--fill-1)", border: "1px dashed var(--hairline)" }}
              >
                <Users2 size={22} style={{ color: "var(--theme-text-muted)" }} />
                <p className="text-[13.5px] font-semibold" style={{ color: "var(--theme-text)" }}>
                  {railError ? "People could not be loaded" : "Your next friend is out there"}
                </p>
                <p className="max-w-[300px] text-[12.5px]" style={{ color: "var(--theme-text-muted)" }}>
                  Run a private match scan in the friends hub to find people near you.
                </p>
                <Link
                  href="/friends?tab=discover"
                  className="on-dark mt-1.5 inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[12px] font-bold"
                  style={{
                    color: "#ffffff",
                    background: "linear-gradient(135deg, var(--theme-accent-from), var(--theme-accent-purple))",
                    boxShadow: "0 4px 18px color-mix(in srgb, var(--theme-accent-purple) 35%, transparent)",
                  }}
                >
                  Find a match <ArrowRight size={13} strokeWidth={2.6} />
                </Link>
              </div>
            ) : (
              <div
                className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0"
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
                      className="group flex w-[150px] flex-none snap-start flex-col items-center gap-2 rounded-[18px] p-3.5 transition-colors duration-200"
                      style={{
                        background: "var(--fill-1)",
                        border: "1px solid var(--hairline)",
                      }}
                    >
                      {/* Face: their real picture if they have one, otherwise
                          the generated one Whisper assigns every account. */}
                      <div
                        className="rounded-full p-[2px]"
                        style={{
                          background:
                            "linear-gradient(135deg, var(--theme-accent-from), var(--theme-accent-purple), var(--theme-accent-pink))",
                        }}
                      >
                        <div className="relative">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={generatedAvatarUrl(person.id)}
                            alt=""
                            className="h-16 w-16 rounded-full object-cover"
                            style={{ border: `2px solid var(--theme-bg)` }}
                          />
                          {person.activeRecent && (
                            <span
                              className="absolute bottom-0.5 right-0.5 h-3 w-3 rounded-full"
                              title="Recently active"
                              style={{
                                background: "var(--theme-success)",
                                border: "2px solid var(--theme-bg)",
                              }}
                            />
                          )}
                        </div>
                      </div>

                      <div className="flex max-w-full items-center gap-1">
                        <span
                          className="truncate text-[13px] font-semibold"
                          style={{ color: "var(--theme-text)" }}
                          title={name}
                        >
                          {name}
                        </span>
                        {isVerified(person.id) && <VerifiedBadge size="compact" />}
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
                        className="mt-auto inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-[10px] text-[12px] font-bold transition-transform duration-150 active:scale-[0.97] disabled:opacity-70"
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
                                boxShadow:
                                  "0 3px 14px color-mix(in srgb, var(--theme-accent-purple) 35%, transparent)",
                                color: "#ffffff",
                              }
                        }
                      >
                        {busy ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : sent ? (
                          <Check size={13} strokeWidth={3} />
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
          <motion.section variants={itemVariants} className="mt-8 sm:mt-10">
            <div className="mb-3.5 flex items-center gap-2">
              <Headphones size={15} style={{ color: "var(--theme-text-muted)" }} />
              <h2
                className="text-[11px] font-bold uppercase tracking-[0.14em]"
                style={{ color: "var(--theme-text-secondary)" }}
              >
                Support
              </h2>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
              {SUPPORT_CARDS.map((card) => (
                <SupportCard key={card.href} card={card} />
              ))}
            </div>
          </motion.section>

          {/* ── LEGAL ──────────────────────────────────────────────── */}
          <motion.section variants={itemVariants} className="mt-8 sm:mt-10">
            <div className="mb-3.5 flex items-center gap-2">
              <Lock size={15} style={{ color: "var(--theme-text-muted)" }} />
              <h2
                className="text-[11px] font-bold uppercase tracking-[0.14em]"
                style={{ color: "var(--theme-text-secondary)" }}
              >
                Legal
              </h2>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2 sm:gap-3">
              {LEGAL_ROWS.map((row) => (
                <Link
                  key={row.href}
                  href={row.href}
                  className="glass-subtle group flex items-center gap-3 rounded-[18px] p-4 transition-colors duration-200"
                >
                  <span
                    className="grid h-10 w-10 flex-none place-items-center rounded-[12px]"
                    style={{
                      background: `color-mix(in srgb, ${row.tint} 13%, transparent)`,
                      color: row.tint,
                    }}
                  >
                    <row.icon size={18} strokeWidth={2.1} />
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
                  <ChevronRight
                    size={16}
                    strokeWidth={2.4}
                    className="transition-transform duration-200 group-hover:translate-x-0.5"
                    style={{ color: "var(--theme-text-muted)" }}
                  />
                </Link>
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

function HeroTileCard({ tile, onlineCount }: { tile: HeroTile; onlineCount: number }) {
  const Icon = tile.icon;
  const badge =
    tile.badge ??
    (onlineCount > 0 ? { label: `${onlineCount} online`, pulse: true } : undefined);

  return (
    <Link
      href={tile.href}
      className="group block w-[244px] flex-none snap-start no-press sm:w-[268px] md:w-auto"
    >
      {/* Compact feature tile, not a gradient billboard. The accent survives as
          environmental light *behind* a dense glass film; text and controls use
          semantic theme colours. This makes all three tiles feel like physical
          panes cut from one material in light and dark modes. */}
      <div
        className="glass-elevated relative flex min-h-[118px] overflow-hidden rounded-[20px] p-4 transition-transform duration-300 ease-out group-hover:-translate-y-[2px] group-active:translate-y-0 group-active:scale-[0.99]"
        style={{
          boxShadow: `0 16px 40px -26px ${tile.glow}, var(--elev-3), var(--elev-rim)`,
        }}
      >
        <div
          aria-hidden
          className="pointer-events-none absolute -right-10 -top-14 h-32 w-32 rounded-full blur-3xl"
          style={{ background: tile.glow, opacity: 0.34 }}
        />

        <div className="relative flex min-w-0 flex-1 items-start gap-3">
          <span
            className="grid h-11 w-11 flex-none place-items-center rounded-[13px]"
            style={{
              background: `color-mix(in srgb, ${tile.glow} 48%, var(--fill-2))`,
              border: "1px solid var(--theme-glass-border)",
              color: "var(--theme-text)",
              boxShadow: "inset 0 1px 0 var(--theme-glass-sheen)",
            }}
          >
            <Icon size={21} strokeWidth={2.05} aria-hidden />
          </span>
          <div className="min-w-0 flex-1 pt-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3
                className="text-[15px] font-bold leading-tight tracking-[-0.01em]"
                style={{ color: "var(--theme-text)" }}
              >
                {tile.title}
              </h3>
              {badge && (
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[9.5px] font-bold tracking-wide"
                  style={{ background: "var(--fill-2)", color: "var(--theme-text-secondary)" }}
                >
                  {badge.pulse && (
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full" style={{ background: "var(--theme-success)" }} />
                  )}
                  {badge.label}
                </span>
              )}
            </div>
            <p className="mt-1 text-[12.5px] font-medium leading-[1.4]" style={{ color: "var(--theme-text-secondary)" }}>
              {tile.desc}
            </p>
          </div>
        </div>

        <span
          className="relative ml-2 mt-auto grid h-8 w-8 flex-none place-items-center rounded-full transition-transform duration-300 group-hover:translate-x-0.5"
          style={{ background: "var(--fill-2)", border: "1px solid var(--hairline)", color: "var(--theme-text-muted)" }}
          aria-hidden
        >
          <ChevronRight size={15} strokeWidth={2.5} />
        </span>
      </div>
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
      className="group flex flex-col items-start gap-3 rounded-[18px] p-4 transition-colors duration-200 sm:min-h-[140px] sm:p-[18px]"
      style={{
        background: "var(--fill-1)",
        border: "1px solid var(--hairline)",
      }}
    >
      <span
        className="grid h-[44px] w-[44px] flex-none place-items-center rounded-[12px] sm:h-[48px] sm:w-[48px] sm:rounded-[13px]"
        style={{
          background: `color-mix(in srgb, ${card.tint} 13%, transparent)`,
          color: card.tint,
        }}
      >
        <Icon size={20} strokeWidth={2.1} />
      </span>
      <span
        className="min-w-0 flex-1 truncate text-[13px] font-bold tracking-[-0.01em] sm:text-[14px]"
        style={{ color: "var(--theme-text)" }}
      >
        {card.label}
      </span>
      <ChevronRight
        size={15}
        strokeWidth={2.4}
        className="shrink-0 transition-transform duration-200 group-hover:translate-x-0.5"
        style={{ color: "var(--theme-text-muted)" }}
      />
    </Link>
  );
}
