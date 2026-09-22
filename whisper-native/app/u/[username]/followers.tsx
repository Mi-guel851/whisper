import { Redirect, useLocalSearchParams } from "expo-router";

/** Native equivalent: Whisper relationships are managed from Friends, not follower lists. */
export default function PublicProfileFollowersRoute() {
  const { username } = useLocalSearchParams<{ username?: string }>();
  return <Redirect href={{ pathname: "/u", params: { username } }} />;
}
