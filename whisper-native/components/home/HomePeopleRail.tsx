import { useFocusEffect, useRouter } from "expo-router";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { LinearGradient } from "expo-linear-gradient";

import { Avatar } from "@/components/Avatar";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { FrostPanel } from "@/components/glass/FrostPanel";
import { Shimmer } from "@/components/ui/Shimmer";
import { useSignInGate } from "@/components/SignInPrompt";
import { ROUTES } from "@/constants/routes";
import { supabase } from "@/lib/supabase";
import { findMatchCandidates, sendFriendRequest, type FriendProfile } from "@/lib/friends";
import { presenceManager } from "@/lib/presence";
import { safeErrorMessage } from "@/lib/errors";
import { vibrate } from "@/lib/haptics";
import { useSession } from "@/lib/session";
import { COLORS, GLASS, GRADIENT_COLORS, RADIUS, SPACING, useStyles } from "@/lib/theme";
import { useToast } from "@/lib/toast";

const RAIL_SIZE = 10;

type RailProfile = {
  id: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
};

type PendingRequest = "idle" | "sending" | "sent";

/**
 * THE HOME PAGE'S PEOPLE RAIL — the reference dashboard's story circle row,
 * ported as Whisper's active-people rail: a leading "Add friends" circle (the
 * reference's Add-Story tile, rescoped), then the signed-in user's friends as
 * story-style circles — gradient ring and green dot when presence says they
 * are active now — and, when there are no friends yet, the "People you may
 * know" suggestions built from the
 * `find_match_candidates` RPC (page 0), each tile an add-friend action through
 * `sendFriendRequest` — "Sending…" while the route answers, a check and
 * "Requested" once it has. Loading shows skeleton tiles; the empty state keeps
 * its way through to the friends hub ("Open people discovery"), and "View all"
 * opens that hub on its discover tab. The web's older rail (friends first,
 * online dots, a Discover "+" tile) is gone — the redesign replaced it, and the
 * phone follows the redesign.
 *
 * The one deliberate divergence is the chrome: the web rail is flat markup, so
 * here it is the native frosted glass card. No border strokes are added.
 */
