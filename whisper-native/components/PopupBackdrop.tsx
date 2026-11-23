import { useLayoutEffect } from "react";
import { retainPopupBackdrop } from "@/lib/popupBackdrop";

/** Mount inside a visible native Modal. Its page blur lives in the main window,
 * outside the captured content; it cannot sample the popup or a static canvas. */
export function PopupBackdrop({ active = true }: { active?: boolean }) {
  useLayoutEffect(() => active ? retainPopupBackdrop() : undefined, [active]);
  return null;
}
