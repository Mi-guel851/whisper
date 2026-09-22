import { Redirect } from "expo-router";

/** The native coin store is the premium purchase surface. */
export default function PremiumRoute() {
  return <Redirect href="/coins" />;
}
