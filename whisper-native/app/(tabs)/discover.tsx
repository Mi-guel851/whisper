import Ionicons from "@expo/vector-icons/Ionicons";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import Animated, { FadeInDown } from "react-native-reanimated";

import { Avatar } from "@/components/Avatar";
import { Screen } from "@/components/Screen";
import { WhispersAi } from "@/components/WhispersAi";
import { DiscoverAmbient } from "@/components/discover/DiscoverAmbient";
import { SoftGlow } from "@/components/discover/SoftGlow";
import { BLUR_METHOD } from "@/lib/blur";
import { vibrate } from "@/lib/haptics";
import { useAnonNames } from "@/lib/identity";
import {
  fetchFriendRows,
  findMatchCandidates,
  sendFriendRequest,
  type MatchCandidate,
} from "@/lib/friends";
import { presenceManager } from "@/lib/presence";
import { useSession } from "@/lib/session";
import { useToast } from "@/lib/toast";
import { COLORS, FILLS, GLASS, GLASS_LEVELS, TAB_BAR_SPACE, glow, useStyles } from "@/lib/theme";

/**
 * DISCOVER — the native port of the web app's `/discover` hub
 * (`app/discover/page.tsx`), rebuilt against that page's *material*, not just
 * its copy.
 *
 * WHAT THE WEB PAGE IS, TOP TO BOTTOM
 *
 *   1. Header — serif-italic "Discover" + the gradient EXPLORE pill (a badge,
 *      not a control) + "Your world, expanded." + the live "N friends online
 *      now" pill fed by the presence roster.
 *   2. Featured tiles — Friends, Whisper Games, Public Feed. A horizontal snap
 *      rail of `.glass-elevated` panes (`w-[244px] min-h-[118px]
 *      rounded-[20px] p-4`): each one a 44pt tinted icon case, a title with an
 *      optional live badge, a description, an accent bloom in its top-right
 *      corner, and a 32pt chevron disc bottom-right.
 *   3. People You May Know — `find_match_candidates`, rendered as 150pt
 *      `--fill-1` cards with a three-stop gradient avatar ring, the suggested
 *      line, and the gradient "+ Add" button (real `sendFriendRequest`).
 *   4. Support — a 2-column (4-column from 720pt) grid of `--fill-1` cards:
 *      44pt tinted icon case, label, chevron.
 *   5. Legal — `.glass-subtle` rows: 40pt tinted icon case, label + descriptor,
 *      chevron.
 *   6. The Whisper footer mark.
 *
 * WHAT THIS PASS ADDS
 *
 * The content was already here; the *surfaces* were not. Three materials are
 * read straight off the web stylesheet and applied to every block:
 *
 *   `.glass-elevated` → the featured tiles. A `BlurView` at the medium glass
 *       level, the `--theme-glass-strong` film, the 155deg white gloss, the
 *       glass hairline, the accent-tinted cast shadow, and a `SoftGlow` bloom —
 *       six ingredients, because a tile has to read as a pane of glass floating
 *       over the page rather than as a darker rectangle.
 *   `--fill-1` cards → the People rail and the Support grid. These are *not*
 *       glass on the web (no `backdrop-filter`), so they are not glass here
 *       either: a translucent fill, a hairline, a whisper of gloss, and the
 *       accent-tinted icon cases do the separating.
 *   `.glass-subtle` → the legal rows, at the subtle glass level.
 *
 * Every icon on the page sits in a rounded-square case with a tinted
 * translucent background and a top sheen — the web's `<span className="grid
 * h-11 w-11 place-items-center rounded-[13px]">` treatment, applied to all
 * three featured tiles, all four support cards and both legal rows, so no
 * glyph is ever left naked on the background.
 *
 * NOTHING HERE IS INVENTED: every destination is the native screen the web
 * page's own `href` points at (`/friends?tab=friends`, `/games`, the feed tab,
 * `/feedback`, `/support` ← `/contact-support`, `/help` ← `/help-center`,
 * `/legal?slug=guidelines` ← `/community-guidelines`, `/legal?slug=privacy` ←
 * `/privacy`, `/legal?slug=terms` ← `/terms`, `/friends?tab=discover` for
 * "See all"), and every data path — presence for the online count, the match
 * scan for the rail, the rate-limited request behind Add — is the one that was
 * already wired.
 */

type FeatureTile = {
  href: string;
  label: string;
  desc: string;
  icon: keyof typeof Ionicons.glyphMap;
  /** The tile's fixed brand accent — hex, so it can seed both an `rgba()` tint
      and a `SoftGlow` radial. Decorative brand art on purpose: the web keeps
      these three gradients fixed in both themes. */
  accent: string;
  delay: number;
};

type SupportCard = {
  href: string;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  tint: string;
  delay: number;
};

type LegalRow = {
  href: string;
  label: string;
  desc: string;
  icon: keyof typeof Ionicons.glyphMap;
  tint: string;
};

/* The page's numbers, all of them the web page's own: `px-4` (16, kept at the
   app's 18pt rhythm), `gap-3` (12), `w-[244px]`, `w-[150px]`, `min-h-[118px]`,
   `sm:min-h-[140px]`. */
const PAGE_INSET = 16;
const RAIL_GAP = 12;
const TILE_WIDTH = 244;
const PERSON_WIDTH = 150;
const TILE_MIN_HEIGHT = 118;
const SUPPORT_MIN_HEIGHT = 140;
const RAIL_COUNT = 8;
/** Web: `lg:grid-cols-4`; two columns below it. */
const SUPPORT_WIDE_BREAKPOINT = 720;

