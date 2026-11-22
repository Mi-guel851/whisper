import { VIEW_ONCE_NUMERAL_PATH, VIEW_ONCE_RING_DASH, viewOncePresentation, type ViewOnceKind } from "@/shared/viewOncePresentation";

export function ViewOnceMark({ opened = false }: { opened?: boolean }) {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0">
    <circle cx="12" cy="12" r="9.1" stroke="currentColor" strokeWidth="1.8" strokeDasharray={VIEW_ONCE_RING_DASH} strokeLinecap="round" />
    {!opened && <path d={VIEW_ONCE_NUMERAL_PATH} fill="currentColor" />}
  </svg>;
}

/** Inherits the bubble's ink; the surrounding bubble owns time and receipts. */
export function ViewOnceContent({ kind, opened, loading, sending }: {
  kind: ViewOnceKind; opened?: boolean; loading?: boolean; sending?: boolean;
}) {
  const state = viewOncePresentation(kind, { opened, loading, sending });
  return <span className={`inline-flex min-h-7 min-w-[128px] max-w-full items-center gap-2 text-left text-sm font-normal ${state.consumed ? "opacity-65" : ""}`}>
    <ViewOnceMark opened={state.consumed} />
    <span className={state.consumed ? "italic" : ""}>{state.label}</span>
  </span>;
}
