import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { BLUR_METHOD } from "@/lib/blur";
import { vibrate } from "@/lib/haptics";
import { GLASS, useStyles } from "@/lib/theme";

/**
 * The profile's cover banner.
 *
 * A 120px branded strip pinned to the very top of the profile, under the
 * status bar. The base is a fixed three-stop night gradient; the life comes
 * from two radial glow blobs that breathe on a slow 6s scale loop
 * (1.0 → 1.12 → 1.0), phase-offset so they never pulse in lockstep —
 * two blobs in unison read as a bug, two blobs breathing apart read as light.
 *
 * The top-right glass "Edit profile" pill opens the profile editor. The banner
 * body itself is tappable: cover photos are on the roadmap, and a placeholder
 * that says so beats a surface that looks broken because it does nothing.
 *
 * `EdgeGlow` is exported for the auth screens' header treatment: a two-pixel
 * cyan→purple seam with a soft bloom under it, the signature this is the same
 * product the sign-in screen promised.
 */

const BANNER_STOPS = ["#0f0a2e", "#1a0a3e", "#0a1428"] as [string, string, string];

/** One pulse: 3s out, 3s back — a 6-second loop, per the profile spec. */
export function CoverBanner({
  height = 140,
  onPress,
  overlay,
  showEdit = true,
  editLabel = "Edit profile",
  onEditPress,
  insetTop = 8,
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
}) {
  const styles = useStyles(makeStyles);

  return (
    <View style={[styles.banner, { height }]}>
      {/* Base: the fixed night gradient. The breathing glow blobs are retired
         app-wide with the rest of the glow surface. */}
      <LinearGradient
        colors={BANNER_STOPS}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />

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
          <BlurView
            intensity={GLASS.blurIntensity}
            tint={GLASS.tint}
            experimentalBlurMethod={BLUR_METHOD}
            style={StyleSheet.absoluteFill}
          />
          <Ionicons name="pencil-outline" size={13} color="rgba(255,255,255,0.92)" />
          <Text style={styles.editText}>{editLabel}</Text>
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

/**
 * The small gradient tick beside a verified name — 18×18, cyan→purple, white
 * check. Only ever rendered from server-computed verification state; nothing
 * on the client can set it (see `my_verification_status`).
 */
export function VerifiedBadge({ size = 18 }: { size?: number }) {
  const styles = useStyles(makeStyles);
  return (
    <LinearGradient
      colors={["#22d3ee", "#a855f7"]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[styles.verifyBadge, { width: size, height: size, borderRadius: size / 2 }]}
    >
      <Ionicons name="checkmark" size={size * 0.66} color="#ffffff" />
    </LinearGradient>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    banner: {
      backgroundColor: "#0a0814",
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
      backgroundColor: "rgba(10,8,20,0.38)",
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.18)",
      borderRadius: 20,
      paddingHorizontal: 14,
      paddingVertical: 7,
      zIndex: 3,
    },
    editText: {
      fontSize: 12,
      color: "rgba(255,255,255,0.85)",
      fontWeight: "600",
    },
    verifyBadge: {
      alignItems: "center",
      justifyContent: "center",
    },
  });
