import { cacheKey, peekCacheSync, writeCache } from "@/lib/offlineCache";
import { scheduleUiWork } from "@/lib/uiWork";
import { isOnline, onReconnect } from "@/lib/net";
import { LinearGradient } from "expo-linear-gradient";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text as RNText,
  View,
  useWindowDimensions,
  type TextProps,
} from "react-native";
import Animated, {
  Easing,
  cancelAnimation,
  FadeInDown,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { safeErrorMessage } from "@/lib/errors";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { useVerifiedSet } from "@/lib/verified";

import { Avatar } from "@/components/Avatar";
import { DiscoverAmbient } from "@/components/discover/DiscoverAmbient";
import { LucideIcon, type LucideName } from "@/components/icons/Lucide";
import { Screen } from "@/components/Screen";
import { FEED_TOPICS, fetchFeedPage } from "@/lib/feed";
import { rankTopics, trendsCaption, type TrendingTopic } from "@/lib/feedTrends";
import { findMatchCandidates, sendFriendRequest, fetchFriendRows, type MatchCandidate } from "@/lib/friends";
import { vibrate } from "@/lib/haptics";
import { useAnonNames } from "@/lib/identity";
import { presenceManager } from "@/lib/presence";
import { useSession } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import { useToast } from "@/lib/toast";
import { COLORS, GLASS, GRADIENT_COLORS, RADIUS, TAB_BAR_SPACE, useStyles } from "@/lib/theme";
import { Spinner } from "@/components/Spinner";
import { DiscoverRailSkeleton } from "@/components/skeleton/presets";
import { FrostPanel } from "@/components/glass/FrostPanel";

/**
 * Discover — native copy of the web hub (`app/discover/page.tsx`).
 *
 * Same blocks, same hrefs, same Lucide marks, same 16px page inset. The three
 * featured tiles keep the web's geometry but use matte, opaque surfaces
 * instead of frosted or glowing button faces. Section icons sit naked beside the label.
 * "See all" is a blue-to-purple text link, not a pill. People cards carry the scalloped verification seal
 * and a real mutual count.
 */

const RAIL_COUNT = 8;
const RAIL_GAP = 12;
const PAGE_INSET = 16;
/** Phone frame from the web screenshot. Wider devices center this; they do not stretch it. */
const PAGE_FRAME = 390;
const TILE_WIDTH = 244;
const TILE_HEIGHT = 118;
const PERSON_WIDTH = 150;
const PERSON_HEIGHT = 188;
const ON_DARK = "#ffffff";

/** System font scaling must not grow these tiles or buttons. */
function Text(props: TextProps) {
  return <RNText allowFontScaling={false} maxFontSizeMultiplier={1} {...props} />;
}

type HeroTile = {
  href: string;
  title: string;
  desc: string;
  icon: LucideName;
  accent: string;
};

type SupportCard = {
  href: string;
  label: string;
  icon: LucideName;
  tint: string;
};

type LegalRow = {
  href: string;
  label: string;
  desc: string;
  icon: LucideName;
  tint: string;
};

/* Web `HERO_TILES` — same hrefs, copy, and corner-glow accents. */
const HERO_TILES: HeroTile[] = [
  {
    href: "/friends?tab=friends",
    title: "Friends",
    desc: "Connect, chat & meet new friends.",
    icon: "users-2",
    accent: "#8B5CF6",
  },
  {
    href: "/games",
    title: "Whisper Games",
    desc: "Play, have fun and win rewards.",
    icon: "gamepad-2",
    accent: "#22D3EE",
  },
  {
    href: "/public-feed",
    title: "Public Feed",
    desc: "Whispers from across Whisper.",
    icon: "newspaper",
    accent: "#A78BFA",
  },
];

/* Web `SUPPORT_CARDS`. */
const SUPPORT_CARDS: SupportCard[] = [
  { href: "/feedback", label: "Feedback", icon: "message-square-diff", tint: "#f59e0b" },
  { href: "/contact-support", label: "Support", icon: "headphones", tint: "#38bdf8" },
  { href: "/help-center", label: "Help Center", icon: "help-circle", tint: "#a855f7" },
  { href: "/community-guidelines", label: "Guidelines", icon: "scroll-text", tint: "#10b981" },
];

/* Web `LEGAL_ROWS`. */
const LEGAL_ROWS: LegalRow[] = [
  { href: "/privacy", label: "Privacy Policy", desc: "How your data is handled", icon: "lock", tint: "#a855f7" },
  { href: "/terms", label: "Terms of Service", desc: "Read the app terms", icon: "file-text", tint: "#38bdf8" },
];

/** The shared welcome-art Start-button ramp, read at render for theme updates.
 *  The brand ramp carries a third stop; this two-stop slice is for the linear
 *  gradients that only take a pair. */
function accentRamp(): [string, string] {
  return [GRADIENT_COLORS[0], GRADIENT_COLORS[1]];
}

function pageTokens() {
  const dark = GLASS.tint === "dark";
  return {
    dark,
    fill1: dark ? "rgba(255,255,255,0.04)" : "rgba(22,23,44,0.035)",
    fill2: dark ? "rgba(255,255,255,0.07)" : "rgba(22,23,44,0.06)",
    hairline: dark ? "rgba(255,255,255,0.1)" : "rgba(22,23,44,0.1)",
    rowFill: dark ? "rgba(15,15,21,0.58)" : "rgba(255,255,255,0.68)",
    rowBorder: dark ? "rgba(255,255,255,0.1)" : "rgba(22,23,44,0.09)",
    successSoft: dark ? "rgba(34,197,94,0.12)" : "rgba(18,161,80,0.10)",
    successLine: dark ? "rgba(34,197,94,0.25)" : "rgba(18,161,80,0.28)",
    successFill: dark ? "rgba(34,197,94,0.14)" : "rgba(18,161,80,0.12)",
    glassBorder: dark ? "rgba(255,255,255,0.14)" : "rgba(22,23,44,0.11)",
  };
}

function withAlpha(hex: string, alpha: number): string {
  const value = hex.replace("#", "");
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

function openHref(href: string) {
  vibrate("tap");
  const [pathname, query] = href.split("?");
  if (!query) {
    /* Friends is a shared root screen reached from several Discover cards.
       Navigate to its existing stack entry rather than stacking another copy
       each time the tile is tapped. */
    if (pathname === "/friends") router.navigate(pathname as never);
    else router.push(pathname as never);
    return;
  }
  const params: Record<string, string> = {};
  for (const [key, value] of new URLSearchParams(query)) params[key] = value;
  if (pathname === "/friends") router.navigate({ pathname: pathname as never, params } as never);
  else router.push({ pathname: pathname as never, params });
}

function countOnline(friends: { friend_id: string }[], online: Set<string>): number {
  let count = 0;
  for (const row of friends) if (online.has(row.friend_id)) count += 1;
  return count;
}

/** How many live rows the trends rail counts, and how many topics it shows. */
const TREND_SAMPLE = 60;
const TREND_ROWS = 5;

export default function Discover() {
  /* Cards used to slide in on a spring, which overshoots its target and reads
     as a shake on entry. A short fade-up is enough to say "this arrived" and
     keeps the reader's focus on the content. Reduced motion drops it entirely. */
  const reduceMotion = useReducedMotion();
  const styles = useStyles(makeStyles);
  const { width: screenWidth } = useWindowDimensions();
  const { showToast } = useToast();
  const { userId } = useSession();
  const tokens = pageTokens();
  const ramp = accentRamp();

  /* Locked to the phone screenshot. A wider device centers the frame; it does
     not grow the tiles, the type, or the buttons. A narrower phone only
     lets the two-column support grid fill whatever width it has. */
  const frameWidth = Math.min(screenWidth, PAGE_FRAME);

  const [people, setPeople] = useState<MatchCandidate[]>([]);
  useEffect(() => {
    const saved = userId ? peekCacheSync<MatchCandidate[]>(cacheKey("discover-people", userId))?.data : null;
    setPeople(saved ?? []);
    if (saved?.length) setRailLoading(false);
  }, [userId]);


  /* Verified badges for the rail, from the shared store: answers come from
     cache on the first paint and are batched with every other screen's
     needs. Nothing here can make a badge appear that the server has not
     confirmed — see lib/verified.ts. */
  const verifiedIds = useVerifiedSet(useMemo(() => people.map((person) => person.profile_id), [people]));
  const [mutuals, setMutuals] = useState<Record<string, number>>({});
  const [railLoading, setRailLoading] = useState(true);
  /* WHAT IS HOT, COUNTED. One page of the live `trending` ranking, counted by
     topic (`rankTopics`) — the schema has no `trending_topics` RPC, and a made-up
     number next to a topic is worse than a real count over a named sample. */
  const [trends, setTrends] = useState<TrendingTopic[]>([]);
  const [trendSample, setTrendSample] = useState(0);
  const [railError, setRailError] = useState(false);
  const [requested, setRequested] = useState<Set<string>>(new Set());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [onlineFriends, setOnlineFriends] = useState(0);
  const friendsRef = useRef<{ friend_id: string }[]>([]);
  const loadedOnce = useRef(false);
  const refreshedAt = useRef({ owner: userId, trends: 0, people: 0, friends: 0 });

  const railIds = people.map((person) => person.profile_id);
  const names = useAnonNames(railIds);
  const ringColors: [string, string, string] = [ramp[0], ramp[1], ramp[1]];

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      if (refreshedAt.current.owner !== userId) refreshedAt.current = { owner: userId, trends: 0, people: 0, friends: 0 };
      const fresh = (kind: "trends" | "people" | "friends") => Date.now() - refreshedAt.current[kind] < 60_000;

      /* The trends rail does not need the viewer: it is a ranking of public rows,
         and it is what makes the topic pages reachable from Explore. */
      async function loadTrends() {
        if (!isOnline() || fresh("trends")) return;
        try {
          const page = await fetchFeedPage({ sort: "trending", topic: null, search: "" }, 0, TREND_SAMPLE);
          if (cancelled) return;
          const roots = page.rows.filter((row) => !row.parent_post_id);
          refreshedAt.current.trends = Date.now();
          setTrends(rankTopics(roots, FEED_TOPICS, TREND_ROWS));
          setTrendSample(roots.length);
        } catch {
          // Keep the last readable trends during a transient offline failure.
        }
      }

      async function loadRail() {
        if (!userId) {
          setRailLoading(false);
          return;
        }
        if (!isOnline()) { setRailLoading(false); return; }
        if (fresh("people")) return;
        if (!loadedOnce.current) setRailLoading(true);
        setRailError(false);

        const { candidates, error } = await findMatchCandidates(0);
        if (cancelled) return;
        if (error) {
          setRailError(true);
          setRailLoading(false);
          return;
        }

        const next = candidates.filter((candidate) => candidate.profile_id !== userId).slice(0, RAIL_COUNT);
        setPeople(next);
        // Cache only anonymous card data, never registered names or photos.
        void writeCache(cacheKey("discover-people", userId), next.map(person => ({
          profile_id: person.profile_id, country_code: person.country_code,
          active_recent: person.active_recent,
        })));
        setRailLoading(false);
        loadedOnce.current = true;
        refreshedAt.current.people = Date.now();

        if (next.length === 0) {
          setMutuals({});
          setRailLoading(false);
          return;
        }

        const ids = next.map((candidate) => candidate.profile_id);
        const { data: counts, error: countsError } = await supabase.rpc("mutual_friend_counts", {
          p_candidate_ids: ids,
        });
        if (cancelled) return;

        const countsById: Record<string, number> = {};
        if (!countsError && Array.isArray(counts)) {
          for (const row of counts as { candidate_id?: string; mutual_count?: number }[]) {
            if (typeof row.candidate_id === "string" && typeof row.mutual_count === "number") {
              countsById[row.candidate_id] = row.mutual_count;
            }
          }
        }
        setMutuals(countsById);
        setRailLoading(false);

        /* The seal is an embellishment, same as the web hook: a slow or failed
           lookup must not hold the rail, and a miss just hides that one mark.
           It now comes from the shared store (lib/verified.ts) — cached, so a
           person already seen in the inbox or a chat keeps the mark the moment
           the rail paints, and the ids are batched with anything else the
           screen needs. */
      }

      async function loadOnline() {
        if (!userId || !isOnline() || fresh("friends")) return;
        try {
          const friends = await fetchFriendRows(userId);
          if (cancelled) return;
          refreshedAt.current.friends = Date.now();
          friendsRef.current = friends;
          setOnlineFriends(countOnline(friends, new Set(presenceManager.currentIds())));
        } catch {
          /* The online pill is an embellishment — a failed friends read hides it. */
        }
        if (!cancelled) void presenceManager.connect(userId);
      }

      const unsubscribe = presenceManager.subscribe((users) => {
        setOnlineFriends(countOnline(friendsRef.current, new Set(users.map((user) => user.id))));
      });
      let work: ReturnType<typeof scheduleUiWork> | undefined;
      const refreshWhenSettled = () => {
        work?.cancel();
        work = scheduleUiWork(() => {
          if (cancelled) return;
          void loadTrends();
          void loadRail().catch(() => { if (!cancelled) { setRailLoading(false); setRailError(true); } });
          void loadOnline();
        });
      };
      const stopReconnect = onReconnect(refreshWhenSettled);
      refreshWhenSettled();
      return () => {
        cancelled = true;
        work?.cancel(); stopReconnect();
        unsubscribe();
      };
    }, [userId])
  );

  const addPerson = async (personId: string) => {
    if (busyId) return;
    vibrate("tap");
    setBusyId(personId);
    const result = await sendFriendRequest(userId ?? "", personId);
    setBusyId(null);
    if (result.ok) {
      setRequested((current) => new Set(current).add(personId));
      showToast("Friend request sent.", { variant: "success" });
      return;
    }
    if (result.rateLimited) {
      showToast("Slow down! You're sending friend requests too quickly. Try again shortly.", {
        variant: "error",
      });
      return;
    }
    showToast(safeErrorMessage(result.error, "Friend request failed."), { variant: "error" });
  };

  const featureTiles = HERO_TILES.map((tile, index) => (
    <HeroTileCard
      key={tile.href}
      tile={tile}
      onlineCount={tile.href.startsWith("/friends") ? onlineFriends : 0}
      delay={index * 60}
    />
  ));

  return (
    <Screen edges={["top", "left", "right"]} padded={false} ambient={<DiscoverAmbient />}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.frame, { width: frameWidth }]}>
        <View style={styles.header}>
          <View style={styles.titleRow}>
            <Text style={styles.title}>
              Discover
            </Text>
            <View style={styles.exploreGlow}>
              <LinearGradient
                colors={ramp}
                start={{ x: 0, y: 0.5 }}
                end={{ x: 1, y: 0.5 }}
                style={styles.exploreBadge}
              >
                <Text style={styles.exploreText}>EXPLORE</Text>
              </LinearGradient>
            </View>
          </View>
          <Text style={styles.subtitle}>Your world, expanded.</Text>
          {onlineFriends > 0 ? (
            <View style={[styles.onlinePill, { backgroundColor: tokens.successSoft, borderColor: tokens.successLine }]}>
              <PulseDot color={COLORS.success} size={6} />
              <Text style={styles.onlineText}>
                {onlineFriends} friend{onlineFriends === 1 ? "" : "s"} online now
              </Text>
            </View>
          ) : null}
        </View>

        <ScrollView
          horizontal
          nestedScrollEnabled
          removeClippedSubviews={false}
          showsHorizontalScrollIndicator={false}
          decelerationRate="fast"
          snapToInterval={TILE_WIDTH + RAIL_GAP}
          style={styles.featureRailViewport}
          contentContainerStyle={styles.featureRail}
        >
          {featureTiles}
        </ScrollView>

        {trends.length > 0 ? (
          <View style={styles.section}>
            <View style={styles.sectionHead}>
              <View style={styles.sectionTitleRow}>
                <LucideIcon name="flame" size={15} color={COLORS.subtle} />
                <Text style={styles.sectionTitle}>Hot right now</Text>
              </View>
            </View>

            {/* Each row is a place to go: the topic's own page, with its own
                Top/Latest order — not a search that re-types the topic as a
                query. */}
            <View style={styles.trendList}>
              {trends.map((trend) => (
                <Pressable
                  key={trend.key}
                  accessibilityRole="button"
                  accessibilityLabel={`Open the ${trend.label} topic, ${trend.count} whispers`}
                  onPress={() => {
                    vibrate("tap");
                    router.push({ pathname: "/topic/[topic]", params: { topic: trend.key } });
                  }}
                  style={({ pressed }) => [styles.trendRow, pressed && styles.pressedLink]}
                >
                  <Text style={styles.trendEmoji}>{trend.emoji}</Text>
                  <View style={styles.trendText}>
                    <Text style={styles.trendLabel}>{trend.label}</Text>
                    <Text style={styles.trendCount}>
                      {trend.count} {trend.count === 1 ? "whisper" : "whispers"}
                    </Text>
                  </View>
                  <LucideIcon name="arrow-right" size={14} color={COLORS.muted} strokeWidth={2.4} />
                </Pressable>
              ))}
            </View>

            {/* Says what was counted, so the number is never read as a total. */}
            <Text style={styles.trendCaption}>{trendsCaption(trendSample)}</Text>
          </View>
        ) : null}

        <View style={styles.section}>
          <View style={styles.sectionHead}>
            <View style={styles.sectionTitleRow}>
              <LucideIcon name="users-2" size={15} color={COLORS.subtle} />
              <Text style={styles.sectionTitle}>People You May Know</Text>
            </View>
            <Pressable
              accessibilityRole="link"
              accessibilityLabel="See all suggested people"
              hitSlop={10}
              onPress={() => openHref("/friends?tab=discover")}
              style={({ pressed }) => [styles.seeAll, pressed && styles.pressedLink]}
            >
              <Text style={styles.seeAllText} allowFontScaling={false}>See all</Text>
              <LucideIcon name="arrow-right" size={13} color={COLORS.muted} strokeWidth={2.6} />
            </Pressable>
          </View>

          {railLoading ? (
            <ScrollView
              horizontal
              nestedScrollEnabled
              removeClippedSubviews={false}
              showsHorizontalScrollIndicator={false}
              style={styles.personRailViewport}
              contentContainerStyle={styles.personRail}
            >
              <DiscoverRailSkeleton />
            </ScrollView>
          ) : people.length === 0 ? (
            <View style={styles.railEmpty}>
              <LucideIcon name="users-2" size={22} color={COLORS.subtle} />
              <Text style={styles.railEmptyTitle}>
                {railError ? "People could not be loaded" : "Your next friend is out there"}
              </Text>
              <Text style={styles.railEmptyBody}>
                Run a private match scan in the friends hub to find people near you.
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Find a match"
                onPress={() => openHref("/friends?tab=discover")}
                style={({ pressed }) => [styles.railEmptyBtn, pressed && styles.pressedLink]}
              >
                <LinearGradient colors={ramp} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={StyleSheet.absoluteFill} />
                <Text style={styles.railEmptyBtnText}>Find a match</Text>
                <LucideIcon name="arrow-right" size={13} color={ON_DARK} strokeWidth={2.6} />
              </Pressable>
            </View>
          ) : (
            <ScrollView
              horizontal
              nestedScrollEnabled
              removeClippedSubviews={false}
              showsHorizontalScrollIndicator={false}
              decelerationRate="fast"
              snapToInterval={PERSON_WIDTH + RAIL_GAP}
              style={styles.personRailViewport}
              contentContainerStyle={styles.personRail}
            >
              {people.map((person, index) => {
                const sent = requested.has(person.profile_id);
                const busy = busyId === person.profile_id;
                const mutualCount = mutuals[person.profile_id] ?? 0;
                const name = names[index] ?? "Someone";
                return (
                  <Animated.View
                    key={person.profile_id}
                    entering={
                      reduceMotion
                        ? undefined
                        : FadeInDown.delay(Math.min(index, 6) * 30)
                            .duration(220)
                            .easing(Easing.out(Easing.quad))
                    }
                  >
                    <View style={styles.personCard}>
                      <View style={styles.personAvatarWrap}>
                        <LinearGradient
                          colors={ringColors}
                          start={{ x: 0, y: 0 }}
                          end={{ x: 1, y: 1 }}
                          style={styles.personRing}
                        >
                          <View style={styles.personFaceWrap}>
                            <Avatar authorId={person.profile_id} size={64} ring={false} />
                          </View>
                        </LinearGradient>
                        {person.active_recent ? <View style={styles.personOnline} /> : null}
                      </View>

                      <View style={styles.personNameRow}>
                        <Text style={styles.personName} numberOfLines={1}>
                          {name}
                        </Text>
                        {verifiedIds.has(person.profile_id) ? <VerifiedBadge size={15} /> : null}
                      </View>

                      {mutualCount > 0 ? (
                        <View style={styles.mutualChip}>
                          <LucideIcon name="users-2" size={11} color={COLORS.muted} />
                          <Text style={styles.mutualText}>
                            {mutualCount} mutual{mutualCount === 1 ? "" : "s"}
                          </Text>
                        </View>
                      ) : (
                        <Text style={styles.personMeta} numberOfLines={1}>
                          {person.active_recent ? "Recently active" : "Suggested for you"}
                        </Text>
                      )}

                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={sent ? `Friend request sent to ${name}` : `Add ${name} as a friend`}
                        disabled={sent || busy}
                        onPress={() => void addPerson(person.profile_id)}
                        style={[
                          styles.addBtn,
                          (sent || busy) && styles.addBtnDisabled,
                          sent && styles.addBtnSent,
                        ]}
                      >
                        {!sent ? (
                          <LinearGradient colors={ramp} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={StyleSheet.absoluteFill} />
                        ) : null}
                        {busy ? (
                          <SpinIcon />
                        ) : sent ? (
                          <LucideIcon name="check" size={13} color={COLORS.success} strokeWidth={3} />
                        ) : (
                          <LucideIcon name="user-plus" size={13} color={ON_DARK} strokeWidth={2.6} />
                        )}
                        <Text style={[styles.addBtnText, sent && styles.addBtnTextSent]}>
                          {sent ? "Requested" : busy ? "Sending" : "+ Add"}
                        </Text>
                      </Pressable>
                    </View>
                  </Animated.View>
                );
              })}
            </ScrollView>
          )}
        </View>

        {/* ── SUPPORT — web `grid grid-cols-2 gap-3`, as expo glass cards ── */}
        <View style={styles.supportSection}>
          <View style={styles.sectionLabel}>
            <LucideIcon name="headphones" size={15} color={COLORS.subtle} />
            <Text style={styles.sectionTitle}>Support</Text>
          </View>
          <View style={styles.supportGrid}>
            {[SUPPORT_CARDS.slice(0, 2), SUPPORT_CARDS.slice(2, 4)].map((pair, rowIndex) => (
              <View key={rowIndex} style={styles.supportRow}>
                {pair.map((card) => (
                  <Pressable
                    key={card.href}
                    accessibilityRole="button"
                    accessibilityLabel={card.label}
                    onPress={() => openHref(card.href)}
                    style={({ pressed }) => [styles.supportSlot, pressed && styles.supportSlotPressed]}
                  >
                    <View style={styles.supportGlass}>
                      <FrostPanel variant="regular" pointerEvents="none" style={StyleSheet.absoluteFill} />
                      <View style={styles.supportBody}>
                        <View style={[styles.supportIcon, { backgroundColor: withAlpha(card.tint, 0.13) }]}>
                          <LucideIcon name={card.icon} size={24} color={card.tint} strokeWidth={2.1} />
                        </View>
                        <View style={styles.supportMeta}>
                          <Text style={styles.supportLabel} numberOfLines={1} allowFontScaling={false}>
                            {card.label}
                          </Text>
                          <LucideIcon name="chevron-right" size={13} color={COLORS.subtle} strokeWidth={2.4} />
                        </View>
                      </View>
                    </View>
                  </Pressable>
                ))}
              </View>
            ))}
          </View>
        </View>

        {/* ── LEGAL — web full-width glass rows: privacy + terms ── */}
        <View style={styles.legalSection}>
          <View style={styles.sectionLabel}>
            <LucideIcon name="lock" size={15} color={COLORS.subtle} />
            <Text style={styles.sectionTitle}>Legal</Text>
          </View>
          <View style={styles.legalList}>
            {LEGAL_ROWS.map((row) => (
              <Pressable
                key={row.href}
                accessibilityRole="button"
                accessibilityLabel={row.label}
                onPress={() => openHref(row.href)}
                style={({ pressed }) => [styles.legalRow, pressed && styles.legalRowPressed]}
              >
                <View style={styles.legalGlass}>
                  <FrostPanel variant="regular" pointerEvents="none" style={StyleSheet.absoluteFill} />
                  <View style={styles.legalInner}>
                    <View style={[styles.legalIcon, { backgroundColor: withAlpha(row.tint, 0.13) }]}>
                      <LucideIcon name={row.icon} size={20} color={row.tint} strokeWidth={2.1} />
                    </View>
                    <View style={styles.legalText}>
                      <Text style={styles.legalLabel} numberOfLines={1} allowFontScaling={false}>
                        {row.label}
                      </Text>
                      <Text style={styles.legalDesc} numberOfLines={1}>
                        {row.desc}
                      </Text>
                    </View>
                    <LucideIcon name="chevron-right" size={14} color={COLORS.subtle} strokeWidth={2.4} />
                  </View>
                </View>
              </Pressable>
            ))}
          </View>
        </View>

        <View style={styles.footer}>
          <LinearGradient
            colors={["transparent", COLORS.subtle]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={styles.footerLine}
          />
          <Text style={styles.footerText}>Whisper</Text>
          <LinearGradient
            colors={[COLORS.subtle, "transparent"]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={styles.footerLine}
          />
        </View>
        </View>
      </ScrollView>

    </Screen>
  );
}

