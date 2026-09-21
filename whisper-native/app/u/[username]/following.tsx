import { Redirect, useLocalSearchParams } from "expo-router";

/** Native equivalent: Whisper relationships are managed from Friends, not following lists. */
export default function PublicProfileFollowingRoute() {
  const { username } = useLocalSearchParams<{ username?: string }>();
  return <Redirect href={{ pathname: "/u", params: { username } }} />;
}
