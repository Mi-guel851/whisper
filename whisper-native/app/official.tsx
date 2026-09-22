import { Redirect } from "expo-router";

/** Web-compatible alias for the native creator console. */
export default function OfficialRoute() {
  return <Redirect href="/creator" />;
}
