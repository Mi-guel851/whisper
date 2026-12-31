/** Flat social verification seal, shared verbatim by web and native.
 * The check is a transparent cutout, not a white glyph pasted over an icon:
 * it inherits the surface beneath it in both light and dark themes.
 * Eligibility and white/blue membership tiers remain server-controlled.
 */
export const VERIFIED_BLUE = "#1d9bf0";
export const VERIFIED_WHITE = "#ffffff";
/** Official tier gold. #d97706 clears 3:1 (the icon/badge threshold) on both
 * black (6.6:1, the mono canvas) and white (3.2:1), so the seal stays
 * visible in the black-and-white theme without a theme-specific override. */
export const VERIFIED_GOLD = "#d97706";
export const VERIFIED_MARK_PATH =
  "M22.25 12c0-1.43-.88-2.67-2.19-3.34.46-1.39.17-2.88-.84-3.88s-2.49-1.3-3.88-.84C14.67 2.63 13.43 1.75 12 1.75s-2.67.88-3.34 2.19c-1.39-.46-2.88-.17-3.88.84s-1.3 2.49-.84 3.88C2.63 9.33 1.75 10.57 1.75 12s.88 2.67 2.19 3.34c-.46 1.39-.17 2.88.84 3.88s2.49 1.3 3.88.84c.67 1.31 1.91 2.19 3.34 2.19s2.67-.88 3.34-2.19c1.39.46 2.88.17 3.88-.84s1.3-2.49.84-3.88c1.31-.67 2.19-1.91 2.19-3.34z " +
  "M10.54 16.2l-3.74-3.74 1.42-1.42 2.26 2.26 5.14-5.66 1.48 1.36-6.56 7.2z";
