import { Text, View } from "react-native";

import OfficialBadge from "@/components/OfficialBadge";
import type { BadgeType } from "../../shared/membership";
import { useVerifiedBadgeType } from "@/lib/verified";

/**
 * The moderator-approved Verified mark.
 *
 * A filled disc with a solid check — the real verified badge, not the old
 * sixteen-scallop SVG seal. The disc is a View and the check is a glyph, so
 * nothing here is drawn as an SVG path. Blue is the Premium / Gold track;
 * white is the Gold track, a light disc with a dark check.
 *
 * The official Whisper identity keeps its own gold mark. The caller must
 * identify that identity from trusted profile/feed data rather than an
 * editable display name.
 */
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
  const badgeType = resolvedType ?? type ?? "blue";
  const badgeSize = official ? Math.max(20, size) : size;

  if (userId && !resolvedType && !official) return null;

  if (official) {
    /* One official mark in the app: the web's gold seal, from `OfficialBadge`.
       Two different golds for the same identity was the bug. */
    return <OfficialBadge size={badgeSize >= 18 ? "md" : "sm"} label={label} />;
  }

  const white = badgeType === "white";
  const disc = white ? "#f8fafc" : "#1d9bf0";
  const check = white ? "#0f1419" : "#ffffff";

  return (
    <View
      accessibilityRole="image"
      accessibilityLabel={label ?? (white ? "White badge verified on Whisper" : "Blue badge verified on Whisper")}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: disc,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      <Text
        allowFontScaling={false}
        style={{
          color: check,
          fontSize: Math.max(8, Math.round(size * 0.62)),
          lineHeight: size,
          fontWeight: "800",
          textAlign: "center",
          includeFontPadding: false,
        }}
      >
        ✓
      </Text>
    </View>
  );
}
