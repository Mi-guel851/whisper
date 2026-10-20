import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { LinearGradient } from "expo-linear-gradient";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { vibrate } from "@/lib/haptics";
import { BRAND_GRADIENT, COLORS, useStyles, withAlpha } from "@/lib/theme";

export { VerifiedBadge } from "../VerifiedBadge";

/**
 * The profile's cover banner.
 *
 * A 140px branded strip pinned to the very top of the profile, under the
 * status bar. The plate is the app's night canvas with the shared cyan → blue →
 * purple ramp brushed across it, so the cover belongs to the same colour story
 * as the avatar ring, the wallet pill and the primary CTAs beneath it.
 *
 * The top-right matte "Edit profile" pill opens the profile editor. The banner
 * body itself is tappable: cover photos are on the roadmap, and a placeholder
 * that says so beats a surface that looks broken because it does nothing.
 *
 * `EdgeGlow` keeps its export and its prop for the auth screens' header
 * treatment; the bloom it used to paint is retired with the rest of the glow
 * surface, so it renders nothing and the slot stays in the tree.
 */

/**
 * The cover plate is the brand ramp, not a second violet surface.
 *
 * The strip used to carry its own three-stop violet night (#0f0a2e → #1a0a3e →
 * #0a1428), which is why the profile read as a different product from the rest
 * of the app. It is Whisper's night canvas now (the same `#0a0814` the banner
 * has always been, so the always-white back arrow still has its contrast) with
 * the shared cyan → blue → purple ramp brushed across it at cover-level alpha:
 * cyan at the top-left, blue through the middle, purple at the bottom-right.
 *
 * The stops are `BRAND_GRADIENT` with alpha applied at module load — never a
 * hand-mixed copy — so the cover cannot drift from the buttons and the avatar
 * ring it sits above.
 */
const BANNER_NIGHT = "#0a0814";
const COVER_SHEEN = BRAND_GRADIENT.map((stop) => withAlpha(stop, 0.3)) as [
  string,
  string,
  ...string[],
];
const COVER_BASE = [BANNER_NIGHT, BANNER_NIGHT] as [string, string];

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
      {/* Base: the fixed night plate — always dark, in both themes, because the
         back arrow that sits on it is always white. */}
      <LinearGradient
        colors={COVER_BASE}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      {/* Accent: the shared brand ramp, brushed corner to corner. One pass,
         one accent — the cover is tinted by the ramp, never painted with it,
         so the banner still reads as night rather than as a bright plate. */}
      <LinearGradient
        colors={COVER_SHEEN}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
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
          <Ionicons name="pencil-outline" size={13} color={COLORS.textSoft} />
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
      backgroundColor: BANNER_NIGHT,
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
      backgroundColor: COLORS.surfaceSolid,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 20,
      paddingHorizontal: 14,
      paddingVertical: 7,
      zIndex: 3,
    },
    // A solid control with the theme's own ink — no gradient text, no ramp icon.
    editText: {
      fontSize: 12,
      fontWeight: "600",
      color: COLORS.text,
    },
  });
