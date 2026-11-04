import React from "react";
import {
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { GLASS, useStyles } from "@/lib/theme";
import { AUTH } from "./tokens";

/**
 * EDGE GLOW — retired app-wide across all themes; kept as a crisp 1px card
 * border frame so auth cards and glass cards keep their exact geometry without
 * any travelling rim light or glow bloom.
 */

type EdgeGlowProps = {
  children: React.ReactNode;
  radius?: number;
  thickness?: number;
  duration?: number;
  intensity?: number;
  bloom?: boolean;
  active?: boolean;
  colors?: readonly [string, string, ...string[]];
  cardBackground?: string;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  testID?: string;
};

export function EdgeGlow({
  children,
  radius = AUTH.radius,
  cardBackground,
  style,
  contentStyle,
  testID,
}: EdgeGlowProps) {
  const styles = useStyles(makeStyles);
  const isDark = GLASS.tint === "dark";
  const backdrop = cardBackground ?? (isDark ? AUTH.rimBackdrop : "rgba(255,255,255,0.9)");
  const innerRadius = Math.max(0, radius - 1);

  return (
    <View
      testID={testID}
      style={[
        styles.host,
        {
          borderRadius: radius,
          backgroundColor: backdrop,
          borderWidth: 1,
          borderColor: GLASS.card.border,
        },
        style,
      ]}
    >
      <View style={[styles.content, { borderRadius: innerRadius }, contentStyle]}>
        {children}
      </View>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    host: {
      overflow: "hidden",
    },
    content: {
      overflow: "hidden",
    },
  });
