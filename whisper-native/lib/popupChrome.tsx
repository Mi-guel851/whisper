import React, { createContext, useContext, type ReactNode } from "react";
import type { PressableStateCallbackType, StyleProp, ViewStyle } from "react-native";
import { withRoundedClip } from "./roundedClip";
/** Presentation only. Keep icon strokes and normal-page borders intact. */
export const POPUP_NO_STROKE: ViewStyle = Object.freeze({
 borderWidth:0,borderTopWidth:0,borderBottomWidth:0,borderLeftWidth:0,borderRightWidth:0,borderStartWidth:0,borderEndWidth:0,outlineWidth:0,
});
const PopupChrome = createContext(false);
export function PopupChromeProvider({children}:{children:ReactNode}) {return <PopupChrome.Provider value>{children}</PopupChrome.Provider>;}
export const usePopupChrome=()=>useContext(PopupChrome);
type PressStyle=(state:PressableStateCallbackType)=>StyleProp<ViewStyle>;
/** Preserve static, callback and Reanimated style types without flattening worklets. */
const rounded = <T,>(style: T): T =>
 (style && typeof style === 'object' && !Array.isArray(style) ? withRoundedClip(style as Record<string, unknown>) as T : style);
export function borderlessPopupStyle<T>(style:T):T {
 return (typeof style==='function'
  ? (state:PressableStateCallbackType)=>[rounded((style as PressStyle)(state)),POPUP_NO_STROKE]
  : [rounded(style),POPUP_NO_STROKE]) as T;
}
export function borderlessPopupStyles<T>(styles:T):T {
 if(!styles||typeof styles!=='object')return styles;
 return Object.fromEntries(Object.entries(styles as Record<string,unknown>).map(([key,value])=>[key,
  value&&typeof value==='object'&&!Array.isArray(value)?{...withRoundedClip(value as Record<string, unknown>),...POPUP_NO_STROKE}:value])) as T;
}
