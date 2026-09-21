import { Redirect } from "expo-router";

export default function ProfileFollowingRoute() {
  return <Redirect href={{ pathname: "/friends", params: { tab: "friends" } }} />;
}