function HeroTileCard({
  tile,
  onlineCount,
  delay,
}: {
  tile: HeroTile;
  onlineCount: number;
  delay: number;
}) {
  const styles = useStyles(makeStyles);
  const tokens = pageTokens();
  const reduceMotion = useReducedMotion();
  const badge = onlineCount > 0 ? `${onlineCount} online` : null;

  return (
    <Animated.View
      entering={
        reduceMotion
          ? undefined
          : FadeInDown.delay(delay).duration(240).easing(Easing.out(Easing.quad))
      }
      style={{ width: TILE_WIDTH }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tile.title}
        accessibilityHint={tile.desc}
        onPress={() => openHref(tile.href)}
        style={({ pressed }) => [
          styles.featureCard,
          { width: TILE_WIDTH, backgroundColor: "transparent" },
          pressed && styles.pressedTile,
        ]}
      >
        <View style={styles.featureGlass}>
          <FrostPanel variant="regular" pointerEvents="none" style={StyleSheet.absoluteFill} />
          <View style={styles.featureRow}>
            <View style={styles.featureMain}>
              <View
                style={[
                  styles.featureIcon,
                  {
                    backgroundColor: withAlpha(tile.accent, tokens.dark ? 0.28 : 0.16),
                    borderColor: tokens.glassBorder,
                  },
                ]}
              >
                <LucideIcon name={tile.icon} size={21} color={COLORS.text} strokeWidth={2.05} />
              </View>
              <View style={styles.featureText}>
                <View style={styles.featureTitleRow}>
                  <Text style={styles.featureLabel} numberOfLines={1} allowFontScaling={false}>{tile.title}</Text>
                  {badge ? (
                    <View style={styles.featureBadge}>
                      <PulseDot color={COLORS.success} size={6} />
                      <Text style={styles.featureBadgeText}>{badge}</Text>
                    </View>
                  ) : null}
                </View>
                <Text style={styles.featureDesc} numberOfLines={2} ellipsizeMode="tail">{tile.desc}</Text>
              </View>
            </View>
            <View style={styles.featureAction}>
              <View style={styles.chevronCircle}>
                <LucideIcon name="chevron-right" size={15} color={COLORS.subtle} strokeWidth={2.5} />
              </View>
            </View>
          </View>
        </View>
      </Pressable>
    </Animated.View>
  );
}

