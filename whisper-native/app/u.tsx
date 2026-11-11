import { useLocalSearchParams } from "expo-router";

import ProfileScreen from "@/screens/profile/ProfileScreen";

/**
 * Somebody else's profile — `/u?userId=…` or `/u?username=…`.
 *
 * Reachable from a post, a thread, a chat header, the friends list or a
 * notification — the same places the web app links to `/people/[profileId]`. The
 * screen is the shared `ProfileScreen` in its other-user mode: read-only on
 * purpose, with the Message action on the gradient, the add-friend
 * bell, and report / block / copy / share behind "⋯".
 */
export default function UserProfileRoute() {
  const params = useLocalSearchParams() as {
    userId?: string | string[];
    username?: string | string[];
    send?: string | string[];
    chat?: string | string[];
  };

  const userId = typeof params.userId === "string" ? params.userId : undefined;
  const username = typeof params.username === "string" ? params.username : undefined;
  const openChat = params.chat === "1" || params.send === "1";

  return <ProfileScreen userId={userId} username={username} openChat={openChat} />;
}

