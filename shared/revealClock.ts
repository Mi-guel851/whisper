export type RevealBackend = "preparing" | "pending" | "success" | "error";
/** Only foreground animation time advances either disclosure gate. */
export function createRevealClock(preparationMs: number, openingMs: number) {
  let prepared = false, revealed = false, preparation = 0, opening = 0;
  return {
    advance(deltaMs: number, backend: RevealBackend, active = true) {
      const delta = active && Number.isFinite(deltaMs) ? Math.max(0, Math.min(250, deltaMs)) : 0;
      let justPrepared = false, justRevealed = false;
      if (backend === "preparing" && !prepared) {
        preparation = Math.min(preparationMs, preparation + delta);
        if (preparation >= preparationMs) { prepared = true; justPrepared = true; }
      }
      if (backend === "success" && prepared && !revealed) {
        opening = Math.min(openingMs, opening + delta);
        if (opening >= openingMs) { revealed = true; justRevealed = true; }
      }
      return { preparation, opening, prepared, revealed: revealed && backend === "success", justPrepared, justRevealed };
    },
  };
}
