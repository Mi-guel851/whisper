import { Redirect, useLocalSearchParams } from "expo-router";
/** Legacy native composer links now enter the normal DM flow. */
export default function LegacyWhisperRoute() {
  const { userId, username } = useLocalSearchParams<{ userId?: string; username?: string }>();
  return <Redirect href={{ pathname: "/u", params: { ...(typeof userId === "string" ? { userId } : {}), ...(typeof username === "string" ? { username } : {}), chat: "1" } }} />;
}
