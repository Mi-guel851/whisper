import { Redirect } from "expo-router";

/** Platform selection is unnecessary inside a native build. */
export default function ChoosePlatformRoute() {
  return <Redirect href="/(auth)/signup" />;
}
