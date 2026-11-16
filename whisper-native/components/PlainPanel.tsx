import { StyleSheet, View, type ViewProps } from "react-native";
import { COLORS, useStyles } from "@/lib/theme";
/** Opaque repeated rows/cards: no BlurView, target or offscreen glass layer. */
export function PlainPanel({ style, variant: _variant, ...props }: ViewProps & { variant?: string }) {
  const styles = useStyles(makeStyles);
  return <View {...props} style={[styles.panel, style, styles.fill]} />;
}
const makeStyles = () => StyleSheet.create({
  panel: { borderWidth: StyleSheet.hairlineWidth, borderColor: COLORS.border, overflow: "hidden" },
  fill: { backgroundColor: COLORS.surfaceSolid },
});
