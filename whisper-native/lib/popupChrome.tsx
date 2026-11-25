import React, { createContext, useContext, type ReactNode } from "react";
import type { PressableStateCallbackType, StyleProp, ViewStyle } from "react-native";
/** Presentation only. Keep icon strokes and normal-page borders intact. */
export const POPUP_NO_STROKE: ViewStyle = Object.freeze({
 borderWidth:0,borderTopWidth:0,borderBottomWidth:0,borderLeftWidth:0,borderRightWidth:0,borderStartWidth:0,borderEndWidth:0,outlineWidth:0,
});
const PopupChrome = createContext(false);
export function PopupChromeProvider({children}:{children:ReactNode}) {return <PopupChrome.Provider value>{children}</PopupChrome.Provider>;}
export const usePopupChrome=()=>useContext(PopupChrome);
type PressStyle=(state:PressableStateCallbackType)=>StyleProp<ViewStyle>;
/** Preserve static, callback and Reanimated style types without flattening worklets. */
export function borderlessPopupStyle<T>(style:T):T {
 return (typeof style==='function'
  ? (state:PressableStateCallbackType)=>[(style as PressStyle)(state),POPUP_NO_STROKE]
  : [style,POPUP_NO_STROKE]) as T;
}
export function borderlessPopupStyles<T>(styles:T):T {
 if(!styles||typeof styles!=='object')return styles;
 return Object.fromEntries(Object.entries(styles as Record<string,unknown>).map(([key,value])=>[key,
  value&&typeof value==='object'&&!Array.isArray(value)?{...value,...POPUP_NO_STROKE}:value])) as T;
}
