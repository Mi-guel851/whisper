/**
 * ROUNDED CLIPPING ON ANDROID — the one rule the design system needs.
 *
 * THE BUG THIS EXISTS FOR
 *
 * A view with `borderRadius` + `overflow: "hidden"` is supposed to clip its
 * children into a rounded shape. On iOS it does. On Android it only does when
 * the view also has *border geometry*: the clip path React Native installs is
 * derived from the border insets, so a rounded view with **no border** has no
 * path to clip with, and its children paint into the square bounds. The result
 * is a rounded card holding a square gradient — which is exactly what the
 * screenshots showed: pill buttons and 28px popup cards rendering with corners
 * you could cut yourself on.
 *
 * WHY IT APPEARS AND DISAPPEARS
 *
 * The same component can look correct on a device whose background happens to
 * be the same colour as the corner it is failing to clip, and look broken on a
 * different theme. That is why this regressed without anyone editing a radius:
 * the shapes did not change, the *content behind them* did.
 *
 * THE FIX
 *
 * A one-pixel transparent border. It contributes the geometry the clip path
 * needs, draws nothing, and — because RN borders are laid out inside the box —
 * does not move anything a user can see. `borderColor: "transparent"` keeps the
 * design's no-strokes policy intact, so this is purely a clipping fix.
 *
 * WHERE IT IS APPLIED
 *
 * Centrally, once, in two places that every surface already passes through:
 *
 *   - `scrubGlow` in `lib/theme.ts`, which walks every `StyleSheet.create`
 *     result handed to `useStyles` — that is the whole app;
 *   - `borderlessPopupStyle(s)` in `lib/popupChrome.tsx`, which every popup
 *     element is wrapped in.
 *
 * Neither call site had to change. Inline style objects are the one gap, and
 * `tests/rounded-clipping.test.mjs` fails on a *new* inline rounded clip so the
 * gap cannot quietly grow.
 */

/** The keys that describe a rounded, self-clipping surface. */
const RADIUS_KEYS = [
  "borderRadius",
  "borderTopLeftRadius",
  "borderTopRightRadius",
  "borderBottomLeftRadius",
  "borderBottomRightRadius",
  "borderTopStartRadius",
  "borderTopEndRadius",
  "borderBottomStartRadius",
  "borderBottomEndRadius",
] as const;

const BORDER_WIDTH_KEYS = ["borderWidth", "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth"] as const;

const SIDES = ["Top", "Bottom", "Left", "Right", "Start", "End"] as const;

/**
 * True when the style declares its own stroke — a colour paired with a width,
 * on the box or on one side. Those are rims and hairlines the design asked for,
 * so popup chrome must not strip them.
 */
function declaresStroke(style: Record<string, unknown>): boolean {
  const visible = (value: unknown) => typeof value === "string" && value !== "transparent";
  if (
    visible(style.borderColor) &&
    (typeof style.borderWidth === "number" || SIDES.some((side) => typeof style[`border${side}Width`] === "number"))
  ) {
    return true;
  }
  return SIDES.some((side) => {
    const sideWidth = style[`border${side}Width`];
    return visible(style[`border${side}Color`]) && typeof sideWidth === "number" && sideWidth > 0;
  });
}

/**
 * True when this style describes a surface that clips its children into a
 * rounded shape and would therefore lose that shape on Android without a
 * border.
 */
export function clipsRounded(style: Record<string, unknown>): boolean {
  if (style.overflow !== "hidden" && style.overflow !== "scroll") return false;
  const rounded = RADIUS_KEYS.some((key) => {
    const value = style[key];
    return typeof value === "number" && value > 0;
  });
  if (!rounded) return false;
  /* An existing border already supplies the geometry — leave it alone, it may
     be a deliberate hairline the design wants. */
  return !BORDER_WIDTH_KEYS.some((key) => typeof style[key] === "number" && (style[key] as number) > 0);
}

/**
 * Returns a style that clips correctly on Android. Only the clipping geometry
 * is added; radius, overflow and every existing declaration are untouched.
 *
 * The border colour is set to transparent *unless* the caller already declared
 * one, so a design that wants a visible hairline keeps it.
 */
export function withRoundedClip<T extends Record<string, unknown>>(style: T): T {
  if (!clipsRounded(style)) return style;
  return {
    ...style,
    borderWidth: 1,
    borderColor: typeof style.borderColor === "string" ? style.borderColor : "transparent",
  } as T;
}

/**
 * Applies {@link withRoundedClip} to every style in a `StyleSheet.create`-shaped
 * object. Non-object and array entries pass through untouched, so this is safe
 * on any style sheet.
 */
export function withRoundedClips<T>(styles: T): T {
  if (styles === null || typeof styles !== "object") return styles;
  return Object.fromEntries(
    Object.entries(styles as Record<string, unknown>).map(([name, value]) => [
      name,
      value !== null && typeof value === "object" && !Array.isArray(value)
        ? withRoundedClip(value as Record<string, unknown>)
        : value,
    ]),
  ) as T;
}

/**
 * Strips the page's box borders from a popup style — but only borders it did
 * not ask for. See `lib/popupChrome.tsx` for why this is narrower than the old
 * "zero every border" sweep.
 *
 * A style that declares a visible `borderColor` *and* a width is a rim, a
 * hairline or a clip path. It is returned untouched, because the logout pill's
 * red-tinted rim is a design decision and the Android clip path is a
 * correctness one.
 */
export function withoutInheritedStroke<T>(style: T): T {
  if (!style || typeof style !== "object" || Array.isArray(style)) return style;
  const value = style as Record<string, unknown>;
  if (declaresStroke(value)) return style;
  const stripped: Record<string, unknown> = { ...value, outlineWidth: 0 };
  for (const key of [
    "borderWidth",
    "borderTopWidth",
    "borderBottomWidth",
    "borderLeftWidth",
    "borderRightWidth",
    "borderStartWidth",
    "borderEndWidth",
  ]) {
    delete stripped[key];
  }
  return stripped as T;
}

/** Remove visible popup strokes while retaining transparent border geometry
 * needed for Android rounded clipping. A border the popup declared itself is a
 * rim and survives. Arrays are handled recursively because most popup controls
 * compose base, state and animated styles. */
export function settlePopupStyle<T>(style: T): T {
  if (Array.isArray(style)) return style.map((part) => settlePopupStyle(part)) as T;
  if (!style || typeof style !== "object") return style;
  const value = style as Record<string, unknown>;
  const hasStroke =
    "borderColor" in value ||
    "outlineWidth" in value ||
    BORDER_WIDTH_KEYS.some((key) => key in value);
  if (!hasStroke) return withRoundedClip(value) as T;
  if (declaresStroke(value)) return withRoundedClip({ ...value, outlineWidth: 0 }) as T;
  return withRoundedClip(withoutInheritedStroke(value)) as T;
}
