import { Redirect } from "expo-router";

/** Legacy web alias; saved content is public-feed posts, not private DMs. */
export default function SavedMessagesRoute() {
  return <Redirect href="/saved" />;
}
