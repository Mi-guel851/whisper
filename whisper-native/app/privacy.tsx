import { Redirect } from "expo-router";

export default function PrivacyRoute() {
  return <Redirect href={{ pathname: "/legal", params: { slug: "privacy" } }} />;
}
