import { useLayoutEffect } from "react";
import { retainPopupBackdrop } from "@/lib/popupBackdrop";

/** Mount inside a visible native Modal. Retains the single popup scrim
 * (lib/popupBackdrop.ts) for exactly as long as it is active. */
export function PopupBackdrop({ active = true }: { active?: boolean }) {
  useLayoutEffect(() => active ? retainPopupBackdrop() : undefined, [active]);
  return null;
}
