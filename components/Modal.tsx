"use client";

import { forwardRef, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence, useAnimationControls, useIsPresent, type HTMLMotionProps } from "framer-motion";
import { SPRING_VARIANTS, MOTION_DISTANCE, MOTION_OPACITY, MORPH_VISIBILITY } from "@/lib/springs";
import { latestSpringOrigin } from "@/lib/springOrigin";
import { useSafeReducedMotion } from "@/lib/useSafeReducedMotion";
import { X } from "lucide-react";
import { backdrop, modalIn, pageSpringUp, sheetUp } from "@/lib/motion";

const AccessiblePanel = forwardRef<HTMLDivElement, HTMLMotionProps<"div">>(function AccessiblePanel(props, ref) {
 const present = useIsPresent();
 return <motion.div {...props} ref={ref} aria-hidden={!present} inert={!present} />;
});

type ModalProps = {
  open: boolean;
  onClose: () => void;
  onExitComplete?: () => void;
  children: React.ReactNode;
  title?: string;
  description?: string;
  /**
   * "center" and "sheet" both pop in and stay in the MIDDLE of the viewport
   * on every screen size — the app's house treatment: a floating rounded
   * card over a blurred backdrop, never pinned to the bottom edge. "sheet"
   * keeps its name (callers read naturally) and simply renders as a centred
   * card with the same material it always had. "fullscreen" is the
   * compose-screen treatment: it covers 100% of the viewport height, sliding
   * up from the bottom on mobile and centering as a full-height column over
   * a dark backdrop on desktop. The panel is a flex column whose body
   * scrolls, so long content (poll builders, topic rows) never clips.
   */
  variant?: "center" | "sheet" | "fullscreen" | "page";
  size?: "sm" | "md" | "lg";
  showClose?: boolean;
  /** Set false for destructive flows that must be answered explicitly. */
  dismissOnBackdrop?: boolean;
  /**
   * Render the panel as a translucent glass sheet instead of the solid
   * surface — for showcase dialogs (the verification center) where the page
   * glowing faintly through the panel is part of the presentation.
   */
  glass?: boolean;
  /**
   * The panel's own material, applied last so it wins over the variant's.
   *
   * Two dialogs need a glass that is *theirs* rather than the shared one: the
   * anonymous-whisper sheet (a denser, violet-lit sheet than `glass` gives, so
   * the profile behind it reads as a soft blur instead of disappearing) and
   * anything else that owns its palette. Passing it here keeps that recipe in
   * the component that means it, instead of growing a prop per material on the
   * primitive — and it has to be inline, because the global
   * `[role="dialog"]` rule paints every dialog opaque and only an inline style
   * outranks it.
   */
  panelStyle?: React.CSSProperties;
  className?: string;
  /**
   * The element focus should land on when the dialog opens, ahead of the
   * first focusable child.
   *
   * Without this, the open-time focus goes to the first focusable element in
   * DOM order — which, in any panel with a close button, is the close button,
   * because it precedes the content. For dialogs whose whole purpose is text
   * entry that is one tap wrong: the field the person opened the dialog to use
   * is left a second tap away, and a keyboard that a child's focus() effect
   * did raise gets dismissed again the frame after, when this dialog's own
   * focus lands elsewhere. The composer sheet passes its textarea here so
   * every open goes straight into the field.
   */
  initialFocus?: React.RefObject<HTMLElement | null>;
};

const sizeClasses = {
  sm: "max-w-sm",
  md: "max-w-md",
  lg: "max-w-lg",
};

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * The base for every dialog in the app.
 *
 * Handles the things that are easy to forget and obvious when missing:
 * portalling out of transformed ancestors, scroll lock, Escape, focus trap,
 * and restoring focus to whatever opened it.
 */
