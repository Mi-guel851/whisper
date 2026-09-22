import { Redirect } from "expo-router";

/** Canonical native route for the web app's saved-posts surface. */
export default function SavedPostsRoute() {
  return <Redirect href="/saved" />;
}
