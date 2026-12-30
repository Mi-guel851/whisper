import { Redirect } from "expo-router";
import { useEffect } from "react";

import { isProfileComplete } from "@/lib/profile";
import { useSession } from "@/lib/session";

/**
 * The fork.
 *
 * The only job of this route is to send the app to the right home: a session
 * lands in the app, no session lands on the pictured welcome screen. The
 * session read has already started in the root layout — by the time this
 * mounts it is usually resolved, so the fork is invisible rather than a
 * spinner.
 *
 * `Redirect` rather than an effect-driven `router.replace`: the declarative
 * form cannot double-fire, and a redirect that fires twice is how a back
 * gesture lands on a screen that should have been replaced.
 *
 * INSTANT OPEN (2026-12-31): the redirect fires the moment the session is
 * known — nothing here waits on a launch floor (there is none any more) or
 * on the profile check. HOME FIRST, ALWAYS (owner decision 2026-10-24): an
 * unfinished profile no longer ejects the launch to /complete-profile; the
 * home's nudge card carries the ask, and signup-time routing still lands new
 * accounts on the setup screen via `destinationAfterAuth`. So the profile
 * check's answer cannot change this route, and it runs in the background
 * purely to refresh the cached answer the nudge and the root's pushed-surface
 * containment read. A failed check changes nothing: routing a finished
 * account into onboarding because a query failed is the one outcome that
 * must never happen, and not routing on the answer at all is what guarantees
 * it.
 *
 * While the session is still loading this renders `null`: the OS splash is
 * still up (the root hides it on the destination's first painted frame) and
 * the themed canvas sits behind, so there is no blank flash and no second
 * splash.
 */
export default function Index() {
  const { session, userId, loading } = useSession();
  const profileUserId = userId ?? session?.user?.id;

  useEffect(() => {
    if (!profileUserId) return;
    // Background only: refresh the cached profile-complete answer. The route
    // below is already decided and never waits for this.
    void isProfileComplete(profileUserId).catch(() => null);
  }, [profileUserId]);

  if (loading) return null;

  if (session) {
    /* Straight to the dock, not through `/app`: that alias is another
       redirect, and two hops mean two navigator commits before the feed is
       mounted — a visible blank frame on a slow phone and an extra entry in
       the back stack. `/app` stays resolvable for old links. */
    return <Redirect href="/(tabs)/feed" />;
  }

  // Every signed-out cold start sees the original welcome artwork. Its actual
  // Start button takes them to the existing auth flow.
  return <Redirect href="/(auth)/onboarding" />;
}
