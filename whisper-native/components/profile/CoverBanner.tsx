import { ProfileCoverArtwork } from "./ProfileCoverArtwork";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import { vibrate } from "@/lib/haptics";
import { COLORS, GLASS, useStyles } from "@/lib/theme";

export { VerifiedBadge } from "../VerifiedBadge";

/** Shared web profile cover: theme-aware static artwork and readable controls. */
export function CoverBanner({
  height = 140,
  onPress,
  overlay,
  showEdit = true,
  editLabel = "Edit profile",
  onEditPress,
  insetTop = 8,
  avatarUrl,
}: {
  height?: number;
  /** Tap on the banner body — the cover-photo placeholder. */
  onPress?: () => void;
  /** Absolutely-positioned row over the banner's top edge (pills, buttons). */
  overlay?: React.ReactNode;
  showEdit?: boolean;
  editLabel?: string;
  onEditPress?: () => void;
  /** Clear the status bar: pills start this far below the banner's top edge. */
  insetTop?: number;
  /** Owner's avatar, previewed as a decode-time blurred cover backdrop. */
  avatarUrl?: string | null;
}) {
  const styles = useStyles(makeStyles);

  return (
    <View style={[styles.banner, { height }]}>
      <ProfileCoverArtwork avatarUrl={avatarUrl} />

      {/* The cover-photo tap target sits under the pills. */}
      {onPress ? (
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={() => {
            vibrate("tap");
            onPress();
          }}
          accessibilityRole="button"
          accessibilityLabel="Change cover photo"
        />
      ) : null}

      <EdgeGlow />

      {overlay ? (
        <View style={[styles.overlayRow, { paddingTop: insetTop }]} pointerEvents="box-none">
          {overlay}
        </View>
      ) : null}

      {showEdit && onEditPress ? (
        <Pressable
          onPress={() => {
            vibrate("tap");
            onEditPress();
          }}
          style={[styles.editPill, { top: insetTop + 4, right: 12 }]}
          accessibilityRole="button"
          accessibilityLabel="Edit profile"
        >
          <Ionicons name="pencil-outline" size={13} color={GLASS.tint === "light" ? "#39266f" : "#ffffff"} />
          <Text style={styles.editText} numberOfLines={1}>{editLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/**
 * The cyan→purple seam under a header surface, with a soft bloom beneath it.
 * Shared by the profile banner and the auth screens' card headers, so the
 * brand reads as one product from sign-in onward.
 */
/** The cyan→purple seam with bloom is retired — glowing is off app-wide;
    callers keep the slot and the prop, nothing paints. */
export function EdgeGlow({ radius: _radius = 0 }: { radius?: number }) {
  return null;
}

const makeStyles = () =>
  StyleSheet.create({
    banner: {
      backgroundColor: COLORS.background,
      overflow: "hidden",
    },
    overlayRow: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 12,
      paddingTop: 8,
      zIndex: 2,
    },
    editPill: {
      position: "absolute",
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      overflow: "hidden",
      backgroundColor: GLASS.tint === "light" ? "rgba(255,255,255,0.76)" : "rgba(11,12,29,0.38)",
      borderWidth: 1,
      borderColor: GLASS.tint === "light" ? "rgba(76,53,151,0.16)" : "rgba(255,255,255,0.2)",
      borderRadius: 20,
      paddingHorizontal: 14,
      paddingVertical: 7,
      zIndex: 3,
    },
    // A solid control with the theme's own ink — no gradient text, no ramp icon.
    editText: {
      fontSize: 12,
      fontWeight: "600",
      color: GLASS.tint === "light" ? "#39266f" : "#ffffff",
    },
  });
