import { reuseSet } from "@/lib/stableCollections";
import { prefetchRouteOnPressIn, prefetchRouteShell } from "@/lib/routePrefetch";
import { useFocusEffect, useRouter } from "expo-router";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { TabSwipeYield } from "@/components/TabSwipeYield";


import { Avatar } from "@/components/Avatar";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { PlainPanel } from "@/components/PlainPanel";
import { SkeletonBox } from "@/components/skeleton/primitives";
import { useSignInGate } from "@/components/SignInPrompt";
import { ROUTES } from "@/constants/routes";
import { supabase } from "@/lib/supabase";
import { findMatchCandidates, type FriendProfile } from "@/lib/friends";
import { useAnonNames } from "@/lib/identity";
import { presenceManager } from "@/lib/presence";
import { shouldRevalidate } from "@/lib/freshness";
import { isMissingSchema, safeErrorMessage } from "@/lib/errors";
import { vibrate } from "@/lib/haptics";
import { useUserId } from "@/lib/session";
import { COLORS, GLASS, GRADIENT_COLORS, RADIUS, SPACING, useStyles } from "@/lib/theme";
import { useToast } from "@/lib/toast";

const RAIL_SIZE = 10;

/* AN IN-APP RAIL KNOWS TWO THINGS ABOUT A PERSON: their id and their handle.
   The anonymous name and the generated avatar are resolved at render time
   from `profiles.anon_name` (lib/identity) — a signed-in viewer never sees a
   fellow user's real name or photo anywhere inside the app; those belong to
   the public /u/<username> page and its logged-out visitors only. */
type RailProfile = {
  id: string;
  username: string | null;
};

const NO_PROFILES: RailProfile[] = [];
const NO_FRIENDS: FriendProfile[] = [];

function validRailProfile(value: unknown): value is RailProfile {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<RailProfile>;
  return typeof row.id === "string" && row.id.length > 0 &&
    (row.username == null || typeof row.username === "string");
}

/**
 * THE HOME PAGE'S PEOPLE RAIL — the reference dashboard's story circle row,
 * ported as Whisper's active-people rail: a leading "Add friends" circle (the
 * reference's Add-Story tile, rescoped), then the signed-in user's friends as
 * story-style circles — gradient ring and green dot when presence says they
 * are active now — topped up with match candidates and the most recently
 * active registered users so the row reads like the reference instead of a
 * blank strip. Adding friends is delegated to the hub and to profiles (the
 * rate-limited route lives there); the rail itself never writes the graph.
 * Loading shows skeleton tiles; the empty state keeps a route to the friends
 * hub ("Open people discovery"), and "View all" opens its discover tab. The web's older rail (friends first,
 * online dots, a Discover "+" tile) is gone — the redesign replaced it, and the
 * phone follows the redesign.
 *
 * The one deliberate divergence is the chrome: the web rail is flat markup, so
 * here it is the native frosted glass card. No border strokes are added.
 */
