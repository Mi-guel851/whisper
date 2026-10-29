import { useFocusEffect, useNavigation } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";

import { getObserveSdk } from "./observeBridge";
import { canMarkObserveInteractive } from "./observePolicy";
import { useSession } from "./session";
import { useSplashPhase } from "./startup";
import { useTheme } from "./ThemeProvider";

const sdk = getObserveSdk();

/**
 * Route-scoped TTI, staged only. Call this inside a real destination screen,
 * not its layout or the redirect at /index. Its screenReady input represents
 * usable screen content, including a usable cached/offline or error state.
 *
 * The official SDK uses the screen's route context to attach navigation
 * metadata. We also wait for auth and theme, the *end* of the existing splash
 * fade, focus, and a frame after the ready commit. None of these waits changes
 * the app's own splash or navigation timing.
 */
function useEnabledObserveScreenReady(screenReady: boolean): void {
  // This function is selected only when the module-level SDK is present, and
  // the selection cannot change during a component's lifetime.
  const { markInteractive } = sdk!.useObserve();
  const navigation = useNavigation();
  const { loading } = useSession();
  const { ready: themeReady } = useTheme();
  const splashPhase = useSplashPhase();
  const [focused, setFocused] = useState(false);
  const marked = useRef(false);

  useFocusEffect(useCallback(() => {
    setFocused(true);
    return () => setFocused(false);
  }, []));

  useEffect(() => {
    if (marked.current || !canMarkObserveInteractive({
      focused,
      screenReady,
      sessionReady: !loading,
      themeReady,
      splashDone: splashPhase === "done",
    })) return;

    const frame = requestAnimationFrame(() => {
      // The screen can blur between the commit and the requested frame.
      if (marked.current || !navigation.isFocused()) return;
      marked.current = true;
      try {
        // SDK 57's router implementation is async even though the public
        // AppMetrics signature is void; safely consume any rejection.
        void Promise.resolve(markInteractive()).catch(() => {});
      } catch {
        // Observability must never interfere with the screen.
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [focused, screenReady, loading, themeReady, splashPhase, navigation, markInteractive]);
}

function useNoopObserveScreenReady(_screenReady: boolean): void {}

// Under the privacy lock, no SDK hooks, focus subscriptions or timers run.
export const useObserveScreenReady = sdk ? useEnabledObserveScreenReady : useNoopObserveScreenReady;
