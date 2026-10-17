import { safeErrorMessage } from "@/lib/errors";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { useSignInGate } from "@/components/SignInPrompt";
import { GradientButton } from "@/components/GradientButton";
import { GhostMark } from "@/components/Logo";
import { Avatar } from "@/components/Avatar";
import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { ROUTES } from "@/constants/routes";
import { useAnonName } from "@/lib/identity";
import { findMatchCandidates, sendFriendRequest, type MatchCandidate } from "@/lib/friends";
import { vibrate } from "@/lib/haptics";
import { useSession } from "@/lib/session";
import { COLORS, GLASS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, useStyles } from "@/lib/theme";
import { useToast } from "@/lib/toast";

/**
 * THE RIGHT RAIL — the three cards the dashboard stacks beside its centre
 * column, ported for a phone (where they simply join the one column, in the
 * web's own order):
 *
 *   `DashboardRightRail`  the listening mark, the Premium card, Discover people
 *
 * They are one file because they are one column on the web and share the same
 * card shell; splitting them would mean three copies of the same surface.
 */

/* ---------------------------------------------------------------------------
 * WHISPER IS LISTENING — the living mark
 * ------------------------------------------------------------------------ */

/**
 * The web's `dashboard-ghost-glow-card`: the ghost inside two breathing rings,
 * captioned "WHISPER IS LISTENING". Purely decorative there and here — it is
 * hidden from assistive tech, it carries no data, and it never moves for a
 * reduced-motion user.
 */
export function AppHomeListening() {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.listening} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={styles.glowOuter}>
        <View style={styles.glowInner}>
          <GhostMark size={40} tintColor={COLORS.violet} />
        </View>
      </View>
      <Text style={styles.listeningCaption}>WHISPER IS LISTENING</Text>
    </View>
  );
}

/* ---------------------------------------------------------------------------
 * WHISPER PREMIUM
 * ------------------------------------------------------------------------ */

/** The upgrade card: crown tile, pitch, one gradient button through to /premium. */
export function AppHomePremium() {
  const styles = useStyles(makeStyles);
  const { gate, prompt } = useSignInGate();

  return (
    <View style={styles.premium}>
      <View style={styles.premiumHead}>
        <View style={styles.crown}>
          <Ionicons name="diamond-outline" size={20} color="#f0abfc" />
        </View>
        <View style={styles.premiumCopy}>
          <Text style={styles.premiumTitle}>Whisper Premium</Text>
          <Text style={styles.premiumBody}>Get more coins, images, and expressive ways to connect.</Text>
        </View>
      </View>
      <GradientButton
        label="Explore Premium"
        iconRight="arrow-forward"
        size="md"
        onPress={() => gate("To see Whisper Premium", () => {
          vibrate("tap");
          router.push(ROUTES.PREMIUM);
        })}
        style={styles.premiumCta}
      />
      {prompt}
    </View>
  );
}

/* ---------------------------------------------------------------------------
 * DISCOVER PEOPLE
 * ------------------------------------------------------------------------ */

/**
 * The suggestion card: `find_match_candidates` (the same RPC the web calls),
 * two rows, an add-friend button per row and a way through to the friends hub.
 * A tap on a row opens that profile, as the web's does.
 */