export default function Modal({
  open,
  onClose,
  onExitComplete,
  children,
  title,
  description,
  variant = "center",
  size = "md",
  showClose = true,
  dismissOnBackdrop = true,
  glass = false,
  panelStyle,
  className = "",
  initialFocus,
}: ModalProps) {
  const reduced = useSafeReducedMotion();
  const controls = useAnimationControls();
  const [morph, setMorph] = useState<{ x: number; y: number; scaleX: number; scaleY: number } | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  const openRef = useRef(open);
  useLayoutEffect(() => { openRef.current = open; }, [open]);
  const entranceVersion = useRef(0);
  const lastPanel = useRef<HTMLDivElement | null>(null);
  const prepareEntrance = useCallback((node: HTMLDivElement) => {
    const fresh = lastPanel.current !== node;
    lastPanel.current = node;
    const source = reduced ? null : latestSpringOrigin(), panel = node;
    const box = panel?.getBoundingClientRect();
    const width = panel?.offsetWidth ?? 0, height = panel?.offsetHeight ?? 0;
    if (source && panel && box && width > 0 && height > 0) {
      const matrix = new DOMMatrixReadOnly(getComputedStyle(panel).transform);
      const from = { x: source.x + source.width / 2 - box.x - box.width / 2 + matrix.m41,
        y: source.y + source.height / 2 - box.y - box.height / 2 + matrix.m42,
        scaleX: Math.max(.04, source.width / width), scaleY: Math.max(.04, source.height / height) };
      setMorph(from);
      // Set the measured rect before first paint; changing `variants` alone
      // would leave Framer's already-initialized .85 scale in place.
      if (fresh) controls.set({ ...from, scale: 1, opacity: 0, borderRadius: "999px" });
    } else {
      if (fresh) setMorph(null);
      if (fresh) controls.set(reduced ? { opacity: 0, scale: 1, scaleX: 1, scaleY: 1, x: 0, y: 0 } : { opacity: 0, scale: MOTION_DISTANCE.modal, scaleX: 1, scaleY: 1, x: 0, y: 0 });
    }
    void controls.start({ x: 0, y: 0, scale: 1, scaleX: 1, scaleY: 1, opacity: 1,
      borderRadius: variant === "page" || variant === "fullscreen" ? "0px" : "24px",
      transition: reduced ? { ...MOTION_OPACITY } : source ? { ...SPRING_VARIANTS.morph, opacity: MORPH_VISIBILITY.enter } : SPRING_VARIANTS.sheet });

  }, [controls, reduced, variant]);
  const entrance = useRef(prepareEntrance);
  useLayoutEffect(() => { entrance.current = prepareEntrance; }, [prepareEntrance]);
  const enqueueEntrance = useCallback((node: HTMLDivElement) => {
    const ticket = ++entranceVersion.current;
    queueMicrotask(() => {
      if (ticket !== entranceVersion.current || !openRef.current || panelRef.current !== node) return;
      entrance.current(node);
    });
  }, []);
  const attachPanel = useCallback((node: HTMLDivElement | null) => {
    panelRef.current = node;
    if (node && openRef.current) enqueueEntrance(node);
  }, [enqueueEntrance]);
  useLayoutEffect(() => {
    if (!open) { entranceVersion.current += 1; return; }
    if (panelRef.current) enqueueEntrance(panelRef.current);
  }, [open, enqueueEntrance]);

  // Escape to dismiss + focus trap.
  const handleKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
        return;
      }

      if (event.key !== "Tab" || !panelRef.current) return;

      const focusable = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)
      ).filter((el) => el.offsetParent !== null);

      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    },
    [onClose]
  );

  useEffect(() => {
    if (!open) return;

    restoreFocusRef.current = document.activeElement as HTMLElement | null;

    // Lock scroll without the layout shift that removing the scrollbar causes.
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    const { overflow, paddingRight } = document.body.style;
    document.body.style.overflow = "hidden";
    if (scrollbarWidth > 0) document.body.style.paddingRight = `${scrollbarWidth}px`;

    document.addEventListener("keydown", handleKeyDown, true);

    // Focus the panel on the next frame, after the entrance has mounted. A
    // caller-nominated element wins; it is in place by then because the
    // content mounts in the same commit as this effect.
    const raf = requestAnimationFrame(() => {
      const target =
        initialFocus?.current ??
        panelRef.current?.querySelector<HTMLElement>(FOCUSABLE) ??
        panelRef.current;
      target?.focus();
    });

    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("keydown", handleKeyDown, true);
      document.body.style.overflow = overflow;
      document.body.style.paddingRight = paddingRight;
      restoreFocusRef.current?.focus?.();
    };
  }, [open, handleKeyDown, initialFocus]);

  if (typeof document === "undefined") return null;

  const isSheet = variant === "sheet";
  /* "page" is the fullscreen silhouette entered on a spring — account options
     and the verification centre are destinations, not dialogs. */
  const isFullscreen = variant === "fullscreen" || variant === "page";

  return createPortal(
    <AnimatePresence propagate onExitComplete={onExitComplete}>
      {open && (
        <div
          className={`fixed inset-0 z-[999] flex ${
            isFullscreen ? "items-stretch justify-center" : "items-center justify-center p-4 sm:p-6"
          }`}
        >
          <motion.div
            variants={backdrop}
            initial="hidden"
            animate="visible"
            exit="exit"
            onClick={dismissOnBackdrop ? onClose : undefined}
            className="absolute inset-0"
            style={{
              background: "rgba(4, 4, 10, 0.6)",
              backdropFilter: "blur(10px) saturate(140%)",
              WebkitBackdropFilter: "blur(10px) saturate(140%)",
            }}
          />

          <AccessiblePanel
            ref={attachPanel}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            tabIndex={-1}
            variants={reduced ? { hidden: { opacity: 0 }, visible: { opacity: 1 }, exit: { opacity: 0 } } : morph ? { hidden: { ...morph, scale: 1, opacity: 0, borderRadius: "999px" }, visible: { x: 0, y: 0, scale: 1, scaleX: 1, scaleY: 1, opacity: 1, borderRadius: isFullscreen ? "0px" : "24px", transition: { ...SPRING_VARIANTS.morph, opacity: MORPH_VISIBILITY.enter } }, exit: { ...morph, scale: 1, opacity: 0, borderRadius: "999px", transition: { ...SPRING_VARIANTS.morph, opacity: MORPH_VISIBILITY.exit } } } : variant === "page" ? pageSpringUp : isFullscreen ? sheetUp : modalIn}
            initial="hidden"
            animate={controls}
            exit="exit"
            /* Fullscreen is dismissed by its close button, not by gesture: a
               drag that can nuke a half-written post is a trap, and the body
               needs its own vertical scroll (polls, topics) without fighting
               the panel for the gesture. Centred cards stay put — a floating
               dialog that can be flicked away reads as accidental, so they
               dismiss through the backdrop, Escape or the close button. */
            drag={false}
            className={`overlay-surface relative w-full outline-none ${
              isFullscreen
                ? "modal-fullscreen"
                : isSheet
                  ? `${sizeClasses[size]} max-h-[85dvh] overflow-y-auto rounded-[1.75rem]`
                  : `${sizeClasses[size]} max-h-[90dvh] overflow-y-auto rounded-[1.5rem]`
            } ${className}`}
            style={{
              ...(glass
                ? {
                    /* Theme-aware glass: the elevated tone violet-tinted and
                       semi-transparent over the blur, so the page glows
                       faintly through in dark *and* light themes. */
                    background:
                      "linear-gradient(165deg, color-mix(in srgb, color-mix(in srgb, var(--theme-accent-purple) 16%, var(--theme-elevated)) 82%, transparent), color-mix(in srgb, var(--theme-bg) 90%, transparent))",
                    border:
                      "none",
                    boxShadow:
                      "0 24px 90px rgba(0, 0, 0, 0.35)",
                    backdropFilter: "blur(30px) saturate(180%)",
                    WebkitBackdropFilter: "blur(30px) saturate(180%)",
                  }
                : {
                    background: "var(--theme-surface-solid)",
                    border: "none",
                    boxShadow: "var(--elev-5)",
                    backdropFilter: "blur(36px) saturate(190%)",
                    WebkitBackdropFilter: "blur(36px) saturate(190%)",
                  }),
              /* Last, so a caller's own material is the one on screen. */
              ...panelStyle,
            }}
          >
            {showClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="absolute right-3 top-3 z-10 grid h-9 w-9 place-items-center rounded-full transition-colors"
                style={{ color: "var(--theme-text-muted)" }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = "var(--fill-2)";
                  e.currentTarget.style.color = "var(--theme-text)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = "transparent";
                  e.currentTarget.style.color = "var(--theme-text-muted)";
                }}
              >
                <X size={17} />
              </button>
            )}

            {(title || description) && (
              <header className="px-6 pt-5 pb-2">
                {title && (
                  <h2
                    className="pr-8 text-[1.25rem] leading-tight font-bold"
                    style={{
                      color: "var(--theme-text)",
                      letterSpacing: "var(--tracking-xl)",
                    }}
                  >
                    {title}
                  </h2>
                )}
                {description && (
                  <p
                    className="mt-0.5 text-[0.875rem] leading-snug"
                    style={{ color: "var(--theme-text-secondary)" }}
                  >
                    {description}
                  </p>
                )}
              </header>
            )}

            {children}
          </AccessiblePanel>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
