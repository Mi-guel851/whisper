import type { ReactNode } from "react";
import { Platform, View, type StyleProp, type ViewStyle } from "react-native";
import { COLORS, GLASS, useStyles } from "@/lib/theme";

/** A small, static border-box shadow. Keep it outside clipped card content so
 * the lift never clips or turns text/icons into glowing shadow silhouettes. */
export function ProfileSurface({ children, radius = 18, style, enabled = true }: {
  children: ReactNode;
  radius?: number;
  style?: StyleProp<ViewStyle>;
  enabled?: boolean;
}) {
  const theme = useStyles(() => ({ surface: { backgroundColor: COLORS.surfaceSolid } }));
  const lift: ViewStyle = Platform.OS === "android" && Number(Platform.Version) < 28
    ? { elevation: 1 }
    : { boxShadow: [{ offsetX: 0, offsetY: 2, blurRadius: 6, spreadDistance: 0, color: GLASS.tint === "light" ? "rgba(25,35,65,0.09)" : "rgba(0,0,0,0.20)" }] };
  return <View accessible={false} pointerEvents="box-none" style={[{ borderRadius: radius }, enabled && theme.surface, enabled && lift, style]}>{children}</View>;
}
