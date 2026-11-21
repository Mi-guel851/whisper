/**
 * Chat bubble styles — the PURE core (no React Native, no Supabase).
 *
 * The catalogue, ids, labels and the stored-value migration: everything that
 * must stay identical between the server (valid_bubble_styles), the web app
 * (lib/bubbleStyle.ts) and this app, with nothing that needs a device to
 * verify. The side-effect layer (RPCs, wallet) is lib/bubbleStyle.ts.
 */

export type BubbleStyleKey = "aurora" | "midnight" | "violet" | "ember" | "mint" | "glass";

export type BubbleStyle = {
  key: BubbleStyleKey;
  label: string;
  /** One-line description for the picker. */
  blurb: string;
  /** The outgoing-bubble gradient. */
  colors: [string, string];
  /** The aurora default is free for everyone; every other style is 5 coins
   * the first time, free to restore afterwards. */
  free: boolean;
};

export const BUBBLE_STYLES: BubbleStyle[] = [
  {
    key: "aurora",
    label: "Aurora",
    blurb: "Whisper's classic violet. Free for everyone.",
    colors: ["#8B5CF6", "#EC4899"],
    free: true,
  },
  {
    key: "midnight",
    label: "Midnight",
    blurb: "Deep navy, quiet and low-light friendly.",
    colors: ["#2563EB", "#16233F"],
    free: false,
  },
  {
    key: "violet",
    label: "Violet",
    blurb: "A brighter violet with a cyan edge.",
    colors: ["#7C3AED", "#22D3EE"],
    free: false,
  },
  {
    key: "ember",
    label: "Ember",
    blurb: "Warm amber for conversations that run hot.",
    colors: ["#F97316", "#7C2D12"],
    free: false,
  },
  {
    key: "mint",
    label: "Mint",
    blurb: "Cool green — calm on the eyes at night.",
    colors: ["#34D399", "#0F3D33"],
    free: false,
  },
  {
    key: "glass",
    label: "Glass",
    blurb: "Translucent frost with a fine light edge.",
    colors: ["rgba(255,255,255,0.42)", "rgba(255,255,255,0.16)"],
    free: false,
  },
];

export function isBubbleStyleKey(value: unknown): value is BubbleStyleKey {
  return BUBBLE_STYLES.some((style) => style.key === value);
}

export function bubbleStyleOf(key: string | null | undefined): BubbleStyle {
  return BUBBLE_STYLES.find((style) => style.key === key) ?? BUBBLE_STYLES[0];
}

/** The web uses flat, theme-aware surfaces, not a dark gradient in light mode.
 * Keep the price/catalogue untouched; cache the 18 presentation variants so a
 * recycled row receives the same tuple rather than a new prop on each render. */
const themedStyles = new Map<string, BubbleStyle>();
export function bubbleStyleForTheme(key: string | null | undefined, theme: string): BubbleStyle {
  const base = bubbleStyleOf(key), token = `${base.key}:${theme === "light" ? "light" : theme === "mono" ? "mono" : "dark"}`;
  const cached = themedStyles.get(token); if (cached) return cached;
  const light = theme === "light";
  /* Dark fills used to sit a few steps above black (`#2A2142`, `#16233F`…),
     which on the black chat canvas read as dead. Each style is now bright
     enough to read as a coloured bubble, and still dark enough for white ink. */
  const palette: Record<Exclude<BubbleStyleKey, "glass">, [string, string]> = {
    aurora: ["#4C3D78", "#E5DDFB"], midnight: ["#2E4E86", "#DBE7FB"],
    violet: ["#5B3D96", "#E6D9FF"], ember: ["#8A4A28", "#FBE8D3"], mint: ["#1F6B5C", "#D8F3E8"],
  };
  const fill = base.key === "glass" ? null : theme === "mono" && base.key === "aurora" ? "#272C30" : palette[base.key][light ? 1 : 0];
  const style: BubbleStyle = { ...base, colors: fill ? [fill, fill] : base.colors };
  themedStyles.set(token, style); return style;
}

/** Maps a stored choice from the pre-market local palette onto the market's.
 * The old looks were free local toggles the server never knew; under the
 * purchase they are the market's styles, and anything that was never bought
 * resolves to the free default — never to a style the account does not own. */
export function migrateBubbleStyleKey(stored: string | null): BubbleStyleKey {
  if (stored === "violet") return "violet";
  if (stored === "night") return "midnight";
  /* "default", "ocean", "rose" and anything stale resolve to aurora. */
  return "aurora";
}
