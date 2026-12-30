import React, { useEffect, useRef } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";

import {
  beginTabSwipeYield,
  endTabSwipeYield,
  nextTabSwipeYieldId,
} from "@/lib/tabSwipeGate";

/**
 * WHISPER NATIVE — horizontal-child yield for the tab swipe.
 *
 * Wrap any horizontal surface that lives on a tab page — a rail/carousel
 * ScrollView, a chip row, a text input — and a touch that starts inside it
 * can never become a tab swipe: touch-down registers a touch-scoped block
 * in `lib/tabSwipeGate.ts`, and `TabSwipeNavigator` fails its pan before
 * activation while the block is held (it re-checks on touch-move, so the
 * JS touch-down only has to land before the finger travels the pan's
 * activation offset). Touch-up/cancel and unmount release the block.
 *
 * The wrapper is a plain View with passive touch notifications: it does not
 * claim the responder, so the child's own scrolling, pressing and text
 * selection behave exactly as unwrapped. It adds no layout of its own
 * unless `style` is passed.
 */
export function TabSwipeYield({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const idRef = useRef<string | null>(null);
  if (idRef.current === null) idRef.current = nextTabSwipeYieldId();
  const id = idRef.current;

  /* A rail recycled mid-touch must not wedge the gate shut. */
  useEffect(() => () => endTabSwipeYield(id), [id]);

  return (
    <View
      style={style}
      onTouchStart={() => beginTabSwipeYield(id)}
      onTouchEnd={() => endTabSwipeYield(id)}
      onTouchCancel={() => endTabSwipeYield(id)}
    >
      {children}
    </View>
  );
}
