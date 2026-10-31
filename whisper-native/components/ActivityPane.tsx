import React from "react";
import { StyleSheet, View } from "react-native";

/** Keep each virtual list's geometry and offset alive without drawing or
 * exposing the inactive inbox to touches or accessibility traversal. */
export const ActivityPane = React.memo(function ActivityPane({ active, children, testID }: {
  active: boolean; children: React.ReactNode; testID: string;
}) {
  return <View testID={testID} pointerEvents={active ? "auto" : "none"}
    accessibilityElementsHidden={!active} importantForAccessibility={active ? "auto" : "no-hide-descendants"}
    style={[StyleSheet.absoluteFill, { opacity: active ? 1 : 0 }]}>{children}</View>;
}, (previous, next) => previous.active === next.active && previous.testID === next.testID &&
  (!next.active || previous.children === next.children));
