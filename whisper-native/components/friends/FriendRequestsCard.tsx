import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { LinearGradient } from "expo-linear-gradient";
import { StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import { Avatar } from "@/components/Avatar";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { vibrate } from "@/lib/haptics";
import { COLORS, GLASS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, useStyles } from "@/lib/theme";

/** The discover-page request summary from the web Friends hub. */
export default function FriendRequestsCard({
  count,
  names,
  ids,
  verifiedIds,
  onOpen,
}: {
  count: number;
  names: string[];
  ids: string[];
  verifiedIds: ReadonlySet<string>;
  onOpen: () => void;
}) {
  const styles = useStyles(makeStyles);
  if (count <= 0) return null;

  const headline = count === 1 ? "1 friend request" : `${count} friend requests`;
  const detail =
    names.length === 0
      ? "Someone wants to connect with you."
      : count === 1
        ? `${names[0]} wants to connect with you.`
        : `${names[0]} and ${count - 1} other${count === 2 ? "" : "s"} want to connect.`;

  return (
    <Pressable
      onPress={() => {
        vibrate("tap");
        onOpen();
      }}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`Review ${headline}. ${detail}`}
    >
      <LinearGradient
        pointerEvents="none"
        colors={["rgba(34,211,238,0.12)", "rgba(168,85,247,0.12)"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <View style={styles.faces}>
        {ids.slice(0, 3).map((id, index) => (
          <View key={`${id}-${index}`} style={[styles.face, { zIndex: ids.length - index }]}>
            <Avatar authorId={id} size={44} ring={false} />
            {verifiedIds.has(id) ? <View style={styles.faceVerified}><VerifiedBadge size={14} userId={id} /></View> : null}
          </View>
        ))}
      </View>
      <View style={styles.copy}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>{headline}</Text>
          <View style={styles.pulse} />
        </View>
        <Text style={styles.detail} numberOfLines={2}>{detail}</Text>
      </View>
      <LinearGradient colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={styles.review}>
        <Ionicons name="person-add-outline" size={14} color={COLORS.contrast} />
        <Text style={styles.reviewText}>Review</Text>
        <Ionicons name="chevron-forward" size={14} color={COLORS.contrast} />
      </LinearGradient>
    </Pressable>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    card: {
      minHeight: 78,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      marginBottom: 18,
      paddingHorizontal: 12,
      paddingVertical: 11,
      borderRadius: 18,
      overflow: "hidden",
      backgroundColor: GLASS.card.bg,
      borderWidth: 1,
      borderColor: GLASS.card.border,
    },
    pressed: { opacity: 0.82, transform: [{ scale: 0.985 }] },
    faces: { flexDirection: "row", alignItems: "center", width: 72, paddingLeft: 1 },
    face: { position: "relative", marginRight: -12 },
    faceVerified: { position: "absolute", top: -3, right: -3 },
    copy: { flex: 1, minWidth: 0, gap: 3 },
    titleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
    title: { color: COLORS.text, fontSize: 13.5, fontWeight: "900" },
    pulse: { width: 6, height: 6, borderRadius: 3, backgroundColor: GRADIENT_COLORS[1] },
    detail: { color: COLORS.muted, fontSize: 11.5, lineHeight: 16 },
    review: {
      flexDirection: "row",
      alignItems: "center",
      gap: 3,
      paddingHorizontal: 9,
      paddingVertical: 8,
      borderRadius: 999,
    },
    reviewText: { color: COLORS.contrast, fontSize: 11.5, fontWeight: "800" },
  });