export function AppHomePeople() {
  const styles = useStyles(makeStyles);
  const { userId } = useSession();
  const { showToast } = useToast();
  const { gate, prompt } = useSignInGate();
  const [people, setPeople] = useState<MatchCandidate[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [requested, setRequested] = useState<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const { candidates } = await findMatchCandidates(0);
      if (cancelled) return;
      setPeople(candidates.filter((candidate) => candidate.profile_id !== userId).slice(0, 3));
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const add = useCallback(
    async (personId: string) => {
      if (!userId) {
        gate("To add friends", () => router.push(ROUTES.LOGIN));
        return;
      }
      vibrate("tap");
      setBusy(personId);
      const result = await sendFriendRequest(userId, personId);
      setBusy(null);
      if (result.ok) {
        setRequested((current) => new Set(current).add(personId));
        showToast("Friend request sent.", { variant: "success" });
        return;
      }
      if (result.rateLimited) {
        showToast("Slow down! You're sending friend requests too quickly. Try again shortly.", { variant: "warning" });
        return;
      }
      showToast(safeErrorMessage(result.error), { variant: "error" });
    },
    [gate, showToast, userId]
  );

  return (
    <View style={styles.people}>
      <Pressable
        style={styles.peopleHead}
        accessibilityRole="button"
        accessibilityLabel="Open friends"
        onPress={() => {
          vibrate("tap");
          router.push(ROUTES.FRIENDS);
        }}
      >
        <View style={styles.peopleIcon}>
          <Ionicons name="people-outline" size={17} color={COLORS.violet} />
        </View>
        <Text style={styles.peopleTitle}>Discover people</Text>
        <Ionicons name="arrow-forward" size={16} color={COLORS.subtle} />
      </Pressable>

      {people.length === 0 ? (
        /* The web's empty state, with its own way in — a private match scan is
           what fills this list, and the dashboard never leaves the slot blank. */
        <View style={styles.peopleEmpty}>
          <Text style={styles.peopleEmptyText}>Run a private match scan to find new people.</Text>
          <Pressable
            onPress={() =>
              gate("To find a match", () => {
                vibrate("tap");
                router.push(ROUTES.FRIENDS);
              })
            }
            accessibilityRole="button"
            accessibilityLabel="Find a match"
            style={({ pressed }) => [pressed && styles.pressed]}
          >
            <Text style={styles.peopleEmptyLink}>Find a match</Text>
          </Pressable>
        </View>
      ) : (
        people.map((person) => (
          <PersonRow
            key={person.profile_id}
            id={person.profile_id}
            activeRecent={person.active_recent}
            busy={busy === person.profile_id}
            requested={requested.has(person.profile_id)}
            onAdd={() => void add(person.profile_id)}
          />
        ))
      )}

      <View style={styles.peopleDivider} />

      <Pressable
        style={({ pressed }) => [styles.peopleFooter, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel="View friends and requests"
        onPress={() => {
          vibrate("tap");
          router.push(ROUTES.FRIENDS);
        }}
      >
        <Text style={styles.peopleFooterText}>View friends and requests</Text>
        <Ionicons name="arrow-forward" size={15} color={COLORS.violet} />
      </Pressable>
      {prompt}
    </View>
  );
}

function PersonRow({
  id,
  activeRecent,
  busy,
  requested,
  onAdd,
}: {
  id: string;
  activeRecent: boolean;
  busy: boolean;
  requested: boolean;
  onAdd: () => void;
}) {
  const styles = useStyles(makeStyles);
  const name = useAnonName(id);

  return (
    <View style={styles.personRow}>
      <Avatar authorId={id} size={34} ring={false} />
      <View style={styles.personCopy}>
        <Text style={styles.personName} numberOfLines={1}>{name}</Text>
        <Text style={styles.personSub} numberOfLines={1}>{activeRecent ? "Recently active" : "Suggested for you"}</Text>
      </View>
      <Pressable
        onPress={onAdd}
        disabled={busy || requested}
        accessibilityRole="button"
        accessibilityLabel={requested ? `Request sent to ${name}` : `Add ${name} as a friend`}
        style={({ pressed }) => [styles.addBtn, requested && styles.addBtnDone, pressed && styles.pressed]}
      >
        <Ionicons
          name={requested ? "checkmark" : "person-add-outline"}
          size={17}
          color={requested ? COLORS.success : COLORS.violet}
        />
      </Pressable>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    pressed: { opacity: 0.85 },

    listening: {
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 34,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: GLASS.tint === "dark" ? "rgba(124, 58, 237, 0.34)" : "rgba(109, 63, 224, 0.24)",
      backgroundColor: COLORS.card,
    },
    glowOuter: {
      width: 132,
      height: 132,
      borderRadius: 66,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: "rgba(124, 58, 237, 0.22)",
      backgroundColor: "rgba(124, 58, 237, 0.06)",
    },
    glowInner: {
      width: 88,
      height: 88,
      borderRadius: 44,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: "rgba(167, 139, 250, 0.28)",
      backgroundColor: "rgba(124, 58, 237, 0.12)",
    },
    listeningCaption: { marginTop: 18, color: COLORS.muted, fontSize: 11, fontWeight: "800", letterSpacing: 2.4 },

    premium: {
      borderRadius: 22,
      borderWidth: 1,
      borderColor: "rgba(192, 132, 252, 0.26)",
      backgroundColor: "#170a2c",
      padding: 16,
    },
    premiumHead: { flexDirection: "row", alignItems: "center", gap: 12 },
    crown: {
      width: 44,
      height: 44,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(255, 255, 255, 0.08)",
    },
    premiumCopy: { flex: 1, minWidth: 0 },
    premiumTitle: { color: "#ffffff", fontSize: 15, fontWeight: "800" },
    premiumBody: { marginTop: 4, color: "#c7c1db", fontSize: 12, lineHeight: 17 },
    premiumCta: { marginTop: 14 },

    people: {
      borderRadius: 22,
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: COLORS.card,
      padding: 14,
    },
    peopleHead: { flexDirection: "row", alignItems: "center", gap: 10 },
    peopleIcon: {
      width: 34,
      height: 34,
      borderRadius: 11,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(124, 58, 237, 0.22)",
      borderWidth: 1,
      borderColor: "rgba(124, 58, 237, 0.4)",
    },
    peopleTitle: { flex: 1, color: COLORS.text, fontSize: 14, fontWeight: "700" },
    personRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 14 },
    personCopy: { flex: 1, minWidth: 0 },
    personName: { color: COLORS.text, fontSize: 13.5, fontWeight: "700" },
    personSub: { marginTop: 2, color: COLORS.muted, fontSize: 11.5 },
    addBtn: {
      width: 40,
      height: 40,
      borderRadius: 13,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(124, 58, 237, 0.18)",
      borderWidth: 1,
      borderColor: "rgba(124, 58, 237, 0.4)",
    },
    addBtnDone: { backgroundColor: "rgba(52, 211, 153, 0.14)", borderColor: "rgba(52, 211, 153, 0.4)" },
    peopleDivider: { marginTop: 14, height: 1, backgroundColor: COLORS.border },
    peopleFooter: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingTop: 12 },
    peopleFooterText: { color: COLORS.violet, fontSize: 13, fontWeight: "700" },
    peopleEmpty: { paddingVertical: 16, paddingHorizontal: 6, alignItems: "center" },
    peopleEmptyText: { color: COLORS.muted, fontSize: 12.5, lineHeight: 18, textAlign: "center" },
    peopleEmptyLink: { marginTop: 6, color: COLORS.violet, fontSize: 12.5, fontWeight: "800" },
  });
