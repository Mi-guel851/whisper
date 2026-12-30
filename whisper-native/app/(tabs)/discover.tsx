import { compactDiscoverStyles, discoverDensity, DISCOVER_CONTROL_GRADIENT } from "@/lib/discoverPresentation";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { discoverLayout } from "@/lib/layout";
import { cacheKey, peekCacheSync, writeCache } from "@/lib/offlineCache";
import { scheduleUiWork } from "@/lib/uiWork";
import { isOnline, onReconnect, useNetworkState } from "@/lib/net";
import { ConnectionRequired } from "@/components/ConnectionRequired";
import { LinearGradient } from "expo-linear-gradient";
import { router, useFocusEffect } from "expo-router";
import { createContext, useContext, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, ScrollView, StyleSheet, Text as RNText, View, useWindowDimensions, type TextProps } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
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
import { LucideIcon as BaseLucideIcon, type LucideName } from "@/components/icons/Lucide";
import { Screen } from "@/components/Screen";
import { TabSwipeYield } from "@/components/TabSwipeYield";
import { findMatchCandidates, sendFriendRequest, fetchFriendRows, type MatchCandidate } from "@/lib/friends";
import { vibrate } from "@/lib/haptics";
import { useAnonNames } from "@/lib/identity";
import { presenceManager } from "@/lib/presence";
import { useUserId } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import { useToast } from "@/lib/toast";
import { COLORS, GLASS, GRADIENT_COLORS, PALETTE_ID, RADIUS, TAB_BAR_SPACE, cardMaterial, useStyles } from "@/lib/theme";
import { CardSheen } from "@/components/ui/CardSheen";
import { Spinner } from "@/components/Spinner";
import { DiscoverRailSkeleton } from "@/components/skeleton/presets";

/** Mobile web Discover layout, with native routes and the existing data hooks.
 * Static gradient artwork and bounded rails keep the port out of the tap path.
 */

const RAIL_COUNT = 8;
const RAIL_GAP = 14;
const PAGE_INSET = 16;
const TILE_WIDTH = 272;
const TILE_HEIGHT = 198;
const PERSON_WIDTH = 152;
const PERSON_HEIGHT = 212;
const ON_DARK = "#ffffff";
const DiscoverDensityContext = createContext(1);
function LucideIcon(props: React.ComponentProps<typeof BaseLucideIcon>) {
  const density = useContext(DiscoverDensityContext);
  return <BaseLucideIcon {...props} size={(props.size ?? 20) * density} strokeWidth={(props.strokeWidth ?? 2) * density} />;
}

/** Respect the phone's text-size setting; layout grows with the content. */
function Text(props: TextProps) {
  return <RNText {...props} />;
}