export function HomePeopleRail() {
  const styles = useStyles(makeStyles);
  const router = useRouter();
  const { userId } = useSession();
  const { showToast } = useToast();
  const { gate, prompt } = useSignInGate();
  const [loading, setLoading] = useState(true);
  const [profiles, setProfiles] = useState<RailProfile[]>([]);
  const [pending, setPending] = useState<Record<string, PendingRequest>>({});
  /* ACTIVE PEOPLE: the friend list, ordered by presence. The dot is the shared
     presence channel's truth — the same one the DM list and friends hub light
     — never an inference from last-seen timestamps. */
  const [friends, setFriends] = useState<FriendProfile[]>([]);
  const [onlineIds, setOnlineIds] = useState<ReadonlySet<string>>(
    () => new Set(presenceManager.currentIds())
  );
  useEffect(
    () =>
      presenceManager.subscribe((users) => {
        setOnlineIds(new Set(users.map((user) => user.id)));
      }),
    []
  );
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
            .select("id,username,display_name,avatar_url")
            .in("id", ids);
          rows = (profiles ?? []) as FriendProfile[];
        }
        if (!cancelled) setFriends(rows);
      } catch {
        if (!cancelled) setFriends([]);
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

  const load = useCallback(async () => {
    if (!userId) {
      setLoading(false);
      setProfiles([]);
      return;
    }
    try {
      const { candidates } = await findMatchCandidates(0);
      const ids = candidates
        .map((candidate) => candidate.profile_id)
        .filter((id): id is string => typeof id === "string" && id !== userId)
        .slice(0, RAIL_SIZE);
      if (!ids.length) {
        setProfiles([]);
        return;
      }
      const { data } = await supabase
        .from("profiles")
        .select("id, username, display_name, avatar_url")
        .in("id", ids);
      const rows = data ?? [];
      const byId = new Map(rows.map((row) => [row.id, row]));
      setProfiles(ids.map((id) => byId.get(id)).filter((row): row is RailProfile => Boolean(row)));
    } finally {
      setLoading(false);
    }
  }, [userId]);

  /* Refresh when the tab regains focus: a request answered in the friends hub
     changes who belongs here. */
  useFocusEffect(
    useCallback(() => {
      setLoading(true);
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

  const addFriend = useCallback(
    async (profile: RailProfile) => {
      if (!userId) {
        gate("To add friends", () => openFriends());
        return;
      }
      setPending((current) => ({ ...current, [profile.id]: "sending" }));
      try {
        const result = await sendFriendRequest(userId, profile.id);
        if (result.ok) {
          showToast("Friend request sent.", { variant: "success" });
          setPending((current) => ({ ...current, [profile.id]: "sent" }));
          return;
        }
        setPending((current) => ({ ...current, [profile.id]: "idle" }));
        if (result.rateLimited) {
          showToast(
            "Slow down! You're sending friend requests too quickly. Try again shortly.",
            { variant: "error" }
          );
          return;
        }
        if (result.duplicate) {
          showToast("Already sent — it's still waiting for them.", { variant: "info" });
          return;
        }
        showToast(safeErrorMessage(result.error), { variant: "error" });
      } catch {
        setPending((current) => ({ ...current, [profile.id]: "idle" }));
      }
    },
    [gate, openFriends, showToast, userId]
  );

  return (
    <FrostPanel variant="subtle" style={styles.panel}>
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
          onPress={() => openFriends("discover")}
          style={({ pressed }) => [styles.viewAll, pressed && styles.pressed]}
        >
          <Text style={styles.viewAllText}>View all</Text>
          <Ionicons name="arrow-forward" size={12} color={COLORS.subtle} />
        </Pressable>
      </View>

      {loading ? (
        <View style={styles.railRow}>
          {[0, 1, 2, 3, 4].map((key) => (
            <View key={key} style={styles.tile}>
              <Shimmer height={56} borderRadius={18} style={styles.tileSkeleton} />
              <Shimmer height={10} borderRadius={5} style={styles.nameSkeleton} />
              <Shimmer height={26} borderRadius={13} style={styles.actionSkeleton} />
            </View>
          ))}
        </View>
      ) : friends.length > 0 || profiles.length > 0 ? (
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
            onPress={() => openFriends("discover")}
            style={({ pressed }) => [styles.circleTile, pressed && styles.pressed]}
          >
            <LinearGradient
              colors={[GRADIENT_COLORS[0], GRADIENT_COLORS[1]]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.storyRing}
            >
              <View style={styles.storyInner}>
                <Ionicons name="person-add-outline" size={22} color={COLORS.text} />
              </View>
            </LinearGradient>
            <Text style={styles.tileName} numberOfLines={1}>
              Add friends
            </Text>
          </Pressable>

          {orderedFriends.map((friend) => {
            const online = onlineIds.has(friend.id);
            const name = friend.display_name || friend.username || "Anonymous";
            return (
              <Pressable
                key={friend.id}
                accessibilityRole="button"
                accessibilityLabel={`${name}${online ? ", active now" : ""}`}
                onPress={() => openProfile(friend)}
                style={({ pressed }) => [styles.circleTile, pressed && styles.pressed]}
              >
                <View style={styles.storyWrap}>
                  <LinearGradient
                    colors={
                      online
                        ? [GRADIENT_COLORS[0], GRADIENT_COLORS[1]]
                        : [GLASS.border, GLASS.border]
                    }
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={styles.storyRing}
                  >
                    <View style={styles.storyInner}>
                      <Avatar authorId={friend.id} imageUrl={friend.avatar_url} size={48} />
                    </View>
                  </LinearGradient>
                  {online ? <View pointerEvents="none" style={styles.onlineDot} /> : null}
                </View>
                <Text style={styles.tileName} numberOfLines={1}>
                  {name}
                </Text>
              </Pressable>
            );
          })}

          {friends.length === 0
            ? profiles.map((profile) => {
            const state = pending[profile.id] ?? "idle";
            const name = profile.display_name || profile.username || "Anonymous";
            return (
              <Pressable
                key={profile.id}
                accessibilityRole="button"
                accessibilityLabel={`Open ${name}'s profile`}
                onPress={() => openProfile(profile)}
                style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
              >
                <View style={styles.avatarRing}>
                  <Avatar authorId={profile.id} imageUrl={profile.avatar_url} size={52} />
                </View>
                <Text style={styles.tileName} numberOfLines={1}>
                  {name}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    state === "sent"
                      ? `Friend request sent to ${name}`
                      : `Add ${name} as a friend`
                  }
                  accessibilityState={{ disabled: state !== "idle" }}
                  disabled={state !== "idle"}
                  onPress={() => {
                    vibrate("tap");
                    void addFriend(profile);
                  }}
                  style={({ pressed }) => [
                    styles.addAction,
                    state === "sent" && styles.addActionSent,
                    pressed && state === "idle" && styles.pressed,
                  ]}
                >
                  {state === "sending" ? (
                    <ActivityIndicator size="small" color={COLORS.purple} />
                  ) : (
                    <Ionicons
                      name={state === "sent" ? "checkmark" : "person-add-outline"}
                      size={13}
                      color={state === "sent" ? COLORS.success : COLORS.purple}
                    />
                  )}
                  <Text
                    style={[styles.addActionText, state === "sent" && styles.addActionTextSent]}
                    numberOfLines={1}
                  >
                    {state === "sending" ? "Sending…" : state === "sent" ? "Requested" : "Add Friend"}
                  </Text>
                </Pressable>
              </Pressable>
            );
          })
            : null}
        </ScrollView>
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
            onPress={() => openFriends("discover")}
            style={({ pressed }) => [styles.emptyAction, pressed && styles.pressed]}
          >
            <Text style={styles.emptyActionText}>Open people discovery</Text>
          </Pressable>
        </View>
      )}

      {prompt}
    </FrostPanel>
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
      padding: 2.5,
      alignItems: "center",
      justifyContent: "center",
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
