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

const DEFAULT_DURATION = 3600;
/** Long enough to register, short enough that nobody reads a progress bar. */
const SUBTLE_DURATION = 1400;
const MAX_VISIBLE = 3;

const variantConfig: Record<
  ToastVariant,
  { icon: typeof Info | null; color: string }
> = {
  default: { icon: null, color: "var(--theme-accent-purple)" },
  /* A confirmation, not a notification. Renders as a small pill with no icon, no
     progress bar and a short life — see the note in ToastCard. */
  subtle: { icon: null, color: "var(--theme-accent-purple)" },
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

      setToasts((current) => {
        const next = [...current, { ...options, id, message, variant, duration }];
        // Drop the oldest rather than stacking indefinitely off-screen.
        return next.slice(-MAX_VISIBLE);
      });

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
        // pointer-events-none on the stack, auto on each toast, so the region
        // never blocks clicks on the page behind it.
        className="pointer-events-none fixed inset-x-0 bottom-0 z-[9999] flex flex-col items-center gap-2 px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:items-start sm:px-6"
        role="region"
        aria-label="Notifications"
      >
        <AnimatePresence initial={false} mode="popLayout">
          {toasts.map((toast) => (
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

  /* The subtle variant is a different shape, not just a smaller one: no icon, no
     accent rail, no progress bar, centred at the bottom. It exists for the
     confirmations that used to be full toasts — "copied", "message sent" — where
     a card in the corner is more interruption than the event warrants. Everything
     that can fail, or that the user has to act on, keeps the full card. */
  if (toast.variant === "subtle") {
    return (
      <motion.div aria-hidden={!present} inert={!present}
        layout
        variants={toastIn}
        initial="hidden"
        animate="visible"
        exit="exit"
        transition={spring.smooth}
        role="status"
        aria-live="polite"
        className="pointer-events-none rounded-full px-4 py-2 text-[12.5px] font-semibold"
        style={{
          background: "var(--theme-glass-strong)",
          border: "1px solid var(--theme-glass-border)",
          boxShadow: "var(--elev-3)",
          backdropFilter: "blur(24px) saturate(180%)",
          WebkitBackdropFilter: "blur(24px) saturate(180%)",
          color: "var(--theme-text)",
        }}
      >
        {toast.message}
      </motion.div>
    );
  }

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
      className="pointer-events-auto relative w-full max-w-[26rem] cursor-grab overflow-hidden rounded-[1.125rem] active:cursor-grabbing"
      style={{
        background: "var(--theme-glass-strong)",
        border: "1px solid var(--theme-glass-border)",
        boxShadow: "var(--elev-4), var(--elev-rim)",
        backdropFilter: "blur(28px) saturate(190%)",
        WebkitBackdropFilter: "blur(28px) saturate(190%)",
      }}
    >
      {/* Accent rail — carries the variant colour without tinting the glass. */}
      <span
        className="absolute inset-y-0 left-0 w-[3px]"
        style={{ background: color }}
      />

      <div className="flex items-start gap-3 py-3.5 pl-4 pr-3.5">
        {Icon && (
          <motion.span
            className="mt-px flex-none"
            style={{ color }}
            initial={{ scale: 0.4, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ ...spring.bouncy, delay: 0.06 }}
          >
            <Icon
              size={18}
              className={toast.variant === "loading" ? "animate-spin" : ""}
            />
          </motion.span>
        )}

        <div className="min-w-0 flex-1">
          <p
            className="text-[0.875rem] font-semibold leading-snug"
            style={{ color: "var(--theme-text)" }}
          >
            {toast.message}
          </p>
          {toast.description && (
            <p
              className="mt-0.5 text-[0.8125rem] leading-snug"
              style={{ color: "var(--theme-text-secondary)" }}
            >
              {toast.description}
            </p>
          )}
        </div>

        {toast.action && (
          <button
            type="button"
            onClick={() => {
              toast.action?.onClick();
              onDismiss(toast.id);
            }}
            className="flex-none rounded-lg px-2.5 py-1 text-[0.8125rem] font-bold transition-colors"
            style={{ color }}
          >
            {toast.action.label}
          </button>
        )}
      </div>

      {/* Auto-dismiss progress. Linear on purpose — an eased countdown
          misrepresents how much time is actually left. */}
      {toast.duration > 0 && (
        <motion.span
          className="absolute inset-x-0 bottom-0 h-[2px] origin-left"
          style={{ background: color, opacity: 0.55 }}
          initial={{ scaleX: 1 }}
          animate={{ scaleX: 0 }}
          transition={{ duration: toast.duration / 1000, ease: "linear" }}
        />
      )}
    </motion.div>
  );
}
