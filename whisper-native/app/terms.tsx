import { Redirect } from "expo-router";

export default function TermsRoute() {
  return <Redirect href={{ pathname: "/legal", params: { slug: "terms" } }} />;
}
