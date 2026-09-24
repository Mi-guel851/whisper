import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useId, useRef, useState } from "react";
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
  FadeInDown,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import Svg, { Defs, LinearGradient as SvgLinearGradient, Path, Stop } from "react-native-svg";

import { Avatar } from "@/components/Avatar";
import { DiscoverAmbient } from "@/components/discover/DiscoverAmbient";
import { SoftGlow } from "@/components/discover/SoftGlow";
import { LucideIcon, type LucideName } from "@/components/icons/Lucide";
import { Screen } from "@/components/Screen";
import { BLUR_METHOD } from "@/lib/blur";
import { findMatchCandidates, sendFriendRequest, fetchFriendRows, type MatchCandidate } from "@/lib/friends";
import { vibrate } from "@/lib/haptics";
import { useAnonNames } from "@/lib/identity";
import { presenceManager } from "@/lib/presence";
import { useSession } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import { useToast } from "@/lib/toast";
import { COLORS, GLASS, GLASS_LEVELS, TAB_BAR_SPACE, glow, useStyles } from "@/lib/theme";

/**
 * Discover — native copy of the web hub (`app/discover/page.tsx`).
 *
 * Same blocks, same hrefs, same Lucide marks, same 16px page inset. The three
 * featured tiles are glass panes (the web's `HeroTileCard`), not gradient
 * billboards. Section icons sit naked beside the label. "See all" is a purple
 * text link, not a pill. People cards carry the scalloped verification seal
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

/** Sixteen-scallop rosette from `components/verification/VerifiedBadge.tsx`. */
const SEAL_PATH =
  "M12 2 A2.419 2.419 0 0 1 15.827 2.761 A2.419 2.419 0 0 1 19.071 4.929 " +
  "A2.419 2.419 0 0 1 21.239 8.173 A2.419 2.419 0 0 1 22 12 " +
  "A2.419 2.419 0 0 1 21.239 15.827 A2.419 2.419 0 0 1 19.071 19.071 " +
  "A2.419 2.419 0 0 1 15.827 21.239 A2.419 2.419 0 0 1 12 22 " +
  "A2.419 2.419 0 0 1 8.173 21.239 A2.419 2.419 0 0 1 4.929 19.071 " +
  "A2.419 2.419 0 0 1 2.761 15.827 A2.419 2.419 0 0 1 2 12 " +
  "A2.419 2.419 0 0 1 2.761 8.173 A2.419 2.419 0 0 1 4.929 4.929 " +
  "A2.419 2.419 0 0 1 8.173 2.761 A2.419 2.419 0 0 1 12 2 Z";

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
    desc: "Connect, chat and discover new people.",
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
    accent: "#EC4899",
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

/** `--theme-accent-from` → `--theme-accent-purple`, both themes. */
function accentRamp(): [string, string] {
  const from = COLORS.cyan;
  const purple = GLASS.tint === "light" ? COLORS.violet : COLORS.purple;
  return [from, purple];
}

function accentPurple(): string {
  return GLASS.tint === "light" ? COLORS.violet : COLORS.purple;
}

function pageTokens() {
  const dark = GLASS.tint === "dark";
  return {
    dark,
    fill1: dark ? "rgba(255,255,255,0.04)" : "rgba(22,23,44,0.035)",
    fill2: dark ? "rgba(255,255,255,0.07)" : "rgba(22,23,44,0.06)",
    hairline: dark ? "rgba(255,255,255,0.1)" : "rgba(22,23,44,0.1)",
    tileFilm: dark ? "rgba(17,17,24,0.82)" : "rgba(255,255,255,0.84)",
    tileBorder: dark ? "rgba(255,255,255,0.14)" : "rgba(22,23,44,0.11)",
    tileGloss: (dark
      ? ["rgba(255,255,255,0.13)", "rgba(255,255,255,0.02)"]
      : ["rgba(255,255,255,0.95)", "rgba(255,255,255,0.32)"]) as [string, string],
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
    router.push(pathname as never);
    return;
  }
  const params: Record<string, string> = {};
  for (const [key, value] of new URLSearchParams(query)) params[key] = value;
  router.push({ pathname: pathname as never, params });
}

function countOnline(friends: { friend_id: string }[], online: Set<string>): number {
  let count = 0;
  for (const row of friends) if (online.has(row.friend_id)) count += 1;
  return count;
}