export function HomePeopleRail() {
  const styles = useStyles(makeStyles);
  const router = useRouter();
  const userId = useUserId();
  const { showToast } = useToast();
  const { gate, prompt } = useSignInGate();
  const [loading, setLoading] = useState(true);
  const [profileState, setProfileState] = useState<{ owner: string | null; rows: RailProfile[] }>({ owner: userId, rows: [] });
  /* ACTIVE PEOPLE: the friend list, ordered by shared presence, not by a
     guessed last-seen time. Scope both lists so an account switch cannot show
     the previous account's relationships while the next query is pending. */
  const [friendState, setFriendState] = useState<{ owner: string | null; rows: FriendProfile[] }>({ owner: userId, rows: [] });
  const profiles = profileState.owner === userId ? profileState.rows : NO_PROFILES;
  const friends = friendState.owner === userId ? friendState.rows : NO_FRIENDS;
  const currentUser = useRef(userId);
  const loadRequest = useRef(0);
  const lastSuccess = useRef(0);
  if (currentUser.current !== userId) {
    currentUser.current = userId;
    loadRequest.current += 1;
    lastSuccess.current = 0;
  }
  useEffect(() => () => { loadRequest.current += 1; }, []);
  useEffect(() => {
    if (!loading || !userId) return;
    const owner = userId;
    const timer = setTimeout(() => {
      if (currentUser.current !== owner) return;
      setProfileState((current) => current.owner === owner ? current : { owner, rows: [] });
      setLoading(false);
    }, 8_000);
    return () => clearTimeout(timer);
  }, [loading, userId]);
  const [onlineIds, setOnlineIds] = useState<ReadonlySet<string>>(
    () => new Set(presenceManager.currentIds())
  );
  const railIdsRef = useRef<string[]>([]);
  railIdsRef.current = [...friends.map((friend) => friend.id), ...profiles.map((profile) => profile.id)];
  useFocusEffect(useCallback(() => {
    return presenceManager.subscribeInterest(
      () => railIdsRef.current,
      (online) => setOnlineIds(previous => reuseSet(previous, new Set(online)))
    );
  }, []));
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    /* Two-step on purpose: ids first, then the profiles themselves. An
       embedded-resource join that errors must never blank the circle row —
       friends render active or not, and the dot follows presence. */
    void (async () => {
      try {
        const { data } = await supabase
          .from("friends")
          .select("friend_id")
          .eq("user_id", userId);
        const ids = (data ?? [])
          .map((row) => (row as { friend_id?: string }).friend_id)
          .filter((id): id is string => Boolean(id));
        let rows: FriendProfile[] = [];
        if (ids.length > 0) {
          const { data: profiles } = await supabase
            .from("profiles")
            .select("id,username")
            .in("id", ids);
          rows = ((profiles ?? []) as FriendProfile[]).filter(validRailProfile);
        }
        if (!cancelled && currentUser.current === userId) setFriendState({ owner: userId, rows });
      } catch {
        // Preserve a good rail during a transient refresh failure.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId]);
  const orderedFriends = useMemo(
    () =>
      [...friends].sort(
        (a, b) => Number(onlineIds.has(b.id)) - Number(onlineIds.has(a.id))
      ),
    [friends, onlineIds]
  );
  const friendNames = useAnonNames(orderedFriends.map((friend) => friend.id));
  const circleNames = useAnonNames(profiles.map((profile) => profile.id));

  const load = useCallback(async () => {
    const request = ++loadRequest.current;
    const isCurrent = () => currentUser.current === userId && loadRequest.current === request;
    if (!userId) {
      setLoading(false);
      setProfileState({ owner: null, rows: [] });
      return;
    }
    try {
      /* Candidates are a nice-to-have ordering, nothing more: a missing or
         erroring RPC (deployments whose migrations lag) and an empty
         candidate list must both fall through to the top-up below. The old
         throw / early-return here is exactly how the circle row shipped
         blank on production. */
      let ids: string[] = [];
      try {
        const { candidates } = await findMatchCandidates(0);
        ids = candidates
          .map((candidate) => candidate.profile_id)
          .filter((id): id is string => typeof id === "string" && id !== userId)
          .slice(0, RAIL_SIZE);
      } catch {
        ids = [];
      }
      let circle: RailProfile[] = [];
      if (ids.length) {
        const { data, error } = await supabase
          .from("profiles")
          .select("id, username")
          .in("id", ids);
        if (error) throw error;
        const rows = (data ?? []).filter(validRailProfile);
        const byId = new Map(rows.map((row) => [row.id, row]));
        circle = ids.map((id) => byId.get(id)).filter((row): row is RailProfile => Boolean(row));
      }
      /* The row must read like the reference: a full rail of real people. If
         match candidates run short, top up with the most recently active
         registered users — never a blank strip. */
      if (circle.length < RAIL_SIZE) {
        /* Heartbeat order when the schema has it; migrations-lag deployments
           (the column arrived in 202609090003) fall back to registration
           order instead of blanking the row. */
        let { data: topUp, error: topUpError } = await supabase
          .from("profiles")
          .select("id, username")
          .neq("id", userId)
          .order("last_active_at", { ascending: false })
          .limit(RAIL_SIZE);
        if (topUpError && !isMissingSchema(topUpError)) throw topUpError;
        if (topUpError) {
          ({ data: topUp, error: topUpError } = await supabase
            .from("profiles")
            .select("id, username")
            .neq("id", userId)
            .order("created_at", { ascending: false })
            .limit(RAIL_SIZE));
        }
        if (topUpError && !isMissingSchema(topUpError)) throw topUpError;
        if (topUpError) {
          /* Last resort, schema-proof: `profiles` is project-level schema
             (no migration creates it), so even created_at can be absent on
             a hand-built deployment. Unordered still returns real people. */
          ({ data: topUp, error: topUpError } = await supabase
            .from("profiles")
            .select("id, username")
            .neq("id", userId)
            .limit(RAIL_SIZE));
          if (topUpError) throw topUpError;
        }
        const seen = new Set(circle.map((row) => row.id));
        circle = [
          ...circle,
          ...((topUp ?? []) as RailProfile[]).filter((row) => validRailProfile(row) && !seen.has(row.id)),
        ];
      }
      if (isCurrent()) {
        lastSuccess.current = Date.now();
        setProfileState({ owner: userId, rows: circle });
      }
    } catch {
      // A suggestion is optional. Keep the last good rows and avoid an
      // unhandled rejection taking over the entire app on a failed request.
      if (isCurrent()) setProfileState((current) => current.owner === userId ? current : { owner: userId, rows: [] });
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [userId]);

  /* Returning to Home keeps the existing rail visible and skips duplicate
     queries for a short interval. Only a genuinely empty first load skeletons. */
  useFocusEffect(
    useCallback(() => {
      if (!shouldRevalidate(lastSuccess.current, 30_000)) return;
      if (lastSuccess.current === 0) setLoading(true);
      void load();
    }, [load])
  );

  const openFriends = useCallback(
    (tab: "discover" | "requests" | "friends" = "discover") => {
      vibrate("tap");
      router.push({ pathname: ROUTES.FRIENDS, params: { tab } });
    },
    [router]
  );

  const openProfile = useCallback(
    (profile: RailProfile) => {
      vibrate("tap");
      router.push({ pathname: "/u", params: { userId: profile.id } });
    },
    [router]
  );

  return (
    /* A PLAIN OPAQUE CARD, NOT A FROSTED ONE (2026-11-19).
       "the active people on whisper on dashboard container shouldn't be using
       frosted container — it should be plain opaque like other cards". The
       rail is a normal card in the home column: the same opaque plate and
       hairline as the stat tiles and the post card, so the row does not read
       as a sheet of glass floating over the page. Nothing here samples the
       backdrop any more, which also takes a live blur region out of the home
       scroll. */
    <PlainPanel style={styles.panel}>
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <View style={styles.iconChip}>
            <Ionicons name="people-outline" size={14} color={COLORS.text} />
          </View>
          <Text style={styles.title}>
            {friends.length > 0 ? "Active on Whisper" : "People you may know"}
          </Text>
        </View>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="View all people suggestions"
          hitSlop={8}
          onPressIn={() => prefetchRouteOnPressIn("/friends", userId)} onPress={() => openFriends("discover")}
          style={({ pressed }) => [styles.viewAll, pressed && styles.pressed]}
        >
          <Text style={styles.viewAllText}>View all</Text>
          <Ionicons name="arrow-forward" size={12} color={COLORS.subtle} />
        </Pressable>
      </View>

      {loading || (userId !== null && profileState.owner !== userId) ? (
        <View style={styles.railRow}>
          {[0, 1, 2, 3, 4].map((key) => (
            <View key={key} style={styles.tile}>
              <SkeletonBox height={56} radius={18} style={styles.tileSkeleton} />
              <SkeletonBox height={10} radius={5} style={styles.nameSkeleton} />
              <SkeletonBox height={26} radius={13} style={styles.actionSkeleton} />
            </View>
          ))}
        </View>
      ) : friends.length > 0 || profiles.length > 0 ? (
        <TabSwipeYield>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.railRow}
        >
          {/* The reference row's first tile is Add Story; Whisper has no
              stories, so the slot does the next most useful thing: one tap
              into the friends hub. */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add friends"
            onPressIn={() => prefetchRouteOnPressIn("/friends", userId)} onPress={() => gate("To add friends", () => openFriends("discover"))}
            style={({ pressed }) => [styles.circleTile, pressed && styles.pressed]}
          >
            <View style={[styles.storyRing, styles.storyRingPlain]}>
              <View style={styles.storyInner}>
                <Ionicons name="person-add-outline" size={22} color={COLORS.text} />
              </View>
            </View>
            <Text style={styles.tileName} numberOfLines={1}>
              Add friends
            </Text>
          </Pressable>

          {orderedFriends.map((friend, index) => {
            const online = onlineIds.has(friend.id);
            const name = friendNames[index];
            return (
              <Pressable
                key={friend.id}
                accessibilityRole="button"
                accessibilityLabel={`${name}${online ? ", active now" : ""}`}
                onPressIn={() => prefetchRouteShell({ pathname: "/u", params: { userId: friend.id } })} onPress={() => openProfile(friend)}
                style={({ pressed }) => [styles.circleTile, pressed && styles.pressed]}
              >
                <View style={styles.storyWrap}>
                  {/* PLAIN (2026-12-28): the ring was a gradient for "online"
                      and a hairline otherwise. Presence is the dot; a gradient
                      ring around a face is the story language, and it is left
                      free for real stories. */}
                  <View style={[styles.storyRing, styles.storyRingPlain]}>
                    <View style={styles.storyInner}>
                      <Avatar timeline authorId={friend.id} size={48} />
                    </View>
                  </View>
                  {online ? <View pointerEvents="none" style={styles.onlineDot} /> : null}
                </View>
                <Text style={styles.tileName} numberOfLines={1}>
                  {name}
                </Text>
              </Pressable>
            );
          })}

          {profiles.map((profile, circleIndex) => {
            /* Registered Whisper people, reference-style: a gradient circle
               with the presence dot when they are active now. Adding them as
               friends lives on their profile — the rail stays a people row. */
            const online = onlineIds.has(profile.id);
            const name = circleNames[circleIndex];
            return (
              <Pressable
                key={profile.id}
                accessibilityRole="button"
                accessibilityLabel={`${name}${online ? ", active now" : ""}`}
                onPressIn={() => prefetchRouteShell({ pathname: "/u", params: { userId: profile.id } })} onPress={() => openProfile(profile)}
                style={({ pressed }) => [styles.circleTile, pressed && styles.pressed]}
              >
                <View style={styles.storyWrap}>
                  {/* PLAIN (2026-12-28): the ring was a gradient for "online"
                      and a hairline otherwise. Presence is the dot; a gradient
                      ring around a face is the story language, and it is left
                      free for real stories. */}
                  <View style={[styles.storyRing, styles.storyRingPlain]}>
                    <View style={styles.storyInner}>
                      <Avatar timeline authorId={profile.id} size={48} />
                    </View>
                  </View>
                  {online ? <View pointerEvents="none" style={styles.onlineDot} /> : null}
                </View>
                <Text style={styles.tileName} numberOfLines={1}>
                  {name}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
        </TabSwipeYield>
      ) : (
        /* The redesign's empty state: one line, plus the way through to the
           friends hub — the rail never leaves its slot blank. */
        <View style={styles.empty}>
          <Text style={styles.emptyText}>
            No new suggestions right now. Check the Friends hub for more people.
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open people discovery"
            onPressIn={() => prefetchRouteOnPressIn("/friends", userId)} onPress={() => openFriends("discover")}
            style={({ pressed }) => [styles.emptyAction, pressed && styles.pressed]}
          >
            <Text style={styles.emptyActionText}>Open people discovery</Text>
          </Pressable>
        </View>
      )}

      {prompt}
    </PlainPanel>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    panel: {
      borderRadius: 18,
      padding: SPACING.lg,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
      marginBottom: SPACING.md,
    },
    headerLeft: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      flexShrink: 1,
    },
    iconChip: {
      width: 26,
      height: 26,
      borderRadius: 8,
      backgroundColor: COLORS.card,
      alignItems: "center",
      justifyContent: "center",
    },
    title: {
      fontSize: 14,
      fontWeight: "700",
      color: COLORS.text,
    },
    viewAll: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
    },
    viewAllText: {
      fontSize: 12,
      fontWeight: "600",
      color: COLORS.subtle,
    },
    railRow: {
      flexDirection: "row",
      gap: 10,
      alignItems: "stretch",
    },
    tile: {
      width: 108,
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 8,
      paddingVertical: 12,
      borderRadius: RADIUS.md,
      backgroundColor: GLASS.background,
    },
    avatarRing: {
      width: 56,
      height: 56,
      borderRadius: 18,
      padding: 2,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: COLORS.card,
    },
    /* Story-style circle tiles: a 60dp gradient ring around the avatar, the
       active dot straddling its rim — the reference row's geometry, in dp so
       it holds on every dpi. */
    circleTile: { width: 72, alignItems: "center", gap: 6 },
    storyWrap: { width: 60, height: 60, alignItems: "center", justifyContent: "center" },
    storyRing: {
      width: 60,
      height: 60,
      borderRadius: 30,
      padding: 0,
      alignItems: "center",
      justifyContent: "center",
    },
    storyRingPlain: {
      /* No ring around faces — reserved for future Stories. */
      backgroundColor: "transparent",
    },
    storyInner: {
      width: "100%",
      height: "100%",
      borderRadius: 999,
      backgroundColor: COLORS.card,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    onlineDot: {
      position: "absolute",
      right: 1,
      bottom: 1,
      width: 14,
      height: 14,
      borderRadius: 7,
      backgroundColor: COLORS.success,
      borderWidth: 2.5,
      borderColor: COLORS.card,
    },
    tileName: {
      fontSize: 12,
      fontWeight: "600",
      color: COLORS.text,
      width: "100%",
      textAlign: "center",
    },
    addAction: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 5,
      alignSelf: "stretch",
      minHeight: 28,
      paddingHorizontal: 8,
      borderRadius: 14,
      backgroundColor: COLORS.card,
    },
    addActionSent: {
      backgroundColor: COLORS.successSoft,
    },
    addActionText: {
      fontSize: 11,
      fontWeight: "700",
      color: COLORS.purple,
    },
    addActionTextSent: {
      color: COLORS.success,
    },
    tileSkeleton: {
      width: 56,
      height: 56,
    },
    nameSkeleton: {
      width: 64,
    },
    actionSkeleton: {
      alignSelf: "stretch",
    },
    empty: {
      alignItems: "center",
      gap: 10,
      paddingVertical: SPACING.sm,
    },
    emptyText: {
      fontSize: 12,
      color: COLORS.subtle,
      textAlign: "center",
      lineHeight: 18,
    },
    emptyAction: {
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: RADIUS.sm,
      backgroundColor: COLORS.card,
    },
    emptyActionText: {
      fontSize: 12,
      fontWeight: "600",
      color: COLORS.text,
    },
    pressed: { opacity: 0.82 },
  });
