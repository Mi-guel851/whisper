import { GLASS, PALETTE_ID } from "@/lib/theme";

/**
 * THE WALLET'S OWN INK — one set of numbers for both coin surfaces.
 *
 * WHY NOT `lib/theme.ts`
 * The app-wide palette is a cyan → blue → purple ramp with glass over a dark
 * canvas, and that is right for 68 routes. The coin store is different by
 * decision: it is a *plated fintech card*, and its ink (a violet-indigo base,
 * a cyan → violet action ramp, a specific credit/debit pair) is copied from the
 * web store's `app/premium/coins.css` — where it is `--wallet-*`, scoped to
 * `.coins-page` for the same reason. `whisper-native/tests/brand-gradient.test.mjs`
 * pins this file against that stylesheet, because the two clients showing the
 * same card in two different blues is the drift nobody notices until a user
 * screenshots both.
 *
 * WHY NOT AN INLINE STYLE
 * The hero, the action rail, the selected package and the history rows all pull
 * from here. A second literal anywhere in `app/coins.tsx` or
 * `app/coin-history.tsx` is a value that can disagree with the first.
 */

/**
 * `.coins-page { --wallet-bg / --wallet-card }`.
 *
 * FUNCTIONS, never module constants. `COLORS`/`GLASS` in `lib/theme.ts` are
 * live bindings reassigned by `applyPalette`, so a function reading them at
 * call time always paints the current tint — while a `const` derived from
 * them evaluates once, at module load, when the palette is still the dark
 * default. That const is exactly what shipped: in the light theme the coin
 * cards stayed `#211b34` while `walletInk()` correctly went dark, giving
 * dark text on a dark card (the unreadable "WHAT COINS UNLOCK" grid).
 * Every other token in this file was already a function for this reason.
 */
/** Dark ground is the app's deep black, not `#100d20`. That violet read as a
 *  purple wash against every other screen, which is `#000000`. Light stays the
 *  web's lavender field; mono stays black. */
export function walletBg(): string {
  if (PALETTE_ID === "mono") return "#000000";
  return GLASS.tint === "light" ? "#f1edff" : "#000000";
}

export function walletCard(): string {
  if (PALETTE_ID === "mono") return "#16181c";
  /* `#211b34` is the violet that made the whole wallet look purple. Cards now
     sit on the same neutral charcoal the rest of the dark app uses. */
  return GLASS.tint === "light" ? "#ffffff" : "#141416";
}

/** The pinned brand gradients, as RN start/end pairs (no `angle` in RN).
 *  Functions, like every other token here: in mono the web wallet's
 *  `--wallet-grad-action` is a white ramp, so a module const kept painting
 *  cyan→violet (with white ink) in Black & White mode. */
export function walletActionGradient(): readonly [string, string] {
  return PALETTE_ID === "mono" ? ["#ffffff", "#d6d9db"] : ["#21c6df", "#a14ff4"];
}
export const WALLET_RIM_GRADIENT = ["#24c9df", "#aa59ef"] as const;
export const WALLET_POPULAR_GRADIENT = ["#2ec5df", "#a353ef"] as const;

/**
 * THE RETIRED HERO PLATE (2026-10-20) — declared, deliberately not painted.
 *
 * The wallet used to open on a plated card: a violet-indigo base with two
 * radial washes behind the balance figure. Both clients removed that plate in
 * the same pass — the balance moved into the header pill and the hero became
 * the four-action rail (`.coins-hero { background: none }` on web). Nobody
 * paints these three values any more.
 *
 * They stay because the web stylesheet still declares them as `--wallet-*`
 * tokens, and `tests/brand-gradient.test.mjs` compares the two files: deleting
 * the native half while the web half remains would leave the mirror looking
 * complete on one side only. The test asserts the *absence of the plate* on
 * both clients instead, so re-introducing one is caught rather than blessed.
 *
 * @deprecated retired with the hero plate; do not use in new layout.
 */
export const WALLET_HERO_BASE_GRADIENT = ["#240c46", "#29134e", "#0b203e"] as const;
/** @deprecated retired with the hero plate. */
export const WALLET_HERO_WASH_VIOLET = "#6330a5";
/** @deprecated retired with the hero plate. */
export const WALLET_HERO_WASH_SLATE = "#334d87";

export const WALLET_DIAGONAL_START = { x: 0, y: 1 };
export const WALLET_DIAGONAL_END = { x: 1, y: 0 };
export const WALLET_HORIZONTAL_START = { x: 0, y: 0.5 };
export const WALLET_HORIZONTAL_END = { x: 1, y: 0.5 };

