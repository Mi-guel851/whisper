import { useCallback, useEffect, useRef, useState } from "react";
import { useFocusEffect, useNavigation } from "expo-router";

import { getObserveSdk } from "./observeBridge";
import { canMarkObserveInteractive } from "./observePolicy";
import { useSession } from "./session";
import { useTheme } from "./ThemeProvider";
import { recordScreenReady, screenFirstFrame, type ScreenTiming } from "./screenTiming";

const sdk = getObserveSdk();

/**
 * ROUTE-SCOPED TTI — one hook, two consumers.
 *
 * `screenReady` is the screen's own verdict that its content is usable
 * (including a usable cached/offline/error state). The hook then waits for the
 * things a screen cannot be interactive without: a finished session
 * restore, a theme, and focus. (No splash gate: instant open has none.) The commit that
 * follows is *not* the answer — a React commit can be followed by a frame that
 * paints nothing — so the mark is taken on the next requested frame, and only
 * if the screen is still focused by then.
 *
 * WHAT IS NEW (Tier 4)
 *
 * The same mount/focus/first-frame conversation now also feeds
 * `lib/screenTiming.ts`: a route-keyed, static-readable record with the sample
 * count, the median and the p90. That record is what `scripts/measure-android.mjs`
 * reads through hermes' `global`, and what `docs/PERFORMANCE.md` §6.1 specifies
 * how to collect. It costs one object write per screen open — there is no
 * listener, no timer and no listener subscription to unsubscribe from.
 *
 * Both consumers are opt-in and independent: the observability SDK (privacy
 * lock, third-party) and the timing ring (release builds only). Neither ever
 * changes the app's navigation or work scheduling.
 */
/** The focused route's name, or a stable placeholder when it cannot be read. */
function routeName(navigation: { getState?: () => unknown }): string {
  try {
    const state = navigation.getState?.() as { index?: number; routes?: { name?: string }[] } | undefined;
    return String(state?.routes?.[state?.index ?? 0]?.name ?? "route");
  } catch {
    return "route";
  }
}

function useEnabledObserveScreenReady(screenReady: boolean): void {
  // This function is selected only when the module-level SDK is present, and
  // the selection cannot change during a component's lifetime.
  const { markInteractive } = sdk!.useObserve();
  useScreenTiming(screenReady, markInteractive);
}

function useNoopObserveScreenReady(screenReady: boolean): void {
  useScreenTiming(screenReady, null);
}

/**
 * The shared half: focus tracking, the readiness gate, and the first-frame
 * mark. `markInteractive` is the SDK's async call or `null`.
 */
function useScreenTiming(screenReady: boolean, markInteractive: (() => void) | null): void {
  const navigation = useNavigation();
  const { loading } = useSession();
  const { ready: themeReady } = useTheme();
  const [focused, setFocused] = useState(false);
  const marked = useRef(false);
  const focusedOnce = useRef(false);
  /* The route's own name, read defensively: a navigator that has not mounted
     yet (or a test double) must not crash the screen over a diagnostic. */
  const routeKey = routeName(navigation);
  const timing = useRef<ScreenTiming | null>(null);
  if (timing.current === null) timing.current = screenFirstFrame(routeKey);

  useFocusEffect(useCallback(() => {
    /* Warm re-open is a checkpoint of its own (tab switch, feed warm paint,
       chat re-open): re-arm the mark on every refocus after the first, so
       the ring holds warm samples as well as the cold first open. The first
       focus keeps the render-time start, which is the honest cold number. */
    if (focusedOnce.current) {
      marked.current = false;
      timing.current = screenFirstFrame(routeKey);
    }
    focusedOnce.current = true;
    setFocused(true);
    return () => setFocused(false);
    // routeKey is stable for a mounted screen; re-arming reads the current one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []));

  useEffect(() => {
    if (marked.current || !canMarkObserveInteractive({
      focused,
      screenReady,
      sessionReady: !loading,
      themeReady,
    })) return;

    const frame = requestAnimationFrame(() => {
      // The screen can blur between the commit and the requested frame.
      if (marked.current || !navigation.isFocused()) return;
      marked.current = true;
      /* The timing ring first: it is local and cannot fail. */
      recordScreenReady(timing.current!);
      if (!markInteractive) return;
      try {
        // SDK 57's router implementation is async even though the public
        // AppMetrics signature is void; safely consume any rejection.
        void Promise.resolve(markInteractive()).catch(() => {});
      } catch {
        // Observability must never interfere with the screen.
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [focused, screenReady, loading, themeReady, navigation, markInteractive, routeKey]);
}

// Under the privacy lock, no SDK hooks, focus subscriptions or timers run.
export const useObserveScreenReady = sdk ? useEnabledObserveScreenReady : useNoopObserveScreenReady;