/* The three featured tiles, card for card the web's `HERO_TILES`: same hrefs,
   same copy, same fixed accents (`rgba(139,92,246,.45)`, `rgba(34,211,238,.4)`,
   `rgba(236,72,153,.4)`). */
const HERO_TILES: FeatureTile[] = [
  {
    href: "/friends?tab=friends",
    label: "Friends",
    desc: "Connect, chat and discover new people.",
    icon: "people-outline",
    accent: "#8B5CF6",
    delay: 0,
  },
  {
    href: "/games",
    label: "Whisper Games",
    desc: "Play, have fun and win rewards.",
    icon: "game-controller-outline",
    accent: "#22D3EE",
    delay: 60,
  },
  {
    href: "/(tabs)/feed",
    label: "Public Feed",
    desc: "Whispers from across Whisper.",
    icon: "newspaper-outline",
    accent: "#EC4899",
    delay: 120,
  },
];

/* Web `SUPPORT_CARDS` — the same four rows and the same four tints. */
const SUPPORT_CARDS: SupportCard[] = [
  { href: "/feedback", label: "Feedback", icon: "chatbubble-ellipses-outline", tint: "#f59e0b", delay: 30 },
  { href: "/support", label: "Support", icon: "headset-outline", tint: "#38bdf8", delay: 60 },
  { href: "/help", label: "Help Center", icon: "help-circle-outline", tint: "#a855f7", delay: 90 },
  { href: "/legal?slug=guidelines", label: "Guidelines", icon: "shield-checkmark-outline", tint: "#10b981", delay: 120 },
];

/* Web `LEGAL_ROWS`. */
const LEGAL_ROWS: LegalRow[] = [
  { href: "/legal?slug=privacy", label: "Privacy Policy", desc: "How your data is handled", icon: "lock-closed-outline", tint: "#a855f7" },
  { href: "/legal?slug=terms", label: "Terms of Service", desc: "Read the app terms", icon: "document-text-outline", tint: "#38bdf8" },
];

/* The primary action gradient: the EXPLORE pill and every "+ Add" button ride
   cyan → violet, glowing — the accent ramp visible in the reference phone. */
/* The reference CTA reads cyan at the leading edge and resolves into Whisper
   violet. Keeping this shared makes the Explore badge and every Add action
   feel like part of the same navigation language. */
const CTA_GRADIENT = ["#22D3EE", "#8B5CF6"] as const;

/**
 * THE PAGE'S THREE MATERIALS, resolved from the active theme.
 *
 * One function, so the component (which needs colour arrays for
 * `LinearGradient`) and the stylesheet (which needs flat values) can never
 * drift apart, and so the light theme gets its own readings instead of dark
 * glass carried over — the split `--theme-glass*` and `--fill-*` already
 * perform in `globals.css`.
 */
function materials() {
  const isDark = GLASS.tint === "dark";
  return {
    isDark,
    /* `.glass-elevated` — `--theme-glass-strong` + `--theme-glass-border`. */
    tile: isDark
      ? { film: "rgba(17,17,24,0.84)", border: "rgba(255,255,255,0.14)" }
      : { film: "rgba(255,255,255,0.87)", border: "rgba(22,23,44,0.11)" },
    /* The 155deg white gloss laid over that film. */
    tileGloss: (isDark
      ? ["rgba(255,255,255,0.13)", "rgba(255,255,255,0.02)"]
      : ["rgba(255,255,255,0.95)", "rgba(255,255,255,0.32)"]) as [string, string],
    /* `--fill-1` + `--hairline` — the People rail and the Support grid. */
    cardFill: isDark ? "rgba(255,255,255,0.035)" : "rgba(22,23,44,0.04)",
    cardBorder: isDark ? "rgba(255,255,255,0.12)" : "rgba(22,23,44,0.1)",
    cardGloss: (isDark
      ? ["rgba(255,255,255,0.07)", "rgba(255,255,255,0.005)"]
      : ["rgba(255,255,255,0.9)", "rgba(255,255,255,0.35)"]) as [string, string],
    /* `.glass-subtle` — the glass film at 72% plus the sheen glaze. */
    rowFill: isDark ? "rgba(15,15,21,0.58)" : "rgba(255,255,255,0.68)",
    rowBorder: isDark ? "rgba(255,255,255,0.1)" : "rgba(22,23,44,0.09)",
    rowGloss: (isDark
      ? ["rgba(255,255,255,0.09)", "rgba(255,255,255,0)"]
      : ["rgba(255,255,255,0.9)", "rgba(255,255,255,0.2)"]) as [string, string],
  };
}

/** Where a `?a=b` href actually goes, query string and all. */
function open(href: string, fallback?: () => void) {
  const [pathname, query] = href.split("?");
  const params: Record<string, string> = {};
  for (const pair of new URLSearchParams(query || "")) {
    params[pair[0]] = pair[1];
  }
  try {
    router.push({ pathname: pathname as never, params });
  } catch {
    fallback?.();
  }
}

