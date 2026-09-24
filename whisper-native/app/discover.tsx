import { Redirect } from "expo-router";

/**
 * `/discover` — the href Settings and the feed drawer push.
 *
 * The screen itself lives on the Discover tab so the dock stays put, the same
 * way `/public-feed` lands on the feed tab. Without this file the root stack
 * registers `discover` and the push has nowhere to go.
 */
export default function DiscoverRoute() {
  return <Redirect href="/(tabs)/discover" />;
}
