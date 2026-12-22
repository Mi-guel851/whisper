import { View } from "react-native";
import Svg, { Path } from "react-native-svg";

import OfficialBadge from "@/components/OfficialBadge";
import type { BadgeType } from "../../shared/membership";
import { useVerifiedBadgeType } from "@/lib/verified";

import { VERIFIED_BLUE, VERIFIED_WHITE, VERIFIED_MARK_PATH } from "../../shared/verifiedMark";

/** Flat verification seal; official identities retain their distinct gold mark. */
export function VerifiedBadge({
  size = 18,
  label,
  official = false,
  type,
  userId,
}: {
  size?: number;
  label?: string;
  official?: boolean;
  type?: BadgeType;
  userId?: string | null;
}) {
  const resolvedType = useVerifiedBadgeType(userId);
  const badgeType = userId ? resolvedType : type;
  const badgeSize = official ? Math.max(20, size) : size;

  if (!badgeType && !official) return null;

  if (official) {
    /* One official mark in the app: the web's gold seal, from `OfficialBadge`.
       Two different golds for the same identity was the bug. */
    return <OfficialBadge size={badgeSize >= 18 ? "md" : "sm"} label={label} />;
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
