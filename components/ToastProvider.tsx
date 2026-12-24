"use client";
import { setDebugErrors } from "@/lib/safeErrorMessage";
import { displayMessage } from "@/shared/displayErrors";
import { isAdminEmail } from "@/lib/admin/emails";
import { supabase } from "@/lib/supabase/client";

import {
  createContext,
  useEffect,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import { AnimatePresence, motion, useIsPresent } from "framer-motion";
import {
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Info,
  Loader2,
} from "lucide-react";
import { spring, toastIn } from "@/lib/motion";

export type ToastVariant = "default" | "success" | "error" | "warning" | "info" | "loading" | "subtle";

export type ToastOptions = {
  variant?: ToastVariant;
  /** Milliseconds. Pass 0 to require manual dismissal (implied by "loading"). */
  duration?: number;
  description?: string;
  action?: { label: string; onClick: () => void };
};

type Toast = ToastOptions & {
  id: number;
  message: string;
  variant: ToastVariant;
  duration: number;
};

type ToastContextValue = {

  showToast: (message: string, options?: ToastOptions) => number;
  dismissToast: (id: number) => void;
  /** Replaces an existing toast in place — for "Uploading…" → "Uploaded". */
  updateToast: (id: number, message: string, options?: ToastOptions) => void;
};

const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside <ToastProvider>");
  return ctx;
}

const DEFAULT_DURATION = 2600;
/** Apple-style HUD confirmations are brief; the action itself is the feedback. */
const SUBTLE_DURATION = 1400;
/** One capsule at a time: a stack of long cards is what made toasts cover the UI. */
const MAX_VISIBLE = 1;

const variantConfig: Record<
  ToastVariant,
  { icon: typeof Info | null; color: string }
> = {
  default: { icon: null, color: "var(--theme-accent-purple)" },
  subtle: { icon: null, color: "var(--theme-success)" },
  success: { icon: CheckCircle2, color: "var(--theme-success)" },
  error: { icon: XCircle, color: "var(--theme-error)" },
  warning: { icon: AlertTriangle, color: "var(--theme-warning)" },
  info: { icon: Info, color: "var(--theme-info)" },
  loading: { icon: Loader2, color: "var(--theme-accent-purple)" },
};

