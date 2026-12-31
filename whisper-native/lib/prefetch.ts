import { ROUTES } from "@/constants/routes";
import { cached } from "./offlineCache";
import { HOME_PREVIEW_MAX_AGE_MS, homePreviewKey, loadHomePreview } from "./homePreview";
import { fetchProfile } from "./profile";
import { hydrateAccount } from "./account";
import { refreshBadges } from "./badges";
import { warmFriendsData, warmWalletData } from "./dataWarm";
import { isOnline } from "./net";
import { prefetchRouteShell } from "./routePrefetch";
import { scheduleUiWork, type IdleTaskHandle } from "./uiWork";

/**
 * BACKGROUND ROUTE PREFETCH — warm the data and route shells behind the taps.
 *
 * This is the same idea WhatsApp uses when it prefetches a chat's content
 * before you open it: the work runs once, in the background, after the first
 * paint has settled, and the screen you tap into reads a cache that is
 * already fresh. Two halves:
 *
 *   1. ROUTE SHELLS — `router.prefetch` mounts the pushed screens behind the
 *      current one, so the first frame of Public feed / feed search is already
 *      compiled and mounted when the tap lands.
 *   2. DATA WARM — the exact reads the screens themselves do, under the exact
 *      cache keys they read (see lib/homePreview.ts, lib/profile,
 *      lib/friendsBundle.ts, lib/dataWarm.ts), so their hydrate pass finds
 *      fresh bytes instead of going to the network. The profile screen is
 *      the one that used to show "Profile unavailable" while its own retry
 *      quietly succeeded; with the warm in place the first paint already
 *      has the row. Friends and Coins join it: their first paint is a
 *      roster/wallet read, so the warm writes those envelopes too.
 *
 * STAGGERED, NEVER A BURST. The shells used to prefetch five-at-once in a
 * single idle slot: five async route modules evaluating and five screens mounting
 * in one JS turn is exactly the jank a background warm must not cause —
 * it landed on the first scroll. Now each shell gets its own idle slot
 * (scheduleUiWork, which also pauses behind route transitions and drawer
 * travel) with a minimum spacing between shells, most-likely destinations
 * first, so the warm spreads over a few seconds of idle time and any one
 * frame pays for at most one mount. The data waves are spaced the same
 * way behind the existing grace period.
 *
 * WHAT IS *NOT* BACKGROUND-PREFETCHED, AND WHY: analytics, verification
 * and coin-history open realtime channels (verification also a 60s poll)
 * in mount effects, and a prefetched shell stays mounted — background
 * prefetch would hold those subscriptions for the whole session for a
 * screen the user may never open. Those three warm on press-in
 * instead (lib/routePrefetch.ts), where the finger has declared intent.
 *
 * Everything here is idempotent and deduplicated against the screens' own
 * loads (`cached()` joins concurrent reads of one key; the friends/wallet
 * warms are TTL-bounded and single-flight in lib/dataWarm.ts; shells are
 * once-per-session in lib/routePrefetch.ts), so a warm that races a focus
 * refresh costs one request, not two. A failure in the warm is invisible
 * by design: the screen still loads exactly as it did before.
 */

/** Far-route shells, most-likely first. Param-less routes only —
 *  conversation needs an id, so its shell warms from the inbox. */
const SHELL_ROUTES = [
  /* Inbox first: the header chat icon must open it same-frame. Its
     rows paint from the local store; the shell mount is the warm. */
  ROUTES.INBOX,
  ROUTES.PUBLIC_FEED,
  ROUTES.FRIENDS,
  ROUTES.COINS,
  ROUTES.SETTINGS,
  ROUTES.FEED_SEARCH,
  ROUTES.SAVED,
  ROUTES.GAMES,
  ROUTES.APPEARANCE,
] as const;

/** Minimum spacing between shell mounts, on top of the idle gate. */
const SHELL_SPACING_MS = 400;
/** Data waves behind the grace period: friends, then wallet. */
const FRIENDS_WARM_DELAY_MS = 900;
const WALLET_WARM_DELAY_MS = 1_800;

export function startAppPrefetch(userId: string | null | undefined): () => void {
  if (!userId) return () => undefined;

  let cancelled = false;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const idleTasks = new Set<IdleTaskHandle>();

  const later = (ms: number, run: () => void) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (!cancelled) run();
    }, ms);
    timers.add(timer);
  };
  const idle = (run: () => void) => {
    const task = scheduleUiWork(() => {
      idleTasks.delete(task);
      if (!cancelled) run();
    });
    idleTasks.add(task);
  };

  /* Shells first, one per idle slot: they are pure mount work and safe at
     any time, but only one at a time. The chain advances from inside each
     shell's idle slot, so a busy thread (scroll, transition, drawer
     travel — all pause uiWork) stretches the stagger instead of bunching
     the remaining shells into the first free frame. */
  const warmShell = (index: number) => {
    if (cancelled || index >= SHELL_ROUTES.length) return;
    idle(() => {
      prefetchRouteShell(SHELL_ROUTES[index]);
      later(SHELL_SPACING_MS, () => warmShell(index + 1));
    });
  };
  warmShell(0);

  /* Then the data — one grace period past the boot animation so the warm
     never competes with the first paint for the JS thread. */
  later(1_500, () => {
    if (isOnline()) void Promise.allSettled([
      /* Profile: fresh row on disk, then the account store reads it — the
         order matters, the store hydrates from what the fetch just wrote. */
      (async () => {
        await fetchProfile(userId);
        await hydrateAccount(userId);
      })(),
      cached({
        key: homePreviewKey(userId, "new"),
        loader: () => loadHomePreview("new"),
        deduplicate: true,
        maxAgeMs: HOME_PREVIEW_MAX_AGE_MS,
      }),
      /* Badge refresh keeps its phase-1 TTL: a warm inside the window is
         a no-op, realtime and mutations still force. */
      refreshBadges(userId),
    ]);
    /* Friends and wallet behind their own spacing, idle-gated: five roster
       reads and two wallet reads must not land in the same turn as the
       profile/home wave, and neither may compete with a scroll. Both
       warms re-check their TTL and the network when they actually run,
       so they are scheduled even if the grace moment was offline. */
    later(FRIENDS_WARM_DELAY_MS, () => idle(() => void warmFriendsData(userId)));
    later(WALLET_WARM_DELAY_MS, () => idle(() => void warmWalletData(userId)));
  });

  return () => {
    cancelled = true;
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    for (const task of idleTasks) task.cancel();
    idleTasks.clear();
  };
}
