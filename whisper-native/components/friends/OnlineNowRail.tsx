import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import { Avatar } from "@/components/Avatar";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { vibrate } from "@/lib/haptics";
import { COLORS, GLASS, useStyles } from "@/lib/theme";

export type OnlineRailPerson = {
  id: string;
  name: string;
  avatarUrl?: string | null;
};

/**
 * The web Friends hub's glanceable online rail. Friends lead the row, and the
 * remaining online people collapse into one hand-off tile for the Active tab.
 */
export default function OnlineNowRail({
  people,
  verifiedIds,
  moreCount,
  onOpen,
  onSeeAll,
  busyId = null,
}: {
  people: OnlineRailPerson[];
  verifiedIds: ReadonlySet<string>;
  moreCount: number;
  onOpen: (id: string) => void;
  onSeeAll: () => void;
  busyId?: string | null;
}) {
  const styles = useStyles(makeStyles);
  const total = people.length + moreCount;

  if (total === 0) return null;

  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <View style={styles.sectionTitleRow}>
          <View style={styles.liveDot} />
          <Text style={styles.sectionTitle}>Online now</Text>
          <Text style={styles.sectionCount}>{total} {total === 1 ? "person" : "people"}</Text>
        </View>
        <Pressable
          onPress={() => {
            vibrate("tap");
            onSeeAll();
          }}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="See all online people"
        >
          <Text style={styles.sectionAction}>See all</Text>
        </Pressable>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.rail}
        keyboardShouldPersistTaps="handled"
      >
        {people.map((person) => (
          <Pressable
            key={person.id}
            onPress={() => {
              if (busyId === person.id) return;
              vibrate("tap");
              onOpen(person.id);
            }}
            disabled={busyId === person.id}
            style={({ pressed }) => [styles.tile, pressed && styles.tilePressed]}
            accessibilityRole="button"
            accessibilityLabel={`Message ${person.name}${verifiedIds.has(person.id) ? ", verified" : ""}`}
          >
            <View style={styles.avatarWrap}>
              <Avatar authorId={person.id} imageUrl={person.avatarUrl} size={58} />
              <View style={styles.onlineBadge} />
            </View>
            <View style={styles.nameRow}>
              <Text style={styles.name} numberOfLines={1}>{person.name}</Text>
              {verifiedIds.has(person.id) ? <VerifiedBadge size={13} userId={person.id} /> : null}
            </View>
          </Pressable>
        ))}

        {moreCount > 0 ? (
          <Pressable
            onPress={() => {
              vibrate("tap");
              onSeeAll();
            }}
            style={({ pressed }) => [styles.tile, pressed && styles.tilePressed]}
            accessibilityRole="button"
            accessibilityLabel={`See ${moreCount} more people online`}
          >
            <View style={styles.moreCircle}>
              <Ionicons name="people-outline" size={17} color={COLORS.violet} />
              <Text style={styles.moreText}>+{moreCount}</Text>
            </View>
            <Text style={styles.name}>more</Text>
          </Pressable>
        ) : null}
      </ScrollView>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    section: { marginBottom: 18 },
    sectionHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 3,
      marginBottom: 10,
    },
    sectionTitleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
    liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: COLORS.success },
    sectionTitle: { color: COLORS.text, fontSize: 16, fontWeight: "900" },
    sectionCount: { color: COLORS.muted, fontSize: 12, fontWeight: "700" },
    sectionAction: { color: COLORS.cyan, fontSize: 12.5, fontWeight: "800" },
    rail: { gap: 13, paddingHorizontal: 2, paddingBottom: 2 },
    tile: { width: 68, alignItems: "center", gap: 5 },
    tilePressed: { opacity: 0.72, transform: [{ scale: 0.96 }] },
    avatarWrap: { position: "relative" },
    onlineBadge: {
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
    moreCircle: {
      width: 58,
      height: 58,
      borderRadius: 29,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: GLASS.buttonSecondary.bg,
      borderWidth: 1,
      borderColor: GLASS.buttonSecondary.border,
      gap: 1,
    },
    moreText: { color: COLORS.violet, fontSize: 13, fontWeight: "900" },
    nameRow: { width: 68, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 2 },
    name: { maxWidth: 53, flexShrink: 1, color: COLORS.muted, fontSize: 11, fontWeight: "700", textAlign: "center" },
  });
