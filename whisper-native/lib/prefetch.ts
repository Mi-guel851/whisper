import { router } from "expo-router";
import { ROUTES } from "@/constants/routes";
import { cached } from "./offlineCache";
import { homePreviewKey, loadHomePreview } from "./homePreview";
import { fetchProfile } from "./profile";
import { hydrateAccount } from "./account";
import { refreshBadges } from "./badges";
import { isOnline } from "./net";
import { scheduleUiWork } from "./uiWork";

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
 *      cache keys they read (see lib/homePreview.ts, lib/profile), so their
 *      hydrate pass finds fresh bytes instead of going to the network. The
 *      profile screen is the one that used to show "Profile unavailable" while
 *      its own retry quietly succeeded; with the warm in place the first paint
 *      already has the row.
 *
 * Everything here is idempotent and deduplicated against the screens' own
 * loads (`cached()` joins concurrent reads of one key), so a warm that races
 * a focus refresh costs one request, not two. A failure in the warm is
 * invisible by design: the screen still loads exactly as it did before.
 */
export function startAppPrefetch(userId: string | null | undefined): () => void {
  if (!userId) return () => undefined;

  let cancelled = false;
  let graceTimer: ReturnType<typeof setTimeout> | null = null;

  const idleTask = scheduleUiWork(() => {
    if (cancelled) return;
    /* Shells first: they are pure mount work and safe at any time. */
    try {
      router.prefetch({ pathname: ROUTES.PUBLIC_FEED });
      router.prefetch({ pathname: ROUTES.FEED_SEARCH });
      /* The other heavy pushed shells: first tap otherwise pays chunk
         eval + mount inside the transition. Param-less routes only —
         conversation needs an id, so its shell warms from the inbox. */
      router.prefetch({ pathname: ROUTES.FRIENDS });
      router.prefetch({ pathname: ROUTES.SETTINGS });
      router.prefetch({ pathname: ROUTES.COINS });
    } catch {
      /* A router that does not know these routes must not break app boot. */
    }
    /* Then the data — one grace period past the boot animation so the warm
       never competes with the first paint for the JS thread. */
    graceTimer = setTimeout(() => {
      graceTimer = null;
      if (cancelled || !isOnline()) return;
      void Promise.allSettled([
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
        }),
        refreshBadges(userId),
      ]);
    }, 1_500);
  });

  return () => {
    cancelled = true;
    idleTask.cancel();
    if (graceTimer) {
      clearTimeout(graceTimer);
      graceTimer = null;
    }
  };
}
