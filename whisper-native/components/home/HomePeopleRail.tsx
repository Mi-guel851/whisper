import { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";

import { Avatar } from "@/components/Avatar";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { FrostPanel } from "@/components/glass/FrostPanel";
import { useSignInGate } from "@/components/SignInPrompt";
import { ROUTES } from "@/constants/routes";
import { fetchFriendRows, findMatchCandidates } from "@/lib/friends";
import { vibrate } from "@/lib/haptics";
import { useSession } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import { COLORS, GRADIENT_COLORS, useStyles } from "@/lib/theme";
import { useRouter, useFocusEffect } from "expo-router";

/**
 * THE PEOPLE RAIL — Home's horizontal row of faces, ported from the product
 * screenshot's story rail but fed entirely by real Whisper data:
 *
 *   leading tile  "+" → Discover people (the friends & radar screen)
 *   friends       `friends` rows, newest first, with their profile face
 *   top-up        Find-a-Match radar candidates (`find_match_candidates`)
 *                 until the rail holds ten faces
 *   green dot     `profiles.last_active_at` within the presence stamp window
 *                 (the heartbeat re-stamps at most every ten minutes, so
 *                 fifteen minutes means "the app is open right now")
 *
 * Every face is a tile of the same frosted glass as the rest of Home; tapping
 * one opens that person's profile. Nothing here is hardcoded: no friends and
 * no candidates means the rail renders nothing at all.
 */

const ONLINE_WINDOW_MS = 15 * 60_000;
const RAIL_SIZE = 10;

type RailPerson = {
  id: string;
  name: string;
  avatarUrl: string | null;
  online: boolean;
};

export function HomePeopleRail() {
  const styles = useStyles(makeStyles);
  const router = useRouter();
  const { userId } = useSession();
  const { gate, prompt } = useSignInGate();
  const [people, setPeople] = useState<RailPerson[]>([]);

  const load = useCallback(async () => {
    try {
      const ids: string[] = [];
      const order: string[] = [];

      if (userId) {
        const rows = await fetchFriendRows(userId);
        for (const row of rows) {
          if (row.friend?.id && !ids.includes(row.friend.id)) {
            ids.push(row.friend.id);
            order.push(row.friend.id);
          }
        }
      }
      const { candidates } = await findMatchCandidates(0);
      for (const candidate of candidates) {
        if (candidate.profile_id !== userId && !ids.includes(candidate.profile_id)) {
          ids.push(candidate.profile_id);
          order.push(candidate.profile_id);
        }
      }
      const wanted = order.slice(0, RAIL_SIZE);
      if (!wanted.length) {
        setPeople([]);
        return;
      }
      const { data } = await supabase
        .from("profiles")
        .select("id, username, display_name, avatar_url, last_active_at")
        .in("id", wanted);
      const byId = new Map((data ?? []).map((row) => [row.id, row]));
      const now = Date.now();
      setPeople(
        wanted.flatMap((id) => {
          const row = byId.get(id);
          if (!row) return [];
          return [
            {
              id,
              name: (row.display_name || row.username || "Anonymous").split(/\s+/)[0],
              avatarUrl: row.avatar_url ?? null,
              online: Boolean(row.last_active_at) && now - new Date(row.last_active_at).getTime() < ONLINE_WINDOW_MS,
            },
          ];
        })
      );
    } catch {
      /* A rail that cannot load simply stays hidden; Home never breaks for it. */
      setPeople([]);
    }
  }, [userId]);

  /* Re-scan on every return to Home: presence dots and new friends go stale
     the moment the tab is backgrounded. */
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  if (!people.length) return null;

  const openPerson = (person: RailPerson) => {
    vibrate("tap");
    gate("To view profiles", () => router.push({ pathname: "/u", params: { userId: person.id } }));
  };

  return (
    <View style={styles.wrap} accessibilityRole="list" accessibilityLabel="People you may know">
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
        keyboardShouldPersistTaps="handled"
      >
        <Pressable
          style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
          onPress={() => {
            vibrate("tap");
            gate("To discover people", () => router.push(ROUTES.FRIENDS));
          }}
          accessibilityRole="button"
          accessibilityLabel="Discover people"
        >
          <FrostPanel variant="subtle" style={[styles.tileCard, { borderColor: COLORS.border }]}>
            <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.addCircle}>
              <Ionicons name="add" size={22} color={COLORS.contrast} />
            </LinearGradient>
            <Text style={styles.tileName} numberOfLines={1}>
              Discover
            </Text>
          </FrostPanel>
        </Pressable>

        {people.map((person) => (
          <Pressable
            key={person.id}
            style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
            onPress={() => openPerson(person)}
            accessibilityRole="button"
            accessibilityLabel={`Open ${person.name}'s profile`}
          >
            <FrostPanel variant="subtle" style={[styles.tileCard, { borderColor: COLORS.border }]}>
              <View style={styles.avatarWrap}>
                <LinearGradient
                  colors={GRADIENT_COLORS}
                  start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
                  style={styles.ring}
                >
                  <Avatar authorId={person.id} imageUrl={person.avatarUrl} size={52} />
                </LinearGradient>
                {person.online ? <View style={styles.onlineDot} /> : null}
              </View>
              <Text style={styles.tileName} numberOfLines={1}>
                {person.name}
              </Text>
            </FrostPanel>
          </Pressable>
        ))}
      </ScrollView>
      {prompt}
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    wrap: { marginTop: 12 },
    row: { gap: 8, paddingRight: 16 },
    tile: { borderRadius: 16 },
    tileCard: {
      width: 84,
      borderRadius: 16,
      borderWidth: 1,
      paddingVertical: 10,
      paddingHorizontal: 6,
      alignItems: "center",
      gap: 7,
    },
    addCircle: {
      width: 56,
      height: 56,
      borderRadius: 28,
      alignItems: "center",
      justifyContent: "center",
    },
    avatarWrap: { width: 56, height: 56, alignItems: "center", justifyContent: "center" },
    ring: { borderRadius: 28, padding: 2, overflow: "hidden" },
    onlineDot: {
      position: "absolute",
      right: 1,
      bottom: 1,
      width: 13,
      height: 13,
      borderRadius: 7,
      backgroundColor: COLORS.success,
      borderWidth: 2,
      borderColor: COLORS.background,
    },
    tileName: { fontSize: 11, fontWeight: "700", color: COLORS.text, maxWidth: 72 },
    pressed: { opacity: 0.85 },
  });
