import { useFocusEffect, useRouter } from "expo-router";
import React, { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { Avatar } from "@/components/Avatar";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { FrostPanel } from "@/components/glass/FrostPanel";
import { Shimmer } from "@/components/ui/Shimmer";
import { useSignInGate } from "@/components/SignInPrompt";
import { ROUTES } from "@/constants/routes";
import { supabase } from "@/lib/supabase";
import { findMatchCandidates, sendFriendRequest } from "@/lib/friends";
import { safeErrorMessage } from "@/lib/errors";
import { vibrate } from "@/lib/haptics";
import { useSession } from "@/lib/session";
import { COLORS, GLASS, RADIUS, SPACING, useStyles } from "@/lib/theme";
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
 * THE HOME PAGE'S PEOPLE RAIL — `components/dashboard/HomePeopleRail.tsx`,
 * ported at its redesign shape: a "People you may know" section built from the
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
          <Text style={styles.title}>People you may know</Text>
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
      ) : profiles.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.railRow}
        >
          {profiles.map((profile) => {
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
          })}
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
