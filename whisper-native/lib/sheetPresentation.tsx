import { createContext, useContext } from "react";
/** Keyboard autofocus waits until the sheet owns a measured, visible frame. */
export const SheetPresentedContext = createContext(true);
export const useSheetPresented = () => useContext(SheetPresentedContext);