export default function Discover() {
  const styles = useStyles(makeStyles);
  const material = materials();
  const { width } = useWindowDimensions();
  const { showToast } = useToast();
  const { userId } = useSession();

  const [people, setPeople] = useState<MatchCandidate[]>([]);
  const [railLoading, setRailLoading] = useState(true);
  const [railError, setRailError] = useState(false);
  const [requested, setRequested] = useState<Set<string>>(new Set());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [onlineFriends, setOnlineFriends] = useState(0);
  const mounted = useRef(true);
  const friendsRef = useRef<{ friend_id: string }[]>([]);

  /* The Support grid: two columns on a phone, four from 720pt — measured rather
     than percentage-based, so a card can never overlap its neighbour or run
     off the right edge. */
  const supportColumns = width >= SUPPORT_WIDE_BREAKPOINT ? 4 : 2;
  const supportCellWidth = (width - PAGE_INSET * 2 - RAIL_GAP * (supportColumns - 1)) / supportColumns;

  /* The ring the web paints around every face in the rail:
     `linear-gradient(135deg, --theme-accent-from, --theme-accent-purple,
     --theme-accent-pink)` — cyan → violet → pink, read from the palette so the
     light theme's ring is its own. */
  const ringColors: [string, string, string] = [COLORS.cyan, COLORS.purple, COLORS.pink];

  useFocusEffect(
    useCallback(() => {
      mounted.current = true;
      setRailLoading(true);
      setRailError(false);

      async function loadRail() {
        if (!userId) {
          setRailLoading(false);
          return;
        }
        const { candidates, error } = await findMatchCandidates(0);
        if (!mounted.current) return;
        if (error) {
          setRailError(true);
          setRailLoading(false);
          return;
        }
        setPeople(candidates.filter((c) => c.profile_id !== userId).slice(0, RAIL_COUNT));
        setRailLoading(false);
      }

      async function loadOnline() {
        if (!userId) return;
        const friends = await fetchFriendRows(userId);
        if (!mounted.current) return;
        friendsRef.current = friends;
        const online = new Set(presenceManager.currentIds());
        setOnlineFriends(countOnline(friends, online));
        void presenceManager.connect(userId);
      }

      const unsubscribe = presenceManager.subscribe((users) => {
        const online = new Set(users.map((u) => u.id));
        setOnlineFriends(countOnline(friendsRef.current, online));
      });
      void loadRail();
      void loadOnline();
      return () => {
        mounted.current = false;
        unsubscribe();
      };
    }, [userId])
  );

  const railIds = people.map((p) => p.profile_id);
  const names = useAnonNames(railIds);

  const addPerson = async (personId: string) => {
    if (busyId || requested.has(personId)) return;
    vibrate("tap");
    setBusyId(personId);
    const result = await sendFriendRequest(userId ?? "", personId);
    setBusyId(null);
    if (result.ok) {
      setRequested((cur) => new Set(cur).add(personId));
      showToast("Request sent", { variant: "success" });
    } else if (result.rateLimited) {
      showToast("Slow down — you're sending friend requests too quickly.", { variant: "warning" });
    } else {
      showToast(result.error ?? "Couldn't send that request.", { variant: "error" });
    }
  };

  return (
    <Screen edges={["top", "left", "right"]} padded={false} ambient={<DiscoverAmbient />}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/* ── HEADER ─────────────────────────────────────────────── */}
        <View style={styles.header}>
          <View style={styles.titleRow}>
            <Text style={styles.title}>Discover</Text>
            {/* The web renders this as a `<span>` — a badge, not a control — so
                it stays a View here too. Nothing navigates from it. */}
            <View style={styles.exploreGlow}>
              <LinearGradient
                colors={CTA_GRADIENT}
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
            <View style={styles.onlinePill}>
              <View style={styles.onlineDot} />
              <Text style={styles.onlineText}>
                {onlineFriends} friend{onlineFriends === 1 ? "" : "s"} online now
              </Text>
            </View>
          ) : null}
        </View>

        {/* ── FEATURED TILES ───────────────────────────────────────
            The web's snap rail, taken full bleed (the rail is not inside a
            padded container) so the next tile is always half-visible at the
            right edge, which is what tells a thumb the row scrolls. */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.featureRail}
          style={styles.featureRailClip}
          snapToInterval={TILE_WIDTH + RAIL_GAP}
          decelerationRate="fast"
        >
          {HERO_TILES.map((tile) => {
            /* The web puts a live presence badge on the Friends tile only, and
               only when the roster actually has someone in it. */
            const liveBadge =
              tile.href.startsWith("/friends") && onlineFriends > 0
                ? `${onlineFriends} online`
                : null;
            return (
              <Animated.View
                key={tile.label}
                entering={FadeInDown.delay(tile.delay).springify().damping(16)}
                style={styles.featureItem}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={tile.label}
                  accessibilityHint={tile.desc}
                  onPress={() => open(tile.href)}
                  style={({ pressed }) => [
                    styles.featureCard,
                    /* The tile's sheen and hairline provide the lift. Avoid a
                       platform elevation cast here: Android otherwise paints a
                       black rectangle beneath this actionable glass tile. */
                    pressed && styles.pressed,
                  ]}
                >
                  <BlurView
                    intensity={GLASS_LEVELS.medium.blurIntensity}
                    tint={GLASS.tint}
                    experimentalBlurMethod={BLUR_METHOD}
                    style={[
                      styles.featureGlass,
                      { backgroundColor: material.tile.film, borderColor: material.tile.border },
                    ]}
                  >
                    {/* `.glass-elevated`'s 155deg sheen — light catching the
                        leading edge of the pane. */}
                    <LinearGradient
                      pointerEvents="none"
                      colors={[withAlpha(tile.accent, 0.12), "transparent"]}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 0.9, y: 0.9 }}
                      style={StyleSheet.absoluteFill}
                    />
                    <LinearGradient
                      pointerEvents="none"
                      colors={material.tileGloss}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 0.85, y: 0.85 }}
                      style={StyleSheet.absoluteFill}
                    />
                    {/* The web's `-right-10 -top-14 blur-3xl` accent pool. */}
                    <SoftGlow color={tile.accent} size={170} peak={0.34} style={styles.featureGlow} />

                    <View style={styles.featureBody}>
                      <View
                        style={[
                          styles.featureIcon,
                          {
                            backgroundColor: withAlpha(tile.accent, 0.32),
                            borderColor: withAlpha(tile.accent, 0.3),
                          },
                        ]}
                      >
                        <View pointerEvents="none" style={styles.iconSheen} />
                        <Ionicons name={tile.icon} size={21} color={material.isDark ? "#FFFFFF" : COLORS.text} />
                      </View>
                      <View style={styles.featureText}>
                        <View style={styles.featureTitleRow}>
                          <Text style={styles.featureLabel}>{tile.label}</Text>
                          {liveBadge ? (
                            <View style={styles.featureBadge}>
                              <View style={styles.featureBadgeDot} />
                              <Text style={styles.featureBadgeText}>{liveBadge}</Text>
                            </View>
                          ) : null}
                        </View>
                        <Text style={styles.featureDesc} numberOfLines={3}>
                          {tile.desc}
                        </Text>
                      </View>
                      {/* The web's `mt-auto ml-2`: the chevron disc rides the
                          bottom of the tile however many lines the description
                          runs to. */}
                      <View style={styles.featureAction}>
                        <View style={styles.chevronCircle}>
                          <Ionicons name="chevron-forward" size={15} color={COLORS.muted} />
                        </View>
                      </View>
                    </View>
                  </BlurView>
                </Pressable>
              </Animated.View>
            );
          })}
        </ScrollView>

        {/* ── PEOPLE YOU MAY KNOW ────────────────────────────────── */}
        <View style={styles.section}>
          <View style={styles.sectionHead}>
            <View style={styles.sectionTitleRow}>
              <BlurView intensity={GLASS_LEVELS.subtle.blurIntensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={styles.sectionIconCase}>
                <Ionicons name="people-outline" size={14} color={COLORS.muted} />
              </BlurView>
              <Text style={styles.sectionTitle}>PEOPLE YOU MAY KNOW</Text>
            </View>
            <Pressable
              accessibilityRole="link"
              accessibilityLabel="See all suggested people"
              hitSlop={10}
              onPress={() => open("/friends?tab=discover")}
              style={({ pressed }) => [styles.seeAll, pressed && styles.pressed]}
            >
              <BlurView
                intensity={GLASS_LEVELS.subtle.blurIntensity}
                tint={GLASS.tint}
                experimentalBlurMethod={BLUR_METHOD}
                style={styles.seeAllGlass}
              />
              <Text style={styles.seeAllText}>See all</Text>
              <Ionicons name="arrow-forward" size={13} color={COLORS.purple} />
            </Pressable>
          </View>

          {railLoading ? (
            <ScrollView
              horizontal
              nestedScrollEnabled
              removeClippedSubviews={false}
              showsHorizontalScrollIndicator={false}
              style={styles.personRailViewport}
              contentContainerStyle={[styles.personRail, styles.personRailContent]}
            >
              {Array.from({ length: 4 }).map((_, index) => (
                <View key={index} style={styles.personCard}>
                  <View style={[styles.skeleton, styles.skeletonAvatar]} />
                  <View style={[styles.skeleton, styles.skeletonName]} />
                  <View style={[styles.skeleton, styles.skeletonMeta]} />
                  <View style={[styles.skeleton, styles.skeletonButton]} />
                </View>
              ))}
            </ScrollView>
          ) : people.length === 0 ? (
            <View style={styles.railEmpty}>
              <BlurView
                intensity={GLASS_LEVELS.subtle.blurIntensity}
                tint={GLASS.tint}
                experimentalBlurMethod={BLUR_METHOD}
                style={styles.railEmptyGlass}
              />
              <BlurView intensity={GLASS_LEVELS.subtle.blurIntensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={styles.railEmptyIconCase}>
                <Ionicons name="people-outline" size={20} color={COLORS.muted} />
              </BlurView>
              <Text style={styles.railEmptyTitle}>
                {railError ? "People could not be loaded" : "Your next friend is out there"}
              </Text>
              <Text style={styles.railEmptyBody}>
                Run a private match scan in the friends hub to find people near you.
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => open("/friends?tab=discover")}
                style={({ pressed }) => [styles.railEmptyBtn, pressed && styles.pressed]}
              >
                <LinearGradient
                  colors={CTA_GRADIENT}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={StyleSheet.absoluteFill}
                />
                <Text style={styles.railEmptyBtnText}>Find a match</Text>
                <Ionicons name="arrow-forward" size={13} color={COLORS.contrast} />
              </Pressable>
            </View>
          ) : (
            <ScrollView
              horizontal
              nestedScrollEnabled
              removeClippedSubviews={false}
              showsHorizontalScrollIndicator={false}
              style={styles.personRailViewport}
              contentContainerStyle={[styles.personRail, styles.personRailContent]}
            >
              {people.map((person, idx) => {
                const sent = requested.has(person.profile_id);
                const busy = busyId === person.profile_id;
                return (
                  <Animated.View
                    key={person.profile_id}
                    entering={FadeInDown.delay(idx * 40).springify().damping(16)}
                    style={styles.personItem}
                  >
                    <View style={styles.personCard}>
                      <BlurView
                        intensity={GLASS_LEVELS.subtle.blurIntensity}
                        tint={GLASS.tint}
                        experimentalBlurMethod={BLUR_METHOD}
                        style={[
                          styles.personGlass,
                          { backgroundColor: material.cardFill, borderColor: material.cardBorder },
                        ]}
                      >
                        <LinearGradient
                          pointerEvents="none"
                          colors={material.cardGloss}
                          start={{ x: 0, y: 0 }}
                          end={{ x: 0.9, y: 0.9 }}
                          style={StyleSheet.absoluteFill}
                        />
                        {/* Profile content is its own target. Keeping the Add
                            control outside this Pressable prevents a friend
                            request tap from also opening the profile. */}
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Open ${names[idx] ?? "profile"}`}
                          style={({ pressed }) => [styles.personPress, pressed && styles.pressed]}
                          onPress={() =>
                            router.push({ pathname: "/u", params: { userId: person.profile_id } })
                          }
                        >
                          {/* The face: the web's gradient ring (cyan → violet →
                              pink) around a 64pt rendered avatar, with a 2pt gap in
                              the page colour between ring and picture. */}
                          <View style={styles.personAvatarWrap}>
                            <LinearGradient
                              colors={ringColors}
                              start={{ x: 0, y: 0 }}
                              end={{ x: 1, y: 1 }}
                              style={styles.personRing}
                            >
                              <Avatar authorId={person.profile_id} size={64} ring={false} />
                            </LinearGradient>
                            {person.active_recent ? <View style={styles.personOnline} /> : null}
                          </View>
                          <Text style={styles.personName} numberOfLines={1}>
                            {names[idx] ?? "Someone"}
                          </Text>
                          <Text style={styles.personMeta} numberOfLines={1}>
                            Suggested for you
                          </Text>
                        </Pressable>

                        {/* The gradient CTA is a complete, contained target —
                            never a naked label on the card surface. */}
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={
                            sent ? "Request sent" : `Add ${names[idx] ?? "them"} as a friend`
                          }
                          disabled={sent || busy}
                          hitSlop={6}
                          onPress={() => void addPerson(person.profile_id)}
                          style={[styles.addBtn, sent && styles.addBtnSent]}
                        >
                          {!sent && !busy ? (
                            <LinearGradient
                              colors={CTA_GRADIENT}
                              start={{ x: 0, y: 0 }}
                              end={{ x: 1, y: 0 }}
                              style={StyleSheet.absoluteFill}
                            />
                          ) : null}
                          {busy ? (
                            <ActivityIndicator size="small" color={COLORS.contrast} />
                          ) : sent ? (
                            <Ionicons name="checkmark" size={13} color={COLORS.success} />
                          ) : (
                            <Ionicons name="person-add-outline" size={13} color={COLORS.contrast} />
                          )}
                          <Text style={[styles.addBtnText, sent && styles.addBtnTextSent]}>
                            {sent ? "Requested" : busy ? "Sending" : "+ Add"}
                          </Text>
                        </Pressable>
                      </BlurView>
                    </View>
                  </Animated.View>
                );
              })}
            </ScrollView>
          )}
        </View>

        {/* ── SUPPORT ────────────────────────────────────────────── */}
        <View style={styles.section}>
          <View style={styles.sectionHead}>
            <View style={styles.sectionTitleRow}>
              <BlurView intensity={GLASS_LEVELS.subtle.blurIntensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={styles.sectionIconCase}>
                <Ionicons name="headset-outline" size={14} color={COLORS.muted} />
              </BlurView>
              <Text style={styles.sectionTitle}>SUPPORT</Text>
            </View>
          </View>
          <View style={styles.supportGrid}>
            {SUPPORT_CARDS.map((card) => (
              <Animated.View
                key={card.label}
                entering={FadeInDown.delay(card.delay).springify().damping(16)}
                style={{ width: supportCellWidth }}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={card.label}
                  onPress={() => open(card.href)}
                  style={({ pressed }) => [styles.supportCard, pressed && styles.pressed]}
                >
                  <BlurView
                    intensity={GLASS_LEVELS.subtle.blurIntensity}
                    tint={GLASS.tint}
                    experimentalBlurMethod={BLUR_METHOD}
                    style={[
                      styles.supportGlass,
                      { backgroundColor: material.cardFill, borderColor: material.cardBorder },
                    ]}
                  />
                  <LinearGradient
                    pointerEvents="none"
                    colors={material.cardGloss}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 0.9, y: 0.9 }}
                    style={StyleSheet.absoluteFill}
                  />
                  <View
                    style={[
                      styles.supportIcon,
                      {
                        backgroundColor: withAlpha(card.tint, 0.13),
                        borderColor: withAlpha(card.tint, 0.22),
                      },
                    ]}
                  >
                    <View pointerEvents="none" style={styles.iconSheen} />
                    <Ionicons name={card.icon} size={20} color={card.tint} />
                  </View>
                  <Text style={styles.supportLabel} numberOfLines={2}>
                    {card.label}
                  </Text>
                  {/* Beneath the label, not across the card: the web's support
                      card is a column (`flex-col items-start`) and the chevron
                      is its last row, so the arrow can never drift away from
                      the label it belongs to. */}
                  <Ionicons name="chevron-forward" size={15} color={COLORS.subtle} />
                </Pressable>
              </Animated.View>
            ))}
          </View>
        </View>

        {/* ── LEGAL ──────────────────────────────────────────────── */}
        <View style={styles.section}>
          <View style={styles.sectionHead}>
            <View style={styles.sectionTitleRow}>
              <BlurView intensity={GLASS_LEVELS.subtle.blurIntensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={styles.sectionIconCase}>
                <Ionicons name="lock-closed-outline" size={14} color={COLORS.muted} />
              </BlurView>
              <Text style={styles.sectionTitle}>LEGAL</Text>
            </View>
          </View>
          <View style={styles.legalList}>
            {LEGAL_ROWS.map((row) => (
              <Pressable
                key={row.label}
                accessibilityRole="button"
                accessibilityLabel={row.label}
                onPress={() => open(row.href)}
                style={({ pressed }) => [styles.legalRow, pressed && styles.pressed]}
              >
                {/* `.glass-subtle`: one blur per row at the subtle level — the
                    web gives these rows a 12px backdrop filter, so they get the
                    real thing too. Only two rows use it, which is the cost
                    budget the notes in `globals.css` ask for. */}
                <BlurView
                  intensity={GLASS_LEVELS.subtle.blurIntensity}
                  tint={GLASS.tint}
                  experimentalBlurMethod={BLUR_METHOD}
                  style={[
                    styles.legalGlass,
                    { backgroundColor: material.rowFill, borderColor: material.rowBorder },
                  ]}
                >
                  <LinearGradient
                    pointerEvents="none"
                    colors={material.rowGloss}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 0.85, y: 0.85 }}
                    style={StyleSheet.absoluteFill}
                  />
                  <View style={styles.legalInner}>
                    <View
                      style={[
                        styles.legalIcon,
                        {
                          backgroundColor: withAlpha(row.tint, 0.13),
                          borderColor: withAlpha(row.tint, 0.22),
                        },
                      ]}
                    >
                      <View pointerEvents="none" style={styles.iconSheen} />
                      <Ionicons name={row.icon} size={18} color={row.tint} />
                    </View>
                    <View style={styles.legalText}>
                      <Text style={styles.legalLabel} numberOfLines={1}>
                        {row.label}
                      </Text>
                      <Text style={styles.legalDesc} numberOfLines={1}>
                        {row.desc}
                      </Text>
                    </View>
                    <Ionicons name="chevron-forward" size={16} color={COLORS.subtle} />
                  </View>
                </BlurView>
              </Pressable>
            ))}
          </View>
        </View>

        {/* ── FOOTER MARK ────────────────────────────────────────── */}
        <View style={styles.footer}>
          <LinearGradient
            colors={["rgba(255,255,255,0)", COLORS.subtle]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={styles.footerLine}
          />
          <Text style={styles.footerText}>WHISPER</Text>
          <LinearGradient
            colors={[COLORS.subtle, "rgba(255,255,255,0)"]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={styles.footerLine}
          />
        </View>
      </ScrollView>

      {/* The corner sparkle launcher the web parks bottom-right. */}
      <WhispersAi bottomOffset={TAB_BAR_SPACE + 16} />
    </Screen>
  );
}

/** hex → rgba() without a colour library. */
function withAlpha(hex: string, alpha: number): string {
  const value = hex.replace("#", "");
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

/** How many of my friends are in the presence list. */
function countOnline(friends: { friend_id: string }[], online: Set<string>): number {
  let count = 0;
  for (const row of friends) if (online.has(row.friend_id)) count += 1;
  return count;
}

const makeStyles = () => {
  const material = materials();

  return StyleSheet.create({
    /* Top padding, a 30pt rhythm between blocks (the web's `mt-8`/`mt-10`
       steps), and room at the bottom for the floating tab bar (100pt) plus the
       page's own sign-off — so nothing, the footer included, ever lands under
       the navigation. */
    scroll: { paddingTop: 24, paddingBottom: TAB_BAR_SPACE + 32, gap: 30 },

    /* ── header ─────────────────────────────────────────────────── */
    header: { paddingHorizontal: PAGE_INSET },
    titleRow: { flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" },
    title: {
      color: COLORS.text,
      fontSize: 40,
      lineHeight: 46,
      fontWeight: "900",
      letterSpacing: -1,
      fontStyle: "italic",
      fontFamily: Platform.select({ ios: "Georgia", android: "serif", default: "Georgia" }),
    },
    /* `0 0 22px <accent-purple at 55%>` — the pill's own bloom. */
    exploreGlow: { borderRadius: 999, ...glow(COLORS.purple, 14, 0.5) },
    exploreBadge: {
      borderRadius: 999,
      paddingHorizontal: 13,
      paddingVertical: 6,
      overflow: "hidden",
    },
    /* `inset 0 1px 0 rgba(255,255,255,0.25)` on the pill. */
    exploreHighlight: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      height: 1,
      backgroundColor: GLASS.buttonSecondary.bg,
    },
    exploreText: { color: COLORS.text, fontSize: 10, fontWeight: "900", letterSpacing: 1.5 },
    subtitle: {
      color: COLORS.muted,
      fontSize: 16,
      fontWeight: "500",
      letterSpacing: -0.15,
      marginTop: 10,
    },
    onlinePill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      alignSelf: "flex-start",
      borderRadius: 999,
      borderWidth: 1,
      borderColor: "rgba(34,197,94,0.25)",
      backgroundColor: "rgba(34,197,94,0.12)",
      paddingHorizontal: 10,
      paddingVertical: 5,
      marginTop: 12,
    },
    onlineDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: COLORS.success },
    onlineText: { color: COLORS.success, fontSize: 11, fontWeight: "700" },

    /* ── featured tiles ─────────────────────────────────────────── */
    /* `flexGrow: 0` keeps the rail from claiming a share of the page column's
       height: it takes exactly the height of its tiles. */
    featureRailClip: { flexGrow: 0 },
    /* The web rail is `-mx-4 px-4`: it starts at the viewport edge while the
       rest of the page keeps its 18pt reading inset. This edge-to-edge start is
       part of the screenshot's rhythm and leaves the next pane peeking in. */
    featureRail: {
      flexDirection: "row",
      alignItems: "stretch",
      gap: RAIL_GAP,
      paddingHorizontal: PAGE_INSET,
      paddingVertical: 8,
    },
    featureItem: { width: TILE_WIDTH, flexShrink: 0 },
    featureCard: {
      width: TILE_WIDTH,
      flexShrink: 0,
      borderRadius: 20,
      /* The film itself lives on the BlurView — it has to sit *over* the
         blurred backdrop — so the outer case only supplies shape and a
         theme-aware fill. */
      backgroundColor: material.tile.film,
    },
    featureGlass: {
      borderRadius: 20,
      borderWidth: 1,
      overflow: "hidden",
      minHeight: TILE_MIN_HEIGHT,
    },
    featureGlow: { position: "absolute", right: -46, top: -56 },
    featureBody: {
      flex: 1,
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 12,
      padding: 16,
    },
    /* The web's `grid h-11 w-11 place-items-center rounded-[13px]` icon case:
       tinted glass keyed to the tile's accent, a hairline, and the inset top
       light. Every icon on the page gets one. */
    featureIcon: {
      width: 44,
      height: 44,
      borderRadius: 13,
      borderWidth: 1,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    /* `inset 0 1px 0 var(--theme-glass-sheen)` — one line of light, on every
       icon case on the page. */
    iconSheen: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      height: 1,
      backgroundColor: material.isDark ? "rgba(255,255,255,0.16)" : "rgba(22,23,44,0.08)",
    },
    featureText: { flex: 1, minWidth: 0, gap: 4, paddingTop: 1 },
    featureTitleRow: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
    featureLabel: { color: COLORS.text, fontSize: 15, fontWeight: "800", letterSpacing: -0.2 },
    featureDesc: { color: COLORS.muted, fontSize: 12.5, lineHeight: 17.5, fontWeight: "500" },
    featureBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      borderRadius: 999,
      backgroundColor: FILLS[1],
      paddingHorizontal: 7,
      paddingVertical: 2,
    },
    featureBadgeDot: { width: 5, height: 5, borderRadius: 2.5, backgroundColor: COLORS.success },
    featureBadgeText: { color: COLORS.muted, fontSize: 9.5, fontWeight: "800" },
    /* `alignSelf: "stretch"` is what lets this column reach the tile's bottom
       edge; `justifyContent: "flex-end"` drops the disc onto it — the web's
       `mt-auto`. */
    featureAction: { alignSelf: "stretch", justifyContent: "flex-end", marginLeft: 2 },
    chevronCircle: {
      width: 32,
      height: 32,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: material.cardBorder,
      backgroundColor: FILLS[1],
      alignItems: "center",
      justifyContent: "center",
    },

    /* ── section chrome ─────────────────────────────────────────── */
    section: { gap: 14 },
    sectionHead: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: PAGE_INSET,
      minHeight: 20,
    },
    sectionTitleRow: { flexDirection: "row", alignItems: "center", gap: 7, flex: 1 },
    sectionIconCase: {
      width: 28,
      height: 28,
      borderRadius: 9,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: FILLS[1],
      borderWidth: 1,
      borderColor: material.cardBorder,
    },
    sectionTitle: { color: COLORS.muted, fontSize: 11, fontWeight: "800", letterSpacing: 1.4 },
    /* A compact glass case keeps the section's secondary action intentional
       without competing with the large feature cards. */
    seeAll: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: GLASS.border,
      backgroundColor: COLORS.cyanSoft,
      paddingHorizontal: 9,
      paddingVertical: 5,
      overflow: "hidden",
    },
    seeAllGlass: {
      ...StyleSheet.absoluteFillObject,
      borderRadius: 999,
      backgroundColor: COLORS.cyanSoft,
    },
    seeAllText: { color: COLORS.purple, fontSize: 12, fontWeight: "800" },


    /* ── people you may know ────────────────────────────────────── */
    personRailViewport: { height: 250, flexGrow: 0, flexShrink: 0 },
    personRailContent: { height: 230, minHeight: 230 },
    personRail: {
      flexDirection: "row",
      alignItems: "stretch",
      height: 230,
      gap: RAIL_GAP,
      paddingHorizontal: PAGE_INSET,
      paddingVertical: 2,
    },
    personItem: { width: PERSON_WIDTH, height: 230, flexShrink: 0 },
    personCard: {
      width: PERSON_WIDTH,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: material.cardBorder,
      backgroundColor: material.cardFill,
      alignItems: "center",
      gap: 8,
      padding: 14,
      height: 230,
      overflow: "hidden",
    },
    /* The blur is clipped to the same rounded case as the card and placed
       behind the interactive content. */
    personGlass: {
      ...StyleSheet.absoluteFillObject,
      borderRadius: 18,
      overflow: "hidden",
    },
    personPress: {
      width: "100%",
      alignItems: "center",
      gap: 8,
    },
    personAvatarWrap: { position: "relative" },
    /* `rounded-full p-[2px]` around a 64pt face. */
    personRing: {
      width: 68,
      height: 68,
      borderRadius: 34,
      padding: 2,
      alignItems: "center",
      justifyContent: "center",
    },
    personOnline: {
      position: "absolute",
      right: 3,
      bottom: 3,
      width: 13,
      height: 13,
      borderRadius: 6.5,
      backgroundColor: COLORS.success,
      borderWidth: 2,
      borderColor: COLORS.background,
    },
    personName: {
      color: COLORS.text,
      fontSize: 13,
      fontWeight: "700",
      maxWidth: "100%",
      textAlign: "center",
      flexShrink: 1,
    },
    personMeta: { color: COLORS.muted, fontSize: 10.5, fontWeight: "500" },
    /* The web's `h-8 w-full rounded-[10px]` CTA, at 36pt so a thumb has room,
       with the violet cast the gradient carries on the page. */
    addBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 5,
      width: "100%",
      height: 36,
      marginTop: 2,
      borderRadius: 10,
      overflow: "hidden",
      ...glow(COLORS.purple, 14, 0.34),
    },
    addBtnSent: {
      backgroundColor: "rgba(34,197,94,0.14)",
      borderWidth: 1,
      borderColor: "rgba(34,197,94,0.3)",
    },
    addBtnText: { color: COLORS.contrast, fontSize: 12.5, fontWeight: "800" },
    addBtnTextSent: { color: COLORS.success },

    railEmpty: {
      alignItems: "center",
      gap: 8,
      marginHorizontal: PAGE_INSET,
      borderRadius: 18,
      borderWidth: 1,
      borderStyle: "dashed",
      borderColor: material.cardBorder,
      backgroundColor: material.cardFill,
      paddingHorizontal: 24,
      paddingVertical: 28,
      overflow: "hidden",
    },
    railEmptyGlass: {
      ...StyleSheet.absoluteFillObject,
      borderRadius: 18,
      backgroundColor: material.cardFill,
    },
    railEmptyIconCase: {
      width: 42,
      height: 42,
      borderRadius: 13,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: FILLS[1],
      borderWidth: 1,
      borderColor: material.cardBorder,
    },
    railEmptyTitle: { color: COLORS.text, fontSize: 13.5, fontWeight: "700" },
    railEmptyBody: {
      color: COLORS.muted,
      fontSize: 12.5,
      textAlign: "center",
      maxWidth: 300,
      lineHeight: 18,
    },
    railEmptyBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderRadius: 999,
      overflow: "hidden",
      marginTop: 8,
      paddingHorizontal: 16,
      height: 38,
      ...glow(COLORS.purple, 14, 0.35),
    },
    railEmptyBtnText: { color: COLORS.contrast, fontSize: 12, fontWeight: "800" },

    /* The skeleton is the card: same box, same measure, faded bars inside. */
    skeleton: { backgroundColor: FILLS[1], borderRadius: 8 },
    skeletonAvatar: { width: 64, height: 64, borderRadius: 32 },
    skeletonName: { width: 96, height: 10 },
    skeletonMeta: { width: 56, height: 8 },
    skeletonButton: { width: "100%", height: 36, borderRadius: 10 },

    /* ── support ────────────────────────────────────────────────── */
    supportGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: RAIL_GAP,
      paddingHorizontal: PAGE_INSET,
    },
    supportCard: {
      borderRadius: 18,
      borderWidth: 1,
      borderColor: material.cardBorder,
      backgroundColor: material.cardFill,
      padding: 16,
      justifyContent: "space-between",
      height: SUPPORT_MIN_HEIGHT,
      minHeight: SUPPORT_MIN_HEIGHT,
      overflow: "hidden",
    },
    supportGlass: {
      ...StyleSheet.absoluteFillObject,
      borderRadius: 18,
      borderWidth: 1,
      overflow: "hidden",
    },
    supportIcon: {
      width: 44,
      height: 44,
      borderRadius: 12,
      borderWidth: 1,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    supportLabel: { color: COLORS.text, fontSize: 13, fontWeight: "800", letterSpacing: -0.1 },

    /* ── legal ──────────────────────────────────────────────────── */
    legalList: { gap: 10, paddingHorizontal: PAGE_INSET },
    /* The row's own box: the glass fills it and its hairline separates it
       from the page without a black control shadow. */
    legalRow: { borderRadius: 18 },
    legalGlass: { borderRadius: 18, borderWidth: 1, overflow: "hidden" },
    legalInner: { flexDirection: "row", alignItems: "center", gap: 12, padding: 16 },
    legalIcon: {
      width: 40,
      height: 40,
      borderRadius: 12,
      borderWidth: 1,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    legalText: { flex: 1, minWidth: 0 },
    legalLabel: { color: COLORS.text, fontSize: 14, fontWeight: "800" },
    legalDesc: { color: COLORS.muted, fontSize: 12, marginTop: 1 },

    /* ── footer mark ────────────────────────────────────────────── */
    footer: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
      paddingHorizontal: PAGE_INSET,
      opacity: 0.4,
    },
    footerText: { color: COLORS.text, fontSize: 10, fontWeight: "800", letterSpacing: 2 },
    footerLine: { width: 32, height: 1 },

    /* One press state for the whole page: every surface dips the same 1.5%. */
    pressed: { transform: [{ scale: 0.985 }], opacity: 0.92 },
  });
};










