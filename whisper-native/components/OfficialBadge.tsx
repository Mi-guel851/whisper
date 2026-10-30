import React, { useId } from "react";
import { StyleSheet, Text, View } from "react-native";
import Svg, { Defs, LinearGradient, Path, Stop } from "react-native-svg";

import { OFFICIAL_IDENTITY } from "@/lib/creator";

/**
 * THE OFFICIAL MARK — the web app's badge, drawn from the web app's own path.
 *
 * This used to be a gold star in a circle. The site's mark is not a star: it is
 * a sixteen-scallop seal filled with a four-stop amber gradient (a white check
 * cut through it), with the word OFFICIAL beside it where there is room. One
 * identity, two clients, so the geometry, the stops and the type are copied
 * here verbatim from `components/feed/OfficialBadge.tsx` and the `.official-*`
 * rules in `app/globals.css` — same path string, same `#FEF3C7 → #FCD34D →
 * #F59E0B → #B45309` ramp, same 2.5-stroke check, same uppercase 10px label.
 *
 * WHAT THIS IS NOT FOR
 *
 * Verified members keep the violet `VerifiedBadge`. This gold mark means "this
 * is Whisper speaking", and the role that earns it is written by the database
 * alone — see `lib/creator.ts`.
 */

/* The seal's outline: sixteen arcs, identical to the web's SEAL_PATH. */
const SEAL_PATH =
  "M12 2 A2.419 2.419 0 0 1 15.827 2.761 A2.419 2.419 0 0 1 19.071 4.929 " +
  "A2.419 2.419 0 0 1 21.239 8.173 A2.419 2.419 0 0 1 22 12 " +
  "A2.419 2.419 0 0 1 21.239 15.827 A2.419 2.419 0 0 1 19.071 19.071 " +
  "A2.419 2.419 0 0 1 15.827 21.239 A2.419 2.419 0 0 1 12 22 " +
  "A2.419 2.419 0 0 1 8.173 21.239 A2.419 2.419 0 0 1 4.929 19.071 " +
  "A2.419 2.419 0 0 1 2.761 15.827 A2.419 2.419 0 0 1 2 12 " +
  "A2.419 2.419 0 0 1 2.761 8.173 A2.419 2.419 0 0 1 4.929 4.929 " +
  "A2.419 2.419 0 0 1 8.173 2.761 A2.419 2.419 0 0 1 12 2 Z";

/* `.official-seal` is 16px, 14px when compact and 18px at md. */
const SEAL_SIZE: Record<"compact" | "sm" | "md", number> = { compact: 14, sm: 16, md: 18 };

function OfficialBadgeImpl({
  size = "compact",
  label = OFFICIAL_IDENTITY.badge,
}: {
  size?: "compact" | "sm" | "md";
  label?: string;
}) {
  const gradientId = `whisperOfficial${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const seal = SEAL_SIZE[size];
  const title = `${OFFICIAL_IDENTITY.name} ${label}`;

  return (
    <View accessibilityRole="image" accessibilityLabel={title} style={styles.row}>
      <View style={{ width: seal, height: seal }}>
        <Svg width={seal} height={seal} viewBox="0 0 24 24">
          <Defs>
            <LinearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor="#FEF3C7" />
              <Stop offset="0.34" stopColor="#FCD34D" />
              <Stop offset="0.68" stopColor="#F59E0B" />
              <Stop offset="1" stopColor="#B45309" />
            </LinearGradient>
          </Defs>
          <Path d={SEAL_PATH} fill={`url(#${gradientId})`} />
          <Path
            d="M7.6 12.5 10.7 15.6 16.6 9"
            fill="none"
            stroke="#fffdf7"
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      </View>
      {size !== "compact" ? (
        <Text style={[styles.label, size === "md" && styles.labelMd]} numberOfLines={1}>
          {label}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  /* `.official-badge`: inline, 0.28rem gap, never shrinks. */
  row: { flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 0 },
  /* `.official-label`: amber, 10px, weight 900, uppercase, 0.03em tracking. */
  label: { color: "#f59e0b", fontSize: 10, fontWeight: "900", letterSpacing: 0.3, textTransform: "uppercase" },
  labelMd: { fontSize: 11 },
});

/* MEMOIZED: this component renders on many screens, so a parent state
   tick must not repaint it when its props are unchanged. */
export const OfficialBadge = React.memo(OfficialBadgeImpl);

export default OfficialBadge;
