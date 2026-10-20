import { Redirect } from "expo-router";
import { useEffect, useState } from "react";

import { cachedProfileComplete, isProfileComplete } from "@/lib/profile";
import { useSession } from "@/lib/session";
import { launchStartedAt, MIN_SPLASH_MS } from "@/lib/startup";

/**
 * The fork.
 *
 * The only job of this route is to send the app to the right home: a session
 * lands in the app, no session lands on the pictured welcome screen. The
 * session read has already started in the root layout — by the time this mounts
 * it is usually resolved, so the fork is invisible rather than a spinner.
 *
 * `Redirect` rather than an effect-driven `router.replace`: the declarative
 * form cannot double-fire, and a redirect that fires twice is how a back
 * gesture lands on a screen that should have been replaced.
 *
 * THE THIRD BRANCH, AND WHY IT IS THE DANGEROUS ONE
 *
 * An account whose profile step is unfinished — no username, no country, no
 * recovery phrase, `profile_completed` still false — cannot message anyone: the
 * database's own trigger refuses those rows, and forgot-password would have
 * nothing to verify. So the redirect exists and it matters.
 *
 * What must NEVER happen is that branch being taken because a query failed.
 * `isProfileComplete` used to answer `false` on any error, so going offline
 * rerouted a finished, signed-in account into onboarding. The rules now:
 *
 *   1. A cached answer is used the moment it exists — it is what makes a cold
 *      offline launch land on the right screen with no round trip at all.
 *   2. The network answer is awaited, but only up to the launch choreography's
 *      length. A slow server does not hold the front door.
 *   3. `null` (nobody could tell us) is NOT incomplete. It routes to the app,
 *      which is the recoverable direction: the app itself re-checks and pushes
 *      to /complete-profile if the server later says the profile really is
 *      incomplete. Landing in onboarding by mistake is not recoverable without
 *      the user signing out.
 *
 * There is no splash component here any more. The launch surface belongs to
 * `app/_layout.tsx` alone — rendering a second one on this route is what made
 * the splash appear twice on a signed-out cold start.
 */
export default function Index() {
  const { session, userId, loading } = useSession();
  const [profileCheck, setProfileCheck] = useState<"checking" | "complete" | "incomplete" | "unknown">("checking");

  useEffect(() => {
    let alive = true;
    let settled = false;

    async function check() {
      if (!userId) {
        setProfileCheck("checking");
        return;
      }

      // 1. The local answer, immediately. This is the offline path: no network,
      //    no waiting, and a finished account never sees onboarding.
      const local = await cachedProfileComplete(userId);
      if (alive && local !== undefined) {
        setProfileCheck(local ? "complete" : "incomplete");
        settled = true;
        // Still refresh in the background — the row may have changed on another
        // device — but the route is already decided.
        void isProfileComplete(userId).then((fresh) => {
          if (!alive || fresh === null) return;
          setProfileCheck(fresh ? "complete" : "incomplete");
        });
        return;
      }

      // 2. No local answer. Ask, but wait only for the part of the five-second
      //    launch floor that remains; do not stack another full delay after
      //    session restore and the root shell have already used some of it.
      const remainingLaunchFloor = Math.max(0, MIN_SPLASH_MS - (Date.now() - launchStartedAt()));
      const fresh = await Promise.race([
        isProfileComplete(userId),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), remainingLaunchFloor)),
      ]);

      if (!alive) return;
      settled = true;
      if (fresh === null) setProfileCheck("unknown");
      else setProfileCheck(fresh ? "complete" : "incomplete");
    }

    void check();
    return () => {
      alive = false;
      void settled;
    };
  }, [userId]);

  if (loading) {
    // The root's launch surface is still covering the frame; render nothing so
    // there is no second splash and no flash of a blank route underneath it.
    return null;
  }

  if (session) {
    if (profileCheck === "incomplete") {
      return <Redirect href="/complete-profile" />;
    }
    /* `complete` and `unknown` both go home. See rule 3 above.
       Straight to the dock, not through `/app`: that alias is another
       redirect, and two hops mean two navigator commits before the feed is
       mounted — a visible blank frame on a slow phone and an extra entry in
       the back stack. `/app` stays resolvable for old links. */
    return <Redirect href="/(tabs)/feed" />;
  }

  // Every signed-out cold start sees the original welcome artwork. Its actual
  // Start button takes them to the existing auth flow.
  return <Redirect href="/(auth)/onboarding" />;
}
