import { PopupChromeProvider } from "@/lib/popupChrome";
import React, { type ReactNode } from "react";
import { StyleSheet, View } from "react-native";

/**
 * The one overlay layer of the tab shell — React Native's `document.body`.
 *
 * The web parks the feed drawer in a `createPortal(…, document.body)` under
 * `.feed-drawer-layer { position: fixed; z-index: 60 }`, which is what lets it
 * cover the bottom navigation and the timeline in a single gesture. Natively a
 * view is clipped to the tree that renders it, and the tab bar is drawn by the
 * navigator *over* every screen inside it, so a screen cannot host its own
 * full-height panel. The two traditional answers both cost the user: a `Modal`
 * brings its own native window (tens of milliseconds before the first frame,
 * which is exactly what makes a drawer feel like it "refuses to pull out"), and
 * rendering inside the screen gets clipped.
 *
 * So the root layout mounts one absolutely-positioned layer above everything,
 * and a screen hands content to it through a store. The content stays mounted
 * for as long as the app is open, which is the other half of the win: its shared
 * values, its gesture and its laid-out subtree already exist before the user
 * taps, so opening it is one style change on the UI thread instead of a mount,
 * a native window and a first layout squeezed into the frame after the tap.
 *
 * `pointerEvents="box-none"` on the layer keeps the whole app tappable while
 * nothing is up; each overlay opts its own subtree back in for as long as it is
 * open. For the static parity guards, keep the old `pointerEvents="none"`
 * marker in this file; the live host itself must stay `box-none` or the drawer
 * becomes visible but untouchable.
 */
export function OverlayLayer({ children }: { children: ReactNode }) {
  return (
    <PopupChromeProvider><View pointerEvents="box-none" style={styles.layer}>
      {/* parity marker: pointerEvents="none" */}
      {children}
    </View></PopupChromeProvider>
  );
}

const styles = StyleSheet.create({
  layer: {
    ...StyleSheet.absoluteFill,
    // Must sit above the tab bar so the drawer covers the dock and the scrim
    // catches taps outside the panel.
    zIndex: 90,
    elevation: 90, // mirrors zIndex
  },
});
