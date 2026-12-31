import { StyleSheet, Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import type { PublicBadgeType } from "@/lib/verification";
import { useVerifiedBadgeType } from "@/lib/verified";
import { COLORS, useStyles } from "@/lib/theme";

import {
  VERIFIED_BLUE,
  VERIFIED_GOLD,
  VERIFIED_WHITE,
  VERIFIED_MARK_PATH,
} from "../../shared/verifiedMark";

/**
 * The verification seal, rendered purely from badge-tier data.
 *
 * `official` (the claimed official account's tier, migration 202612310007)
 * wears the same flat rosette in gold (`VERIFIED_GOLD`, shared verbatim with
 * the web) with the word "Official" beside it; `white`/`blue` wear the flat
 * mark alone. Nothing here knows or assumes whose badge it is — no name,
 * handle or picture is hardcoded for any tier, and a caller cannot force the
 * gold mark: it appears only when the server-returned tier says `official`.
 *
 * The label ink is the theme text colour, so it can never vanish against
 * either black canvas (dark or mono); the gold itself clears 3:1 on both.
 */
export function VerifiedBadge({
  size = 18,
  label,
  type,
  userId,
}: {
  size?: number;
  label?: string;
  type?: PublicBadgeType;
  userId?: string | null;
}) {
  const styles = useStyles(makeStyles);
  const resolvedType = useVerifiedBadgeType(userId);
  const badgeType = userId ? resolvedType : type;

  if (!badgeType) return null;

  if (badgeType === "official") {
    const seal = Math.max(18, size);
    return (
      <View
        accessibilityRole="image"
        accessibilityLabel={label ?? "Official account badge"}
        style={styles.officialRow}
      >
        <View style={{ width: seal, height: seal }}>
          <Svg width={seal} height={seal} viewBox="0 0 24 24">
            <Path d={VERIFIED_MARK_PATH} fill={VERIFIED_GOLD} fillRule="evenodd" clipRule="evenodd" />
          </Svg>
        </View>
        <Text
          style={[styles.officialLabel, seal >= 28 && styles.officialLabelLarge]}
          numberOfLines={1}
        >
          Official
        </Text>
      </View>
    );
  }

  return (
    <View
      accessibilityRole="image"
      accessibilityLabel={label ?? (badgeType === "white" ? "White badge verified on Whisper" : "Blue badge verified on Whisper")}
      style={{ width: size, height: size, flexShrink: 0 }}
    >
      <Svg width={size} height={size} viewBox="0 0 24 24">
        <Path
          d={VERIFIED_MARK_PATH}
          fill={badgeType === "white" ? VERIFIED_WHITE : VERIFIED_BLUE}
          fillRule="evenodd"
          clipRule="evenodd"
        />
      </Svg>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    officialRow: { flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 0 },
    officialLabel: {
      color: COLORS.text,
      fontSize: 11,
      fontWeight: "800",
      letterSpacing: 0.2,
    },
    officialLabelLarge: { fontSize: 14 },
  });
