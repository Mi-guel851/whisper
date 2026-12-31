import { useEffect, useRef, useState } from "react";
/* Lazy guarded require: a static import of a native module absent from an
   older binary throws during evaluation and kills launch. */
const ScreenCapture: typeof import("expo-screen-capture") | null = (() => {
  try { return require("expo-screen-capture"); } catch { return null; }
})();

let nextProtectionId = 0;

/** Do not render one-look pixels until the OS has enabled its capture guard.
 * Keys keep simultaneous viewers from disabling one another's protection. */
export function useProtectedImage(active: boolean): { ready: boolean; error: boolean } {
  const key = useRef(`whisper-view-once-${++nextProtectionId}`).current;
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!active) {
      setReady(false);
      setError(false);
      return;
    }
    let disposed = false;
    void (async () => {
      try {
        if (!(await ScreenCapture?.isAvailableAsync())) throw new Error("Capture protection unavailable");
        await ScreenCapture?.preventScreenCaptureAsync(key);
        if (disposed) await ScreenCapture?.allowScreenCaptureAsync(key);
        else {
          setError(false);
          setReady(true);
        }
      } catch (cause) {
        console.warn("[view-once] capture protection failed", cause);
        if (!disposed) setError(true);
      }
    })();
    return () => {
      disposed = true;
      setReady(false);
      void ScreenCapture?.allowScreenCaptureAsync(key).catch((cause) =>
        console.warn("[view-once] could not release capture protection", cause)
      );
    };
  }, [active, key]);
  return { ready: active && ready, error: active && error };
}
