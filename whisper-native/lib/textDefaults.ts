import { useContext, useSyncExternalStore } from "react";
import { Text, TextInput } from "react-native";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const TextAncestor = require("react-native/Libraries/Text/TextAncestor").default as React.Context<boolean>;

import { COLORS, getPaletteVersion, subscribePalette } from "@/lib/theme";

/**
 * THEME-AWARE DEFAULT INK FOR EVERY <Text> AND <TextInput>
 *
 * React Native's default text colour is the platform's — black on Android —
 * regardless of the app's theme. Any label whose style forgot a `color`
 * (the Friends "Find a Match" pill, some tab labels, a few headings) therefore
 * rendered dark-on-dark in the dark theme. The web never has this problem: its
 * body colour cascades from `var(--theme-text)`.
 *
 * This is that cascade, once, for the whole app: the OUTERMOST <Text> gets
 * `COLORS.text` as its first (lowest-priority) style, so an explicit colour in
 * any style still wins, and nested <Text> keeps inheriting from its parent the
 * normal way (it is skipped via TextAncestor). Subscribing to the palette means
 * the default flips with the theme like everything else.
 *
 * Installed by importing this module once, at the root layout.
 */

type Renderable = { render: (props: Record<string, unknown>, ref: unknown) => React.ReactNode; __whisperInk?: boolean };

function usePaletteVersion(): number {
  return useSyncExternalStore(subscribePalette, getPaletteVersion, getPaletteVersion);
}

function patch(component: unknown, nestedAware: boolean) {
  const target = component as Renderable;
  if (!target || typeof target.render !== "function" || target.__whisperInk) return;
  const original = target.render;
  target.render = function WhisperInkRender(props, ref) {
    usePaletteVersion();
    const nested = nestedAware ? useContext(TextAncestor) : false;
    if (nested) return original.call(this, props, ref);
    return original.call(this, { ...props, style: [{ color: COLORS.text }, props.style] }, ref);
  };
  target.__whisperInk = true;
}

patch(Text, true);
patch(TextInput, false);

export {};
