import { useLocalSearchParams } from "expo-router";

import ProfileScreen from "@/screens/profile/ProfileScreen";

/**
 * Somebody else's profile — `/u?userId=…` or `/u?username=…`.
 *
 * Reachable from a post, a thread, a chat header, the friends list or a
 * notification — the same places the web app links to `/u/[username]`. The
 * screen is the shared `ProfileScreen` in its other-user mode: read-only on
 * purpose, with the anonymous-whisper CTA on the gradient, the add-friend
 * bell, and report / block / copy / share behind "⋯".
 */
export default function UserProfileRoute() {
  const params = useLocalSearchParams() as {
    userId?: string | string[];
    username?: string | string[];
  };

  const userId = typeof params.userId === "string" ? params.userId : undefined;
  const username = typeof params.username === "string" ? params.username : undefined;

  return <ProfileScreen userId={userId} username={username} />;
}
