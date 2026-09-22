import { Redirect } from "expo-router";

/** Web-compatible alias for the Friends Active tab. */
export default function ActiveRoute() {
  return <Redirect href={{ pathname: "/friends", params: { tab: "active" } }} />;
}
