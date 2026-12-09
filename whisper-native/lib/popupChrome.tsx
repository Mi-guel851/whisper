import React, { createContext, useContext, type ReactNode } from "react";
import type { PressableStateCallbackType, StyleProp, ViewStyle } from "react-native";
import { settlePopupStyle, withRoundedClip } from "./roundedClip";
/** Popup surfaces have no visible strokes. Transparent border geometry is
 * retained where Android needs it for rounded clipping; text/icon strokes and
 * styles outside popup presentation are not changed. */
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