export default function Discover() {
  const styles = useStyles(makeStyles);
  const { width: screenWidth } = useWindowDimensions();
  const { showToast } = useToast();
  const { userId } = useSession();
  const tokens = pageTokens();
  const ramp = accentRamp();
  const purple = accentPurple();

  /* Locked to the phone screenshot. A wider device centers the frame; it does
     not grow the tiles, the type, or the buttons. A narrower phone only
     lets the two-column support grid fill whatever width it has. */
  const frameWidth = Math.min(screenWidth, PAGE_FRAME);

  const [people, setPeople] = useState<MatchCandidate[]>([]);
  const [mutuals, setMutuals] = useState<Record<string, number>>({});
  const [verifiedIds, setVerifiedIds] = useState<Set<string>>(new Set());
  const [railLoading, setRailLoading] = useState(true);
  const [railError, setRailError] = useState(false);
  const [requested, setRequested] = useState<Set<string>>(new Set());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [onlineFriends, setOnlineFriends] = useState(0);
  const friendsRef = useRef<{ friend_id: string }[]>([]);
  const loadedOnce = useRef(false);

  const railIds = people.map((person) => person.profile_id);
  const names = useAnonNames(railIds);
  const ringColors: [string, string, string] = [ramp[0], ramp[1], COLORS.pink];

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;

      async function loadRail() {
        if (!userId) {
          setRailLoading(false);
          return;
        }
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
        loadedOnce.current = true;

        if (next.length === 0) {
          setMutuals({});
          setVerifiedIds(new Set());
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
           lookup must not hold the rail, and a miss just hides that one mark. */
        const { data: verifiedRows, error: verifiedError } = await supabase.rpc("verified_author_ids", { ids });
        if (cancelled || verifiedError || !Array.isArray(verifiedRows)) return;
        const verified = new Set<string>();
        for (const id of verifiedRows) {
          if (typeof id === "string") verified.add(id);
        }
        setVerifiedIds(verified);
      }

      async function loadOnline() {
        if (!userId) return;
        try {
          const friends = await fetchFriendRows(userId);
          if (cancelled) return;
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
      void loadRail();
      void loadOnline();
      return () => {
        cancelled = true;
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
    showToast(result.error ?? "Friend request failed.", { variant: "error" });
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
            <View style={[styles.exploreGlow, { shadowColor: purple }]}>
              <LinearGradient
                colors={ramp}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.exploreBadge}
              >
                <View pointerEvents="none" style={styles.exploreHighlight} />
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
              <Text style={[styles.seeAllText, { color: purple }]}>See all</Text>
              <LucideIcon name="arrow-right" size={13} color={purple} strokeWidth={2.6} />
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
              {Array.from({ length: 4 }).map((_, index) => (
                <View key={index} style={styles.personCard}>
                  <View style={styles.skeletonAvatar} />
                  <View style={styles.skeletonName} />
                  <View style={styles.skeletonMeta} />
                  <View style={styles.skeletonButton} />
                </View>
              ))}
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
                style={({ pressed }) => [styles.railEmptyBtn, { shadowColor: purple }, pressed && styles.pressedLink]}
              >
                <LinearGradient colors={ramp} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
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
                  <Animated.View key={person.profile_id} entering={FadeInDown.delay(index * 40).springify().damping(16)}>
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
                        {verifiedIds.has(person.profile_id) ? <VerifiedSeal /> : null}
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
                          { shadowColor: purple },
                          (sent || busy) && styles.addBtnDisabled,
                          sent && styles.addBtnSent,
                        ]}
                      >
                        {!sent ? (
                          <LinearGradient colors={ramp} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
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

        <View style={styles.section}>
          <View style={styles.sectionLabel}>
            <LucideIcon name="headphones" size={15} color={COLORS.subtle} />
            <Text style={styles.sectionTitle}>Support</Text>
          </View>
          {/* Web: `grid grid-cols-2 gap-3` — two equal columns that fill the
              row on every width. Each card is `flex-col items-start gap-3
              rounded-[18px] p-4`, `--fill-1` on a `--hairline`, 44pt tinted icon
              well, 13/700 label, muted chevron. Rows of two, `flex: 1` each. */}
          <View style={styles.supportGrid}>
            {[SUPPORT_CARDS.slice(0, 2), SUPPORT_CARDS.slice(2, 4)].map((pair, rowIndex) => (
              <View key={rowIndex} style={styles.supportRow}>
                {pair.map((card) => (
                  <Pressable
                    key={card.href}
                    accessibilityRole="button"
                    accessibilityLabel={card.label}
                    onPress={() => openHref(card.href)}
                    style={({ pressed }) => [styles.supportCard, pressed && styles.supportCardPressed]}
                  >
                    <View style={[styles.supportIcon, { backgroundColor: withAlpha(card.tint, 0.13) }]}>
                      <LucideIcon name={card.icon} size={20} color={card.tint} strokeWidth={2.1} />
                    </View>
                    <Text style={styles.supportLabel} numberOfLines={1}>
                      {card.label}
                    </Text>
                    <LucideIcon name="chevron-right" size={15} color={COLORS.subtle} strokeWidth={2.4} />
                  </Pressable>
                ))}
              </View>
            ))}
          </View>
        </View>

        <View style={styles.section}>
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
                style={({ pressed }) => [styles.legalRow, pressed && styles.pressedLink]}
              >
                <BlurView
                  intensity={GLASS_LEVELS.subtle.blurIntensity}
                  tint={GLASS.tint}
                  experimentalBlurMethod={BLUR_METHOD}
                  style={[
                    styles.legalGlass,
                    {
                      backgroundColor:
                        GLASS.tint === "dark" ? GLASS_LEVELS.subtle.backgroundDark : GLASS_LEVELS.subtle.backgroundLight,
                      borderColor: GLASS.tint === "dark" ? GLASS_LEVELS.subtle.borderDark : GLASS_LEVELS.subtle.borderLight,
                    },
                  ]}
                >
                  <View style={styles.legalInner}>
                    <View style={[styles.legalIcon, { backgroundColor: withAlpha(row.tint, 0.13) }]}>
                      <LucideIcon name={row.icon} size={18} color={row.tint} strokeWidth={2.1} />
                    </View>
                    <View style={styles.legalText}>
                      <Text style={styles.legalLabel} numberOfLines={1}>
                        {row.label}
                      </Text>
                      <Text style={styles.legalDesc} numberOfLines={1}>
                        {row.desc}
                      </Text>
                    </View>
                    <LucideIcon name="chevron-right" size={16} color={COLORS.subtle} strokeWidth={2.4} />
                  </View>
                </BlurView>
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
  const badge = onlineCount > 0 ? `${onlineCount} online` : null;

  return (
    <Animated.View
      entering={FadeInDown.delay(delay).springify().damping(16)}
      style={[
        { width: TILE_WIDTH },
        {
          shadowColor: tile.accent,
          shadowOpacity: 0.22,
          shadowRadius: 16,
          shadowOffset: { width: 0, height: 10 },
          elevation: 4,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tile.title}
        accessibilityHint={tile.desc}
        onPress={() => openHref(tile.href)}
        style={({ pressed }) => [
          styles.featureCard,
          { width: TILE_WIDTH, backgroundColor: tokens.tileFilm },
          pressed && styles.pressedTile,
        ]}
      >
        <BlurView
          intensity={GLASS_LEVELS.medium.blurIntensity}
          tint={GLASS.tint}
          experimentalBlurMethod={BLUR_METHOD}
          style={[styles.featureGlass, { backgroundColor: tokens.tileFilm, borderColor: tokens.tileBorder }]}
        >
          <LinearGradient
            pointerEvents="none"
            colors={tokens.tileGloss}
            start={{ x: 0, y: 0 }}
            end={{ x: 0.85, y: 0.85 }}
            style={StyleSheet.absoluteFill}
          />
          <SoftGlow color={tile.accent} size={128} peak={0.34} style={styles.featureGlow} />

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
                <View pointerEvents="none" style={styles.iconSheen} />
                <LucideIcon name={tile.icon} size={21} color={COLORS.text} strokeWidth={2.05} />
              </View>
              <View style={styles.featureText}>
                <View style={styles.featureTitleRow}>
                  <Text style={styles.featureLabel}>{tile.title}</Text>
                  {badge ? (
                    <View style={styles.featureBadge}>
                      <PulseDot color={COLORS.success} size={6} />
                      <Text style={styles.featureBadgeText}>{badge}</Text>
                    </View>
                  ) : null}
                </View>
                <Text style={styles.featureDesc}>{tile.desc}</Text>
              </View>
            </View>
            <View style={styles.featureAction}>
              <View style={styles.chevronCircle}>
                <LucideIcon name="chevron-right" size={15} color={COLORS.subtle} strokeWidth={2.5} />
              </View>
            </View>
          </View>
        </BlurView>
      </Pressable>
    </Animated.View>
  );
}

function PulseDot({ color, size }: { color: string; size: number }) {
  const opacity = useSharedValue(1);
  useEffect(() => {
    opacity.value = withRepeat(withTiming(0.35, { duration: 900, easing: Easing.inOut(Easing.ease) }), -1, true);
  }, [opacity]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return (
    <Animated.View
      style={[{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }, style]}
    />
  );
}

function SpinIcon() {
  const turn = useSharedValue(0);
  useEffect(() => {
    turn.value = withRepeat(withTiming(1, { duration: 800, easing: Easing.linear }), -1, false);
  }, [turn]);
  const style = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.value * 360}deg` }] }));
  return (
    <Animated.View style={style}>
      <LucideIcon name="loader-2" size={13} color={ON_DARK} />
    </Animated.View>
  );
}

function VerifiedSeal() {
  const gid = `discoverSeal${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <View accessibilityRole="image" accessibilityLabel="Verified by Whisper Officials" style={stylesSeal}>
      <Svg width={15} height={15} viewBox="0 0 24 24">
        <Defs>
          <SvgLinearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor="#c084fc" />
            <Stop offset="0.55" stopColor="#8b5cf6" />
            <Stop offset="1" stopColor="#6d28d9" />
          </SvgLinearGradient>
        </Defs>
        <Path d={SEAL_PATH} fill={`url(#${gid})`} />
        <Path
          d="M7.6 12.5 10.7 15.6 16.6 9"
          fill="none"
          stroke="#ffffff"
          strokeWidth={2.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    </View>
  );
}

const stylesSeal = { width: 15, height: 15, flexShrink: 0 } as const;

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
    exploreGlow: {
      borderRadius: 999,
      ...glow(COLORS.purple, 11, 0.55),
    },
    exploreBadge: {
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 4,
      overflow: "hidden",
    },
    exploreBadgeSm: { paddingHorizontal: 14, paddingVertical: 6 },
    exploreHighlight: {
      position: "absolute",
      top: 0,
      left: 8,
      right: 8,
      height: 1,
      backgroundColor: "rgba(255,255,255,0.25)",
    },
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
    },
    featureGlow: { position: "absolute", right: -40, top: -56 },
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
    iconSheen: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      height: 1,
      backgroundColor: tokens.dark ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.7)",
    },
    featureText: { flex: 1, minWidth: 0, paddingTop: 2 },
    featureTitleRow: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
    featureLabel: { color: COLORS.text, fontSize: 15, fontWeight: "700", letterSpacing: -0.15 },
    featureDesc: { color: COLORS.muted, fontSize: 12.5, lineHeight: 17.5, fontWeight: "500", marginTop: 4 },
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
      ...glow(COLORS.purple, 8, 0.35),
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
      ...glow(COLORS.purple, 10, 0.35),
    },
    railEmptyBtnText: { color: ON_DARK, fontSize: 12, fontWeight: "700" },

    skeletonAvatar: { width: 64, height: 64, borderRadius: 32, backgroundColor: tokens.fill2 },
    skeletonName: { width: 96, height: 12, borderRadius: 6, backgroundColor: tokens.fill2 },
    skeletonMeta: { width: 56, height: 12, borderRadius: 999, backgroundColor: tokens.fill2 },
    skeletonButton: { width: "100%", height: 32, borderRadius: 10, backgroundColor: tokens.fill2, marginTop: 4 },

    supportGrid: { gap: RAIL_GAP, paddingHorizontal: PAGE_INSET },
    supportRow: { flexDirection: "row", gap: RAIL_GAP },
    supportCard: {
      flex: 1,
      minWidth: 0,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: tokens.hairline,
      backgroundColor: tokens.fill1,
      padding: 16,
      gap: 12,
      alignItems: "flex-start",
    },
    supportCardPressed: { backgroundColor: tokens.fill2 },
    supportIcon: {
      width: 44,
      height: 44,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
    },
    supportIconSm: { width: 48, height: 48, borderRadius: 13 },
    supportLabel: { color: COLORS.text, fontSize: 13, fontWeight: "700", letterSpacing: -0.13 },
    supportLabelSm: { fontSize: 14, flex: 1 },

    legalList: { alignItems: "stretch", paddingHorizontal: PAGE_INSET, gap: 10 },
    legalListRow: { flexDirection: "row", flexWrap: "wrap" },
    legalRow: { borderRadius: 18, alignSelf: "stretch" },
    legalRowFull: { alignSelf: "stretch" },
    legalGlass: { borderRadius: 18, borderWidth: 1, overflow: "hidden" },
    legalInner: { flexDirection: "row", alignItems: "center", gap: 12, padding: 16 },
    legalIcon: {
      width: 40,
      height: 40,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
    },
    legalText: { flex: 1, minWidth: 0 },
    legalLabel: { color: COLORS.text, fontSize: 14, fontWeight: "700" },
    legalDesc: { color: COLORS.subtle, fontSize: 12, marginTop: 1 },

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
