import { createContext, createElement, useContext, useSyncExternalStore, type ReactNode } from "react";
import { Text, TextInput } from "react-native";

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
 * normal way. Subscribing to the palette means the default flips with the theme
 * like everything else.
 *
 * Installed by importing this module once, at the root layout.
 *
 * NESTING IS TRACKED WITH OUR OWN CONTEXT. This used to read React Native's
 * internal `TextAncestor` context through the deep import
 * `react-native/Libraries/Text/TextAncestor`, which React Native now
 * deprecates ("Deep imports from the 'react-native' package are
 * deprecated") and can remove in any release. The patched render below is
 * the only producer and the only consumer nesting needs: the outermost
 * patched <Text> provides `true` to its subtree, and any patched <Text>
 * that reads `true` knows it is nested and leaves inheritance alone.
 * A context provider renders no host view, so layout is unchanged.
 *
 * ONE PALETTE SUBSCRIPTION FOR THE WHOLE APP. Every patched <Text> used to
 * call `useSyncExternalStore(subscribePalette, …)` for itself: hundreds of
 * listeners registered and torn down as list rows mounted and recycled, all
 * to learn the same version number. `PaletteInkProvider` (mounted once at
 * the root, above the error boundary so the crash card is covered too) is
 * now the single subscriber and hands the version down by context; a
 * palette change re-renders context consumers exactly as the per-Text
 * subscriptions did, with no per-row listener churn. A <Text> rendered
 * outside the provider (a separate root, a test harness) falls back to
 * subscribing for itself, so the ink is never stale.
 */
const WhisperTextAncestor = createContext(false);
const PaletteVersionContext = createContext<number | null>(null);

const noopSubscribe = () => () => {};

export function PaletteInkProvider({ children }: { children: ReactNode }) {
  const version = useSyncExternalStore(subscribePalette, getPaletteVersion, getPaletteVersion);
  return createElement(PaletteVersionContext.Provider, { value: version }, children);
}

type Renderable = { render: (props: Record<string, unknown>, ref: unknown) => React.ReactNode; __whisperInk?: boolean };

function patch(component: unknown, nestedAware: boolean) {
  const target = component as Renderable;
  if (!target || typeof target.render !== "function" || target.__whisperInk) return;
  const original = target.render;
  target.render = function WhisperInkRender(props, ref) {
    /* Under the provider, the context value is the subscription: reading it
       re-renders this Text on a palette change, and the external store is
       given a no-op subscribe so no listener is registered. Outside the
       provider the Text subscribes for itself, as before. Hook order is
       identical either way. */
    const providedVersion = useContext(PaletteVersionContext);
    useSyncExternalStore(
      providedVersion === null ? subscribePalette : noopSubscribe,
      getPaletteVersion,
      getPaletteVersion
    );
    const nested = nestedAware ? useContext(WhisperTextAncestor) : false;
    if (nested) return original.call(this, props, ref);
    const inked = original.call(this, { ...props, style: [{ color: COLORS.text }, props.style] }, ref);
    return nestedAware
      ? createElement(WhisperTextAncestor.Provider, { value: true }, inked)
      : inked;
  };
  target.__whisperInk = true;
}

patch(Text, true);
patch(TextInput, false);
