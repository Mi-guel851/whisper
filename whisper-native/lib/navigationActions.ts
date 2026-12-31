import { router } from "expo-router";

import { tabTransitionFor, type TabName } from "./navigation";

/**
 * THE ONLY WAY THE APP MOVES BETWEEN TABS.
 *
 * A tab destination used to be reached with `router.push("/(tabs)/…")` from
 * wherever the caller happened to be. From a pushed screen (Analytics, a topic
 * page, feed search, a notification target) that pushes a second copy of the
 * tab group on top of the first: two dock instances, two mounted copies of the
 * screen, a highlight whose route is no longer the visible one, and a Back
 * gesture that lands on a stale scene. `push` is never the right verb for a
 * destination that is already in the history.
 *
 * The decision lives in `lib/navigation.ts#tabTransitionFor` (pure, tested).
 * This module only carries it out, so every caller — a dock press, a drawer
 * link, a notification tap, an empty-state button — behaves identically.
 *
 * `dismissTo` is React Navigation's POP_TO: it pops back to the group when the
 * group is in the stack, and pushes it when it is not (a deep link straight to
 * a pushed screen). Either way there is exactly one tab navigator afterwards.
 */
export type TabParams = Record<string, string | number | boolean | undefined>;

export function tabHref(tab: TabName): string {
  return `/(tabs)/${tab}`;
}

function target(tab: TabName, params?: TabParams) {
  const href = tabHref(tab);
  /* An empty params object is not the same thing as no params to the router: it
     would clear a tab's own params on navigation. */
  return params && Object.keys(params).length > 0 ? { pathname: href, params } : href;
}

export function openTab(
  tab: TabName,
  options: { pathname?: string | null; params?: TabParams } = {}
): void {
  const transition = tabTransitionFor({ pathname: options.pathname, tab });
  if (transition.kind === "noop") {
    /* Already on the tab, but params may still need applying (e.g. a
       notification asking for a different Whispers segment). */
    if (options.params && Object.keys(options.params).length > 0) {
      router.navigate(target(tab, options.params) as never);
    }
    return;
  }
  const href = target(tab, options.params);
  if (transition.kind === "switch") router.navigate(href as never);
  else router.dismissTo(href as never);
}

/**
 * Return to a tab from a screen that is definitely on top of the dock.
 *
 * Same decision function, but without a pathname to read: a caller on a pushed
 * screen knows it is not inside the group, so the honest transition is
 * "return". `dismissTo` still pops the existing group rather than pushing a
 * new one if the group somehow is not there.
 */
export function returnToTab(tab: TabName, params?: TabParams): void {
  router.dismissTo(target(tab, params) as never);
}
