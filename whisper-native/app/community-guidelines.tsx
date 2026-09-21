import { Redirect } from "expo-router";

export default function CommunityGuidelinesRoute() {
  return <Redirect href={{ pathname: "/legal", params: { slug: "guidelines" } }} />;
}
