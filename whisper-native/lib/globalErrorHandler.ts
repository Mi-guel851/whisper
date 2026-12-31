import {
  beginGuardedRun,
  captureUnhandledRejection,
  installJsErrorGuard,
} from "./crashGuard";

type RejectionTracker = {
  enablePromiseRejectionTracker?: (options: {
    allRejections: boolean;
    onUnhandled: (promiseId: number, rejection: unknown) => void;
    onHandled?: (promiseId: number) => void;
  }) => void;
};

type RejectionEventLike = {
  reason?: unknown;
  preventDefault?: () => void;
};

type GlobalWithRejectionHooks = typeof globalThis & {
  HermesInternal?: RejectionTracker;
  addEventListener?: (type: string, listener: (event: RejectionEventLike) => void) => void;
};

let installed = false;

/**
 * Installs JS exception and unhandled-rejection reporting before Expo Router
 * evaluates any screen modules. The `app/_layout` call remains as an idempotent
 * fallback for environments which initialise ErrorUtils later than the entry.
 */
export function installGlobalErrorHandlers(): void {
  if (installed) return;
  /* Latch only on success: if ErrorUtils is not ready at entry, the root
     layout retry must still be able to install. */
  if (!installJsErrorGuard()) return;
  installed = true;

  /* React Native already installs its own Promise tracker in development; do
     not replace it, so LogBox keeps its source-mapped rejection overlay. The
     release build needs an explicit tracker so an unhandled rejection is at
     least recorded — silently, as a non-fatal incident; it never covers the
     screen the way a fatal JS exception does (see lib/crashGuardCore). */
  if (__DEV__) return;

  const runtime = globalThis as GlobalWithRejectionHooks;
  const tracker = runtime.HermesInternal?.enablePromiseRejectionTracker;
  if (typeof tracker === "function") {
    try {
      tracker.call(runtime.HermesInternal, {
        allRejections: true,
        onUnhandled: (_promiseId, rejection) => captureUnhandledRejection(rejection),
        onHandled: () => {},
      });
      return;
    } catch (error) {
      console.warn("[whisper] could not install Hermes rejection tracking:", error);
    }
  }

  /* Web/non-Hermes fallback. Native Hermes is the production target, but the
     handler is safe for Expo web and other supported JS runtimes as well. */
  try {
    runtime.addEventListener?.("unhandledrejection", (event) => {
      captureUnhandledRejection(event.reason);
      event.preventDefault?.();
    });
  } catch (error) {
    console.warn("[whisper] could not install the rejection event handler:", error);
  }
}

/* Execute at module evaluation: index.js imports this before expo-router/entry. */
installGlobalErrorHandlers();

/** One early flight-recorder run shared by the entry point and root layout. */
export const bootReportPromise = beginGuardedRun().catch((error) => {
  console.warn("[whisper] could not read the previous launch marker:", error);
  return null;
});
