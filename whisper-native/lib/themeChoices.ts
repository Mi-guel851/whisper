/**
 * THE THEME PICKER'S SOURCE OF TRUTH — the native twin of `lib/themes.ts`.
 *
 * The Appearance screen used to carry its own hand-written list, and the list
 * had drifted: it shipped "Deep Dark" / "Luminous" / "Follow the device", in a
 * different order from the website, with swatches that were not the web's. A
 * device preference is stored by id (`system | light | dark | mono`), so the
 * names were only ever display copy — which is exactly why nothing failed and
 * nobody noticed the two clients were describing the same four themes
 * differently.
 *
 * This module is now the one native copy: same ids, same order, same swatches
 * as the web picker, read in one place (`app/appearance.tsx`), and pinned
 * against `lib/themes.ts` by tests/mono-theme-parity.test.mjs. Two fields are
 * native-only and deliberately so: `blurb` gives a phone screen the one line
 * of explanation a desktop hover never needs, and `idle` is nothing at all —
 * the swatches themselves are byte-for-byte the web's.
 *
 * Renaming a theme here is a display change only. Adding or removing an `id`
 * is NOT: that would orphan a stored preference, so a new id must also land in
 * `lib/ThemeProvider.tsx` (`ThemePreference`, `isPreference`, the palette
 * resolution) and in the web provider before it is offered here.
 */
import type { ThemePreference } from "@/lib/ThemeProvider";

export type ThemeChoiceId = ThemePreference;

export type ThemeChoice = {
  /** The persisted preference id — never a label. */
  id: ThemeChoiceId;
  /** Exactly the web picker's name for the same id. */
  name: string;
  /** Three vertical bands, light → dark → accent, as the web draws them. */
  swatch: readonly [string, string, string];
  /** One line of native-only explanation under the name. */
  blurb: string;
};

/** The picker's order — identical to `themeList` on the web. */
export const THEME_CHOICES: readonly ThemeChoice[] = [
  {
    id: "system",
    name: "System",
    swatch: ["#FFFFFF", "#8B5CF6", "#000000"],
    blurb: "Follows your phone, light or dark.",
  },
  {
    id: "light",
    name: "Light",
    swatch: ["#FFFFFF", "#F5F5F5", "#EC4899"],
    blurb: "Paper white, ink-black type.",
  },
  {
    id: "dark",
    name: "Dark",
    swatch: ["#000000", "#111111", "#8B5CF6"],
    blurb: "The after-hours look, violet glow.",
  },
  {
    id: "mono",
    name: "Black & White",
    swatch: ["#000000", "#16181C", "#FFFFFF"],
    blurb: "No colour at all. Pure contrast.",
  },
] as const;
