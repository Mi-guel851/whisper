import { useLocalSearchParams } from "expo-router";
import ProfileScreen from "@/screens/profile/ProfileScreen";

/** Shared anonymous-message link route. Only this surface can show the recipient's chosen username and uploaded picture. */
export default function SharedWhisperLinkRoute() {
  const { username } = useLocalSearchParams<{ username?: string }>();
  return <ProfileScreen username={typeof username === "string" ? username : undefined} publicLinkIdentity />;
}