export default function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const counter = useRef(0);

  const dismissToast = useCallback((id: number) => {
    const timer = timers.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timers.current.delete(id);
    }
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const scheduleDismiss = useCallback(
    (id: number, duration: number) => {
      const existing = timers.current.get(id);
      if (existing) clearTimeout(existing);
      if (duration <= 0) return;
      timers.current.set(
        id,
        setTimeout(() => dismissToast(id), duration)
      );
    },
    [dismissToast]
  );

  const diagnosticsAllowed = useRef(false);
  const diagnosticOwner = useRef<string | null>(null);
  useEffect(() => {
    let active = true;
    void supabase.auth.getSession().then(({ data }) => { if (active) { diagnosticsAllowed.current = isAdminEmail(data.session?.user.email, "client"); setDebugErrors(diagnosticsAllowed.current); } }).catch(() => {});
    const { data } = supabase.auth.onAuthStateChange((_event, session) => { diagnosticsAllowed.current = isAdminEmail(session?.user.email, "client"); setDebugErrors(diagnosticsAllowed.current); if (diagnosticOwner.current !== (session?.user.id ?? null)) { diagnosticOwner.current = session?.user.id ?? null; setToasts([]); } });
    return () => { active = false; data.subscription.unsubscribe(); };
  }, []);
  const showToast = useCallback(
    (message: string, options: ToastOptions = {}) => {
      message = displayMessage(message, diagnosticsAllowed.current);
      options = { ...options, description: options.description ? displayMessage(options.description, diagnosticsAllowed.current) : undefined };
      const variant = options.variant ?? "default";
      /* A loading toast has no natural end; the caller resolves it. A subtle one
         has a deliberately short one: it is a confirmation of something the user
         just did, and the action itself is the real feedback. */
      const duration =
        options.duration ??
        (variant === "loading" ? 0 : variant === "subtle" ? SUBTLE_DURATION : DEFAULT_DURATION);
      const id = ++counter.current;

      /* Clear any previous toast's timer before replacing it: the newest
         message is the only one on screen, Apple-HUD style. */
      for (const timer of timers.current.values()) clearTimeout(timer);
      timers.current.clear();
      setToasts([{ ...options, id, message, variant, duration }]);

      scheduleDismiss(id, duration);
      return id;
    },
    [scheduleDismiss]
  );

  const updateToast = useCallback(
    (id: number, message: string, options: ToastOptions = {}) => {
      message = displayMessage(message, diagnosticsAllowed.current);
      options = { ...options, description: options.description ? displayMessage(options.description, diagnosticsAllowed.current) : undefined };
      setToasts((current) =>
        current.map((toast) =>
          toast.id === id
            ? {
                ...toast,
                ...options,
                message,
                variant: options.variant ?? toast.variant,
                duration: options.duration ?? DEFAULT_DURATION,
              }
            : toast
        )
      );
      scheduleDismiss(id, options.duration ?? DEFAULT_DURATION);
    },
    [scheduleDismiss]
  );

  const value = useMemo(
    () => ({ showToast, dismissToast, updateToast }),
    [showToast, dismissToast, updateToast]
  );

  return (
    <ToastContext.Provider value={value}>
      {children}

      <div
        // pointer-events-none on the region, auto on the pill, so the HUD never
        // blocks clicks on the page behind it. Always centred like iOS.
        className="pointer-events-none fixed inset-x-0 bottom-0 z-[9999] flex justify-center px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
        role="region"
        aria-label="Notifications"
      >
        <AnimatePresence initial={false} mode="popLayout">
          {toasts.slice(-MAX_VISIBLE).map((toast) => (
            <ToastCard key={toast.id} toast={toast} onDismiss={dismissToast} />
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

function ToastCard({
  toast,
  onDismiss,
}: {
  toast: Toast;
  onDismiss: (id: number) => void;
}) {
  const present = useIsPresent();
  const { icon: Icon, color } = variantConfig[toast.variant];

  /* One Apple-style short HUD capsule for every variant: frosted glass,
     hugs its text, small tinted glyph, no accent rail, no progress bar and
     no second line. Long copy is truncated at one line and stays available to
     assistive tech via aria-label / aria-description. */
  return (
    <motion.div aria-hidden={!present} inert={!present}
      layout
      variants={toastIn}
      initial="hidden"
      animate="visible"
      exit="exit"
      transition={spring.smooth}
      drag="x"
      dragConstraints={{ left: 0, right: 0 }}
      dragElastic={0.5}
      onDragEnd={(_, info) => {
        if (Math.abs(info.offset.x) > 90 || Math.abs(info.velocity.x) > 500) {
          onDismiss(toast.id);
        }
      }}
      role={toast.variant === "error" ? "alert" : "status"}
      aria-live={toast.variant === "error" ? "assertive" : "polite"}
      aria-label={toast.message}
      aria-description={toast.description}
      className="pointer-events-auto inline-flex max-w-[min(22rem,calc(100vw-2rem))] cursor-grab items-center gap-2 overflow-hidden rounded-full px-4 py-2.5 active:cursor-grabbing"
      style={{
        background: "var(--theme-glass-strong)",
        border: "1px solid var(--theme-glass-border)",
        boxShadow: "var(--elev-3), inset 0 1px 0 color-mix(in srgb, var(--theme-glass-sheen) 80%, transparent)",
        backdropFilter: "blur(28px) saturate(180%)",
        WebkitBackdropFilter: "blur(28px) saturate(180%)",
        color: "var(--theme-text)",
      }}
    >
      {Icon && (
        <motion.span
          className="flex-none"
          style={{ color }}
          initial={{ scale: 0.6, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ ...spring.bouncy, delay: 0.04 }}
        >
          <Icon
            size={15}
            strokeWidth={2.4}
            className={toast.variant === "loading" ? "animate-spin" : ""}
          />
        </motion.span>
      )}

      <span className="min-w-0 flex-1 truncate text-[13px] font-semibold tracking-[-0.01em]">
        {toast.message}
      </span>

      {toast.action && (
        <button
          type="button"
          onClick={() => {
            toast.action?.onClick();
            onDismiss(toast.id);
          }}
          className="flex-none rounded-full px-2 py-0.5 text-[12px] font-bold transition-opacity hover:opacity-80"
          style={{ color }}
        >
          {toast.action.label}
        </button>
      )}
    </motion.div>
  );
}