type HeroTile = {
  href: string;
  title: string;
  desc: string;
  icon: LucideName;
  accent: string;
  gradient: [string, string];
  titleTint: string;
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

/* Web `HERO_TILES` — same hrefs, copy, order and corner-glow accents.
 * Public Feed leads, then Friends, then Whisper Games (2026-11-18). */
const HERO_TILES: HeroTile[] = [
  {
    href: "/public-feed",
    title: "Public Feed",
    desc: "Whispers from across Whisper.",
    icon: "newspaper",
    accent: "#ec4899",
    gradient: ["#9d174d", "#ec4899"], titleTint: "#fbcfe8",
  },
  {
    href: "/friends?tab=friends",
    title: "Friends",
    desc: "Connect, chat & meet new friends.",
    icon: "users-2",
    accent: "#8B5CF6",
    gradient: ["#6d28d9", "#a855f7"], titleTint: "#e9d5ff",
  },
  {
    href: "/games",
    title: "Whisper Games",
    desc: "Play, have fun and win rewards.",
    icon: "gamepad-2",
    accent: "#22D3EE",
    gradient: ["#0e7490", "#22d3ee"], titleTint: "#a5f3fc",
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
  return PALETTE_ID === "mono" ? [GRADIENT_COLORS[0], GRADIENT_COLORS[1]] : [...DISCOVER_CONTROL_GRADIENT];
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
  requestAnimationFrame(() => { vibrate("tap"); });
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

export default function Discover() {
  /* Cards used to slide in on a spring, which overshoots its target and reads
     as a shake on entry. A short fade-up is enough to say "this arrived" and
     keeps the reader's focus on the content. Reduced motion drops it entirely. */
  const reduceMotion = useReducedMotion();
  const { width: screenWidth, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const density = discoverDensity(screenWidth - insets.left - insets.right);
  const styles = useStyles(useCallback(() => makeStyles(density), [density]));
  const { showToast } = useToast();
  const userId = useUserId();
  const network = useNetworkState();
  const tokens = pageTokens();
  const ramp = accentRamp();

  const { frameWidth, tileWidth, personWidth, tileHeight } = discoverLayout(screenWidth - insets.left - insets.right, fontScale);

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
  const [railError, setRailError] = useState(false);
  const [requested, setRequested] = useState<Set<string>>(new Set());
  const [busyId, setBusyId] = useState<string | null>(null);
  const requestWrites = useRef(new Set<string>());
  const requestOwner = useRef(userId); requestOwner.current = userId;
  useEffect(() => { setRequested(new Set()); requestWrites.current.clear(); }, [userId]);
  const [onlineFriends, setOnlineFriends] = useState(0);
  const friendsRef = useRef<{ friend_id: string }[]>([]);
  const loadedOnce = useRef(false);
  const refreshedAt = useRef({ owner: userId, people: 0, friends: 0 });

  const railIds = people.map((person) => person.profile_id);
  const names = useAnonNames(railIds);
  const ringColors: [string, string, string] = [GRADIENT_COLORS[0], GRADIENT_COLORS[1], GRADIENT_COLORS[1]];

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      if (refreshedAt.current.owner !== userId) refreshedAt.current = { owner: userId, people: 0, friends: 0 };
      const fresh = (kind: "people" | "friends") => Date.now() - refreshedAt.current[kind] < 60_000;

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

      const unsubscribe = presenceManager.subscribeInterest(
        () => friendsRef.current.map((friend) => friend.friend_id),
        (online) => setOnlineFriends(online.size)
      );
      let work: ReturnType<typeof scheduleUiWork> | undefined;
      const refreshWhenSettled = () => {
        work?.cancel();
        work = scheduleUiWork(() => {
          if (cancelled) return;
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
    if (!userId || requested.has(personId) || requestWrites.current.has(personId)) return;
    requestWrites.current.add(personId);
    vibrate("tap");
    setRequested(current => new Set(current).add(personId));
    setBusyId(personId);
    const result = await sendFriendRequest(userId, personId);
    requestWrites.current.delete(personId);
    if (requestOwner.current !== userId) return;
    setBusyId(current => current === personId ? null : current);
    if (result.ok) {
      setRequested((current) => new Set(current).add(personId));
      showToast("Friend request sent.", { variant: "success" });
      return;
    }
    if (result.rateLimited || !result.duplicate) setRequested(current => { const next = new Set(current); next.delete(personId); return next; });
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
      width={tileWidth}
      density={density}
      onlineCount={tile.href.startsWith("/friends") ? onlineFriends : 0}
      delay={index * 60}
    />
  ));

  return (
    <DiscoverDensityContext.Provider value={density}>
    <Screen edges={["top", "left", "right"]} padded={false}>
      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: TAB_BAR_SPACE + 28 }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.frame, { width: frameWidth }]}>
        <View style={styles.header}>
          <View style={[styles.titleRow, (fontScale > 1.2 || frameWidth < 380) && { flexDirection: "column", gap: 8 }]}>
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
                <LucideIcon name="sparkles" size={12} color={COLORS.contrast} strokeWidth={2.6} /><Text style={styles.exploreText}>EXPLORE</Text>
              </LinearGradient>
            </View>
          </View>
          <LinearGradient colors={[ramp[0], ramp[1], "transparent"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.headerRule} />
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

        {/* Offline Discover is a deliberate connection-required surface, not
            a silently blank rail; the local tabs beside it stay usable. */}
        {network === "offline" ? <ConnectionRequired feature="discover" /> : null}

        <View style={styles.sectionLabel}>
          <View style={styles.sectionIcon}><LucideIcon name="compass" size={14} color={COLORS.purple} /></View>
          <Text style={styles.sectionTitle}>Featured</Text>
        </View>
        <TabSwipeYield>
        <ScrollView
          horizontal
          nestedScrollEnabled
          removeClippedSubviews={false}
          showsHorizontalScrollIndicator={false}
          decelerationRate="fast"
          snapToInterval={tileWidth + RAIL_GAP * density}
          style={[styles.featureRailViewport, { height: tileHeight + 8 * density }]}
          contentContainerStyle={styles.featureRail}
        >
          {featureTiles}
        </ScrollView>
        </TabSwipeYield>

        <View style={styles.section}>
          <View style={styles.sectionHead}>
            <View style={styles.sectionTitleRow}>
              <View style={styles.sectionIcon}><LucideIcon name="users-2" size={14} color={COLORS.purple} /></View>
              <Text style={styles.sectionTitle}>People You May Know</Text>
            </View>
            <Pressable
              accessibilityRole="link"
              accessibilityLabel="See all suggested people"
              hitSlop={10}
              onPress={() => openHref("/friends?tab=discover")}
              style={({ pressed }) => [styles.seeAll, pressed && styles.pressedLink]}
            >
              <Text style={styles.seeAllText}>See all</Text>
              <LucideIcon name="arrow-right" size={13} color={COLORS.muted} strokeWidth={2.6} />
            </Pressable>
          </View>

          {railLoading ? (
            <TabSwipeYield>
            <ScrollView
              horizontal
              nestedScrollEnabled
              removeClippedSubviews={false}
              showsHorizontalScrollIndicator={false}
              style={[styles.personRailViewport, { height: Math.ceil(PERSON_HEIGHT * density * Math.max(1, fontScale)) + 8 * density }]}
              contentContainerStyle={styles.personRail}
            >
              <DiscoverRailSkeleton />
            </ScrollView>
            </TabSwipeYield>
          ) : people.length === 0 ? (
            network === "offline" ? (
              <ConnectionRequired feature="discover" />
            ) : (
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
                <LucideIcon name="arrow-right" size={13} color={COLORS.contrast} strokeWidth={2.6} />
              </Pressable>
            </View>
            )
          ) : (
            <TabSwipeYield>
            <ScrollView
              horizontal
              nestedScrollEnabled
              removeClippedSubviews={false}
              showsHorizontalScrollIndicator={false}
              decelerationRate="fast"
              snapToInterval={personWidth + RAIL_GAP * density}
              style={[styles.personRailViewport, { height: Math.ceil(PERSON_HEIGHT * density * Math.max(1, fontScale)) + 8 * density }]}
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
                    <View style={[styles.personCard, { width: personWidth, minHeight: PERSON_HEIGHT * density * Math.max(1, fontScale) }]}>
                      <CardSheen radius={20} />
                      <View style={styles.personAvatarWrap}>
                        <LinearGradient
                          colors={ringColors}
                          start={{ x: 0, y: 0 }}
                          end={{ x: 1, y: 1 }}
                          style={styles.personRing}
                        >
                          <View style={styles.personFaceWrap}>
                            <Avatar timeline authorId={person.profile_id} size={68} ring={false} />
                          </View>
                        </LinearGradient>
                        {person.active_recent ? <View style={styles.personOnline} /> : null}
                      </View>

                      <View style={styles.personNameRow}>
                        <Text style={styles.personName} numberOfLines={1}>
                          {name}
                        </Text>
                        {verifiedIds.has(person.profile_id) ? <VerifiedBadge size={15} userId={person.profile_id} /> : null}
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
                        hitSlop={{ top: 10, bottom: 10 }}
                        disabled={sent || busy}
                        onPress={() => void addPerson(person.profile_id)}
                        style={[
                          styles.addBtn,
                          (sent || busy) && styles.addBtnDisabled,
                          sent && styles.addBtnSent,
                        ]}
                      >
                        {!sent ? (
                          <LinearGradient colors={ramp} start={{ x: 0, y: 1 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
                        ) : null}
                        {busy ? (
                          <SpinIcon />
                        ) : sent ? (
                          <LucideIcon name="check" size={13} color={COLORS.success} strokeWidth={3} />
                        ) : (
                          <LucideIcon name="user-plus" size={13} color={COLORS.contrast} strokeWidth={2.6} />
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
            </TabSwipeYield>
          )}
        </View>

        {/* ── SUPPORT — web `grid grid-cols-2 gap-3`, as expo glass cards ── */}
        <View style={styles.supportSection}>
          <View style={styles.sectionLabel}>
            <View style={styles.sectionIcon}><LucideIcon name="headphones" size={14} color={COLORS.purple} /></View>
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
                      <CardSheen radius={18} />
                      <View style={styles.supportBody}>
                        <View style={styles.supportTop}>
                          <View style={[styles.supportIcon, { backgroundColor: withAlpha(card.tint, 0.13), borderColor: withAlpha(card.tint, 0.22) }]}>
                            <LucideIcon name={card.icon} size={20} color={card.tint} strokeWidth={2.1} />
                          </View>
                          <View style={styles.smallArrow}><LucideIcon name="chevron-right" size={14} color={COLORS.muted} strokeWidth={2.4} /></View>
                        </View>
                        <Text style={styles.supportLabel} numberOfLines={1}>{card.label}</Text>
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
            <View style={styles.sectionIcon}><LucideIcon name="lock" size={14} color={COLORS.purple} /></View>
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
                  <CardSheen radius={18} />
                  <View style={styles.legalInner}>
                    <View style={[styles.legalIcon, { backgroundColor: withAlpha(row.tint, 0.13) }]}>
                      <LucideIcon name={row.icon} size={20} color={row.tint} strokeWidth={2.1} />
                    </View>
                    <View style={styles.legalText}>
                      <Text style={styles.legalLabel} numberOfLines={1}>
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
    </DiscoverDensityContext.Provider>
  );
}

function HeroTileCard({ tile, width, density, onlineCount }: { tile: HeroTile; width: number; density: number; onlineCount: number; delay: number }) {
  const { fontScale } = useWindowDimensions();
  const styles = useStyles(useCallback(() => makeStyles(density), [density]));
  const mono = PALETTE_ID === "mono";
  const words = tile.title.split(" ");
  const last = words.length > 1 ? words.pop() : null;
  return <Pressable accessibilityRole="button" accessibilityLabel={tile.title} accessibilityHint={tile.desc}
    onPress={() => openHref(tile.href)} style={({ pressed }) => [styles.featureCard, { width, minHeight: Math.ceil(TILE_HEIGHT * density * Math.max(1, fontScale)) }, pressed && styles.pressedTile]}>
    {/* ONE FLAT BRAND GRADIENT, EXACTLY THE WEB'S (2026-11-19).
        "remove the lines showing fadedly on the coloured cards — let them be
        as plain as the ones on the web". Two art layers were drawing those
        lines on the device:
          - the SVG "bloom" (a white radial gradient, 22% at its centre) whose
            square `Rect` is 124dp wide while the card is 272dp, so its own edge
            landed *inside* the tile as a vertical seam;
          - the extra 145° `LinearGradient` drawn with `discoverGradient`, on top
            of a card that already fills itself with the same colours — a second
            pass over the same pixels with a slightly different axis, which is
            what produced the visible corner-to-corner banding on the purple and
            cyan tiles.
        The web's `.dc-hero` is a single `linear-gradient(145deg, a, b)` and a
        low vignette for legibility. That is all this is now: one gradient, one
        vignette, no bloom, no gloss, no rim. */}
    <LinearGradient colors={mono ? ["#20242b", "#111418"] : tile.gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} pointerEvents="none" />
    <LinearGradient colors={["rgba(10,6,24,0)", "rgba(10,6,24,0.16)", "rgba(10,6,24,0.5)"]} locations={[0,.54,1]} style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: "60%" }} pointerEvents="none" />
    <View style={styles.heroTop}>
      <View style={styles.featureIcon}><LucideIcon name={tile.icon} size={22} color={ON_DARK} strokeWidth={2.1} /></View>
      {onlineCount > 0 ? <View style={styles.featureBadge}><PulseDot color={COLORS.success} size={6} /><Text style={styles.featureBadgeText}>{onlineCount} online</Text></View> : null}
    </View>
    <View style={styles.heroBottom}>
      <View style={styles.featureText}>
        <Text style={styles.featureLabel}>{words.join(" ")}{last ? <Text style={{ color: mono ? ON_DARK : tile.titleTint }}> {last}</Text> : null}</Text>
        <Text style={styles.featureDesc} numberOfLines={2}>{tile.desc}</Text>
      </View>
      <View style={styles.chevronCircle}><LucideIcon name="chevron-right" size={17} color={ON_DARK} strokeWidth={2.5} /></View>
    </View>
  </Pressable>;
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


const makeStyles = (density = 1) => {
  const tokens = pageTokens();

  return StyleSheet.create(compactDiscoverStyles({
    scroll: { paddingTop: 32, paddingBottom: TAB_BAR_SPACE + 28, alignItems: "center" },
    frame: { alignSelf: "center" },

    header: { paddingHorizontal: PAGE_INSET, marginBottom: 28 },
    titleRow: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12 },
    titleRowSm: { gap: 16 },
    title: {
      color: COLORS.text,
      fontWeight: "900",
      fontStyle: "italic",
      flexShrink: 1,
      fontSize: 42,
      lineHeight: 48,
      letterSpacing: -1.89,
      fontFamily: Platform.select({ ios: "Georgia", android: "serif", default: "Georgia" }),
    },
    headerRule: { height: 3, width: 64, borderRadius: 99, marginTop: 10 },
    exploreGlow: { borderRadius: 999, marginTop: 6 },
    exploreBadge: {
      minWidth: 100,
      minHeight: 40.5,
      justifyContent: "center",
      borderRadius: 999,
      paddingHorizontal: 14,
      paddingVertical: 8,
      flexDirection: "row", alignItems: "center", gap: 6,
      overflow: "hidden",
    },
    exploreBadgeSm: { paddingHorizontal: 14, paddingVertical: 6 },
    exploreText: { color: COLORS.contrast, fontSize: 10, fontWeight: "900", letterSpacing: 1.4 },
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
    /* No card stroke. On web the three heroes are plain colour; the hairline
       this used to carry read as a faint white outline around every tile on
       native, so the gradient is the whole edge now. The icon well, the online
       pill and the chevron keep their white rims — those are controls, not the
       card. */
    featureCard: { width: TILE_WIDTH, flexShrink: 0, borderRadius: 22, overflow: "hidden", padding: 16, justifyContent: "space-between" },
    heroTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8 },
    heroBottom: { flexDirection: "row", alignItems: "flex-end", gap: 12, paddingTop: 24 },
    featureText: { flex: 1, minWidth: 0 },
    featureIcon: { width: 44, height: 44, borderRadius: 14, borderWidth: 1, borderColor: "rgba(255,255,255,0.28)", backgroundColor: "rgba(255,255,255,0.14)", alignItems: "center", justifyContent: "center" },
    featureLabel: { color: ON_DARK, fontSize: 21, lineHeight: 23, fontWeight: "900", letterSpacing: -0.525 },
    featureDesc: { color: "rgba(255,255,255,0.86)", fontSize: 12.5, lineHeight: 18, fontWeight: "500", marginTop: 6 },
    featureBadge: { flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 999, backgroundColor: "rgba(12,8,24,0.5)", borderWidth: 1, borderColor: "rgba(255,255,255,0.22)", paddingHorizontal: 10, paddingVertical: 4 },
    featureBadgeText: { color: ON_DARK, fontSize: 10, fontWeight: "700" },
    chevronCircle: { width: 36, height: 36, borderRadius: 18, backgroundColor: "rgba(255,255,255,0.2)", borderWidth: 1, borderColor: "rgba(255,255,255,0.3)", alignItems: "center", justifyContent: "center" },

    section: { marginTop: 36 },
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
    sectionTitleRow: { flexDirection: "row", alignItems: "center", gap: 10, flexShrink: 1 },
    sectionIcon: { width: 27, height: 27, borderRadius: 9, borderWidth: 1, borderColor: withAlpha(COLORS.purple, 0.22), backgroundColor: withAlpha(COLORS.purple, 0.13), alignItems: "center", justifyContent: "center" },
    sectionTitle: {
      color: COLORS.text,
      flexShrink: 1,
      fontSize: 16,
      fontWeight: "800",
      letterSpacing: -0.35,
    },
    seeAll: { flexDirection: "row", alignItems: "center", gap: 4 },
    seeAllText: { color: COLORS.purple, fontSize: 12, fontWeight: "700" },

    personRailViewport: { height: PERSON_HEIGHT + 8, flexGrow: 0, flexShrink: 0 },
    personRail: { gap: RAIL_GAP, paddingBottom: 4, paddingHorizontal: PAGE_INSET, alignItems: "stretch" },
    personCard: {
      width: PERSON_WIDTH,
      minHeight: PERSON_HEIGHT,
      flexShrink: 0,
      borderRadius: 20,
      borderWidth: 1,
      /* The web's `.premium-card` material, not a flat plate with a hairline —
         on the pure-black canvas an outline alone reads as a grey wireframe
         (see `cardMaterial` in `@/lib/theme`). `<CardSheen>` inside draws the
         lit gradient and the rim. */
      borderColor: cardMaterial().border,
      backgroundColor: cardMaterial().plate,
      overflow: "hidden",
      alignItems: "center",
      gap: 8,
      padding: 16,
    },
    personAvatarWrap: { width: 73, height: 73, position: "relative" },
    personRing: {
      width: 73,
      height: 73,
      borderRadius: 36.5,
      padding: 2.5,
    },
    /* Avatar size 64 already insets the face by 4px. That gap, on the page
       colour, is the web image's 2px `--theme-bg` border. The gradient pad
       outside it is the only ring — don't add a second one. */
    personFaceWrap: {
      width: 68,
      height: 68,
      borderRadius: 34,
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
      minHeight: 36,
      paddingVertical: 6,
      borderRadius: 12,
      overflow: "hidden",
    },
    addBtnDisabled: { opacity: 0.7 },
    addBtnSent: {
      backgroundColor: tokens.successFill,
      borderWidth: 1,
      borderColor: withAlpha(COLORS.success, 0.3),
    },
    addBtnText: { color: COLORS.contrast, fontSize: 12, fontWeight: "700" },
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
    railEmptyBtnText: { color: COLORS.contrast, fontSize: 12, fontWeight: "700" },

    skeletonAvatar: { width: 64, height: 64, borderRadius: 32, backgroundColor: tokens.fill2 },
    skeletonName: { width: 96, height: 12, borderRadius: 6, backgroundColor: tokens.fill2 },
    skeletonMeta: { width: 56, height: 12, borderRadius: 999, backgroundColor: tokens.fill2 },
    skeletonButton: { width: "100%", height: 32, borderRadius: 10, backgroundColor: tokens.fill2, marginTop: 4 },

    supportSection: { marginTop: 36 },
    supportGrid: { gap: 12, paddingHorizontal: PAGE_INSET },
    supportRow: { flexDirection: "row", gap: 12, alignItems: "flex-start" },
    supportSlot: { flex: 1, minWidth: 0, borderRadius: 16 },
    supportSlotPressed: { opacity: 0.88, transform: [{ scale: 0.98 }] },
    supportGlass: { width: "100%", minHeight: 117, borderRadius: 18, borderWidth: 1, borderColor: cardMaterial().border, backgroundColor: cardMaterial().plate, overflow: "hidden" },
    supportBody: {
      width: "100%",
      minHeight: 117,
      padding: 16,
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 12,
    },
    supportIcon: {
      width: 44,
      height: 44,
      borderRadius: 13,
      borderWidth: 1,
      alignItems: "center",
      justifyContent: "center",
    },
    supportTop: { flexDirection: "row", alignSelf: "stretch", alignItems: "flex-start", justifyContent: "space-between" },
    smallArrow: { width: 28, height: 28, borderRadius: 14, backgroundColor: tokens.fill2, borderWidth: 1, borderColor: tokens.hairline, alignItems: "center", justifyContent: "center" },
    supportLabel: {
      color: COLORS.text,
      fontSize: 13,
      fontWeight: "700",
      letterSpacing: -0.13,
    },

    legalSection: { marginTop: 36 },
    legalList: { alignItems: "stretch", paddingHorizontal: PAGE_INSET, gap: 10 },
    legalRow: { alignSelf: "stretch", borderRadius: 14 },
    legalRowPressed: { opacity: 0.88 },
    legalGlass: { width: "100%", borderRadius: 18, borderWidth: 1, borderColor: cardMaterial().border, backgroundColor: cardMaterial().plate, overflow: "hidden" },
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
    legalLabel: { color: COLORS.text, fontSize: 14, fontWeight: "700" },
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

    pressedTile: { transform: [{ scale: 0.985 }] },
    pressedLink: { opacity: 0.8 },
  }, density));
};
