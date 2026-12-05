import { createContext, useContext } from "react";

/** A sheet panel has painted and is intercepting touches. */
export const SheetPresentedContext = createContext(true);

/**
 * `true` when the nearest ancestor is a real sheet surface — a panel that
 * slides up from the bottom edge. A centred dialog is not one: its content must
 * not claim the drag gesture, and its inputs must not wait for a slide.
 */
export const SheetSurfaceContext = createContext(false);

export const useSheetPresented = () => useContext(SheetPresentedContext);
export const useSheetSurface = () => useContext(SheetSurfaceContext);