function PulseDot({ color, size }: { color: string; size: number }) {
  const opacity = useSharedValue(1);
  const reduced = useReducedMotion();
  useFocusEffect(useCallback(() => {
    opacity.value = 1;
    if (!reduced) opacity.value = withRepeat(withTiming(0.35, { duration: 900, easing: Easing.inOut(Easing.ease) }), -1, true);
    return () => cancelAnimation(opacity);
  }, [opacity, reduced]));
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return (
    <Animated.View
      style={[{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }, style]}
    />
  );
}

function SpinIcon() {
  return <Spinner size={14} color={ON_DARK} />;
}


const makeStyles = () => {
  const tokens = pageTokens();

  return StyleSheet.create({
    scroll: { paddingTop: 32, paddingBottom: TAB_BAR_SPACE + 28, alignItems: "center" },
    frame: { alignSelf: "center" },

    header: { paddingHorizontal: PAGE_INSET, marginBottom: 28 },
    titleRow: { flexDirection: "row", alignItems: "center", gap: 12, flexWrap: "wrap" },
    titleRowSm: { gap: 16 },
    title: {
      color: COLORS.text,
      fontWeight: "900",
      fontStyle: "italic",
      fontSize: 40,
      lineHeight: 40,
      letterSpacing: -1.6,
      fontFamily: Platform.select({ ios: "Georgia", android: "serif", default: "Georgia" }),
    },
    exploreGlow: { borderRadius: 999 },
    exploreBadge: {
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 4,
      overflow: "hidden",
    },
    exploreBadgeSm: { paddingHorizontal: 14, paddingVertical: 6 },
    exploreText: { color: ON_DARK, fontSize: 10, fontWeight: "900", letterSpacing: 1.4 },
    exploreTextSm: { fontSize: 11, letterSpacing: 1.54 },
    subtitle: {
      color: COLORS.muted,
      fontSize: 15,
      fontWeight: "500",
      letterSpacing: -0.15,
      lineHeight: 22,
      marginTop: 12,
    },
    subtitleSm: { fontSize: 16 },
    onlinePill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      alignSelf: "flex-start",
      borderRadius: 999,
      borderWidth: 1,
      paddingHorizontal: 10,
      paddingVertical: 4,
      marginTop: 10,
    },
    onlineText: { color: COLORS.success, fontSize: 11, fontWeight: "600" },

    featureRailViewport: { height: TILE_HEIGHT + 8, flexGrow: 0, flexShrink: 0 },
    featureRail: {
      flexDirection: "row",
      flexWrap: "nowrap",
      alignItems: "stretch",
      gap: RAIL_GAP,
      paddingBottom: 4,
      paddingHorizontal: PAGE_INSET,
    },
    featureGrid: { flexDirection: "row", alignItems: "stretch" },
    featureFlex: { flex: 1, minWidth: 0 },
    featureCard: { width: TILE_WIDTH, flexShrink: 0, borderRadius: 20, overflow: "hidden" },
    featureGlass: {
      borderRadius: 20,
      borderWidth: 1,
      overflow: "hidden",
      height: TILE_HEIGHT,
      width: TILE_WIDTH,
      borderColor: GLASS.card.border,
    },
    featureRow: { flex: 1, flexDirection: "row", alignItems: "flex-start", padding: 16 },
    featureMain: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "flex-start", gap: 12 },
    featureIcon: {
      width: 44,
      height: 44,
      borderRadius: 13,
      borderWidth: 1,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    featureText: { flex: 1, minWidth: 0, paddingTop: 2 },
    featureTitleRow: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
    featureLabel: { color: COLORS.text, fontSize: 15, fontWeight: "700", letterSpacing: -0.15 },
    featureDesc: { flexShrink: 1, color: COLORS.muted, fontSize: 12.5, lineHeight: 17.5, fontWeight: "500", marginTop: 4 },
    featureBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      borderRadius: 999,
      backgroundColor: tokens.fill2,
      paddingHorizontal: 8,
      paddingVertical: 2,
    },
    featureBadgeText: { color: COLORS.muted, fontSize: 9.5, fontWeight: "700", letterSpacing: 0.2 },
    featureAction: { alignSelf: "stretch", justifyContent: "flex-end", marginLeft: 8 },
    chevronCircle: {
      width: 32,
      height: 32,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: tokens.hairline,
      backgroundColor: tokens.fill2,
      alignItems: "center",
      justifyContent: "center",
    },

    section: { marginTop: 32 },
    sectionHead: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 14,
      minHeight: 20,
      gap: 8,
      paddingHorizontal: PAGE_INSET,
    },
    sectionLabel: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: PAGE_INSET,
      marginBottom: 14,
    },
    sectionTitleRow: { flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1 },
    sectionTitle: {
      color: COLORS.muted,
      fontSize: 11,
      fontWeight: "700",
      letterSpacing: 1.54,
      textTransform: "uppercase",
    },
    seeAll: { flexDirection: "row", alignItems: "center", gap: 4 },
    seeAllText: { fontSize: 12, fontWeight: "700" },

    personRailViewport: { height: PERSON_HEIGHT + 8, flexGrow: 0, flexShrink: 0 },
    personRail: { gap: RAIL_GAP, paddingBottom: 4, paddingHorizontal: PAGE_INSET, alignItems: "stretch" },
    personCard: {
      width: PERSON_WIDTH,
      height: PERSON_HEIGHT,
      flexShrink: 0,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: tokens.hairline,
      backgroundColor: tokens.fill1,
      alignItems: "center",
      gap: 8,
      padding: 14,
    },
    personAvatarWrap: { width: 68, height: 68, position: "relative" },
    personRing: {
      width: 68,
      height: 68,
      borderRadius: 34,
      padding: 2,
    },
    /* Avatar size 64 already insets the face by 4px. That gap, on the page
       colour, is the web image's 2px `--theme-bg` border. The gradient pad
       outside it is the only ring — don't add a second one. */
    personFaceWrap: {
      width: 64,
      height: 64,
      borderRadius: 32,
      backgroundColor: COLORS.background,
      overflow: "hidden",
    },
    personOnline: {
      position: "absolute",
      right: 4,
      bottom: 4,
      width: 12,
      height: 12,
      borderRadius: 6,
      backgroundColor: COLORS.success,
      borderWidth: 2,
      borderColor: COLORS.background,
    },
    personNameRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
      maxWidth: "100%",
    },
    personName: {
      flexShrink: 1,
      color: COLORS.text,
      fontSize: 13,
      fontWeight: "600",
      textAlign: "center",
    },
    mutualChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      borderRadius: 999,
      backgroundColor: tokens.fill2,
      paddingHorizontal: 8,
      paddingVertical: 2,
    },
    mutualText: { color: COLORS.muted, fontSize: 10.5, fontWeight: "600" },
    personMeta: { color: COLORS.subtle, fontSize: 10.5, fontWeight: "500" },
    addBtn: {
      marginTop: "auto",
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      width: "100%",
      height: 32,
      borderRadius: 10,
      overflow: "hidden",
    },
    addBtnDisabled: { opacity: 0.7 },
    addBtnSent: {
      backgroundColor: tokens.successFill,
      borderWidth: 1,
      borderColor: withAlpha(COLORS.success, 0.3),
    },
    addBtnText: { color: ON_DARK, fontSize: 12, fontWeight: "700" },
    addBtnTextSent: { color: COLORS.success },

    railEmpty: {
      marginHorizontal: PAGE_INSET,
      alignItems: "center",
      gap: 8,
      borderRadius: 18,
      borderWidth: 1,
      borderStyle: "dashed",
      borderColor: tokens.hairline,
      backgroundColor: tokens.fill1,
      paddingHorizontal: 24,
      paddingVertical: 32,
    },
    railEmptyTitle: { color: COLORS.text, fontSize: 13.5, fontWeight: "600", textAlign: "center" },
    railEmptyBody: {
      color: COLORS.subtle,
      fontSize: 12.5,
      lineHeight: 18,
      textAlign: "center",
      maxWidth: 300,
    },
    railEmptyBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderRadius: 999,
      overflow: "hidden",
      marginTop: 6,
      paddingHorizontal: 16,
      paddingVertical: 8,
    },
    railEmptyBtnText: { color: ON_DARK, fontSize: 12, fontWeight: "700" },

    skeletonAvatar: { width: 64, height: 64, borderRadius: 32, backgroundColor: tokens.fill2 },
    skeletonName: { width: 96, height: 12, borderRadius: 6, backgroundColor: tokens.fill2 },
    skeletonMeta: { width: 56, height: 12, borderRadius: 999, backgroundColor: tokens.fill2 },
    skeletonButton: { width: "100%", height: 32, borderRadius: 10, backgroundColor: tokens.fill2, marginTop: 4 },

    trendList: { gap: 6 },
    trendRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderRadius: RADIUS.lg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: COLORS.border,
    },
    trendEmoji: { fontSize: 18 },
    trendText: { flex: 1 },
    trendLabel: { color: COLORS.text, fontSize: 14, fontWeight: "600" },
    trendCount: { color: COLORS.muted, fontSize: 12, marginTop: 1 },
    trendCaption: { color: COLORS.subtle, fontSize: 11, marginTop: 8, lineHeight: 15 },
    supportSection: { marginTop: 24 },
    supportGrid: { gap: 12, paddingHorizontal: PAGE_INSET },
    supportRow: { flexDirection: "row", gap: 12, alignItems: "flex-start" },
    supportSlot: { flex: 1, minWidth: 0, borderRadius: 16 },
    supportSlotPressed: { opacity: 0.88, transform: [{ scale: 0.98 }] },
    supportGlass: { width: "100%", minHeight: 124, borderRadius: 16, borderWidth: 1, borderColor: GLASS.card.border, overflow: "hidden" },
    supportBody: {
      width: "100%",
      minHeight: 124,
      padding: 16,
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 12,
    },
    supportIcon: {
      width: 48,
      height: 48,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
    },
    supportMeta: { gap: 6, alignSelf: "stretch" },
    supportLabel: {
      color: COLORS.text,
      fontSize: 15,
      fontWeight: "600",
      letterSpacing: -0.15,
    },

    legalSection: { marginTop: 24 },
    legalList: { alignItems: "stretch", paddingHorizontal: PAGE_INSET, gap: 8 },
    legalRow: { alignSelf: "stretch", borderRadius: 14 },
    legalRowPressed: { opacity: 0.88 },
    legalGlass: { width: "100%", borderRadius: 14, borderWidth: 1, borderColor: GLASS.card.border, overflow: "hidden" },
    legalInner: {
      width: "100%",
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      padding: 16,
      minHeight: 76,
    },
    legalIcon: {
      width: 44,
      height: 44,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
    },
    legalText: { flex: 1, minWidth: 0, gap: 2 },
    legalLabel: { color: COLORS.text, fontSize: 15, fontWeight: "600" },
    legalDesc: { color: COLORS.muted, fontSize: 12, fontWeight: "400" },

    footer: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
      marginTop: 40,
      opacity: 0.4,
    },
    footerText: {
      color: COLORS.text,
      fontSize: 10,
      fontWeight: "700",
      letterSpacing: 2,
      textTransform: "uppercase",
    },
    footerLine: { width: 32, height: 1 },

    pressedTile: { opacity: 0.92 },
    pressedLink: { opacity: 0.8 },
  });
};

