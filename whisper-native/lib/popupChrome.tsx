import React, { createContext, useContext, type ReactNode } from "react";
import type { PressableStateCallbackType, StyleProp, ViewStyle } from "react-native";
import { settlePopupStyle, withRoundedClip } from "./roundedClip";
/**
 * Presentation only. Keep icon strokes and normal-page borders intact.
 *
 * WHAT THIS MAY AND MAY NOT ERASE
 *
 * The original intent was sound: a native dialog must not inherit a hairline
 * from the page chrome, so every popup style is stripped of box borders and the
 * interior is painted by the card itself. Two things were caught in that sweep:
 *
 *   1. A rim the popup *declares on purpose*. The logout pill is a red-tinted
 *      chip with a 1px rim — the design's own hairline — and this zeroed it, so
 *      only the interior gradient remained: the flat rectangular wash in the
 *      report. A surface that asks for a border keeps it.
 *
 *   2. The clipping geometry. On Android a rounded view only clips its children
 *      when it has border geometry (see `lib/roundedClip.ts`), so zeroing the
 *      border also re-squares every rounded popup — which is why the corners
 *      came back inside dialogs even after the central fix.
 *
 * Only `outlineWidth` is forced to zero: an outline is chrome decoration that
 * never belongs inside a dialog and never affects clipping. `borderWidth` is
 * left to `withRoundedClip`, which adds it exactly where Android needs it and
 * leaves declared rims alone.
 */
export const POPUP_NO_STROKE: ViewStyle = Object.freeze({ outlineWidth: 0 });

/* `withoutInheritedStroke` lives in `lib/roundedClip.ts` — a plain `.ts` module,
   so the rule can be tested without a JSX loader. */
export { withoutInheritedStroke } from "./roundedClip";

const PopupChrome = createContext(false);
export function PopupChromeProvider({children}:{children:ReactNode}) {return <PopupChrome.Provider value>{children}</PopupChrome.Provider>;}
export const usePopupChrome=()=>useContext(PopupChrome);
type PressStyle=(state:PressableStateCallbackType)=>StyleProp<ViewStyle>;
/** Preserve static, callback and Reanimated style types without flattening worklets. */
const settled = <T,>(style: T): T => settlePopupStyle(style);
export function borderlessPopupStyle<T>(style:T):T {
 return (typeof style==='function'
  ? (state:PressableStateCallbackType)=>settled((style as PressStyle)(state))
  : settled(style)) as T;
}
export function borderlessPopupStyles<T>(styles:T):T {
 if(!styles||typeof styles!=='object')return styles;
 return Object.fromEntries(Object.entries(styles as Record<string,unknown>).map(([key,value])=>[key,
  value&&typeof value==='object'&&!Array.isArray(value)?settled(value):value])) as T;
}
