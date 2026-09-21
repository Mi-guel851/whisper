import { Redirect } from "expo-router";

export default function ProfileFollowersRoute() {
  return <Redirect href={{ pathname: "/friends", params: { tab: "friends" } }} />;
}
