import { Redirect } from "expo-router";

/** Legacy Inbox route: Inbox is a segment of the Whispers tab now. */
export default function InboxRoute() {
  return <Redirect href="/(tabs)/notifications?tab=inbox" />;
}