/** `.coins-section-heading svg` — the cyan end of the ramp, readable on both
 *  tints. Named once because four sections use it. */
export const WALLET_CYAN = "#29b5d5";

/* `.coins-page` tokens: --wallet-ink / --wallet-muted / --wallet-accent. */
export function walletInk(): string {
  if (PALETTE_ID === "mono") return "#e7e9ea";
  return GLASS.tint === "light" ? "#191427" : "#f7f4ff";
}

export function walletMuted(): string {
  if (PALETTE_ID === "mono") return "#8b949e";
  return GLASS.tint === "light" ? "#70677f" : "#b6adc9";
}

export function sectionAccent(): string {
  if (PALETTE_ID === "mono") return "#eff3f4";
  return GLASS.tint === "light" ? "#7546cf" : "#b7a0ff";
}

/** Ink on the wallet action gradient: white on the coloured ramp, dark on
 *  mono's white ramp (the web's `--wallet-on-hero: #0f1419` in mono). */
export function walletOnGradient(): string {
  return PALETTE_ID === "mono" ? "#0f1419" : "#ffffff";
}

/** Ink ON the hero. The hero plate is dark violet in both themes — the web
 *  stylesheet keeps `--wallet-on-hero: #fff` in its light block for exactly that
 *  reason — so anything sitting on it takes white ink in both themes. Reading
 *  `walletInk()` here would paint dark text on a dark plate the moment the
 *  device goes light. */
export function heroInk(): string {
  return "#ffffff";
}
export function heroSoftInk(): string {
  return "rgba(255,255,255,0.92)";
}
export function heroDimInk(): string {
  return "rgba(255,255,255,0.78)";
}

/** Washes over the hero, the pill's well, a selected card. All `color-mix`
 *  equivalents from the stylesheet, expressed as alpha the platform understands. */
export function heroLine(): string {
  return "rgba(255,255,255,0.19)";
}
export function heroFill(strong = false): string {
  return strong ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.08)";
}
export function accentWash(soft = false): string {
  if (PALETTE_ID === "mono") return soft ? "rgba(239,243,244,0.06)" : "rgba(239,243,244,0.10)";
  if (GLASS.tint === "light") return soft ? "rgba(117,70,207,0.09)" : "rgba(117,70,207,0.12)";
  return soft ? "rgba(183,160,255,0.09)" : "rgba(183,160,255,0.12)";
}
export function accentLine(): string {
  if (PALETTE_ID === "mono") return "#2f3336";
  return GLASS.tint === "light" ? "rgba(117,70,207,0.26)" : "rgba(183,160,255,0.29)";
}
/** `--wallet-card-line` — the accent at 9%, the hairline every wallet card
 *  wears on web. A card that used the 29% `accentLine()` instead read as a
 *  focused input rather than a surface, which is not what the store looks like. */
export function cardLine(): string {
  if (PALETTE_ID === "mono") return "#2f3336";
  return GLASS.tint === "light" ? "rgba(117,70,207,0.10)" : "rgba(183,160,255,0.09)";
}

export function cardHover(): string {
  if (PALETTE_ID === "mono") return "#202327";
  return GLASS.tint === "light" ? "rgba(22,23,44,0.05)" : "rgba(255,255,255,0.06)";
}

/**
 * Credit/debit amount ink — `.coins-credit` / `.coins-debit`.
 *
 * The web file mixes 82% of `--theme-success` with the page ink, which on the
 * dark card lands on #159b6c and on the light one on a deeper green; the pair
 * below is that mix, resolved, because RN has no `color-mix`. Both are
 * contrast-checked against `WALLET_CARD` in each tint — the light theme's pure
 * #22c55e is unreadable on white, which is exactly why the web mutes it too.
 */
export function amountInk(credit: boolean): string {
  if (GLASS.tint === "light") return credit ? "#0f7d57" : "#b03551";
  return credit ? "#159b6c" : "#e15063";
}

/** The wells behind a history row's icon — success/pink at 14%, as the web's
 *  `color-mix(… 14%, transparent)`. */
export function creditWell(): string {
  return GLASS.tint === "light" ? "rgba(18,161,80,0.14)" : "rgba(34,197,94,0.14)";
}

export function debitWell(): string {
  return GLASS.tint === "light" ? "rgba(211,61,146,0.14)" : "rgba(236,72,153,0.14)";
}
