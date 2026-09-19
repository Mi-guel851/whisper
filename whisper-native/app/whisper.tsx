import { useLocalSearchParams } from "expo-router";

import { SendWhisperScreen } from "@/components/SendWhisperCard";

/**
 * Send an anonymous whisper — the deep-link home of the write form.
 *
 * The profile page's primary button no longer pushes this route: it opens the
 * centred glass pop-up (`SendWhisperSheet`) instead, the native twin of the
 * web sheet. This route stays for everything that links straight at a send
 * (share targets, notifications, the old CTA), and hosts the exact same card
 * so the two surfaces can never drift apart.
 */
export default function SendWhisperRoute() {
  const params = useLocalSearchParams<{ username?: string | string[]; userId?: string | string[] }>();
  const username = typeof params.username === "string" ? params.username : undefined;
  const userId = typeof params.userId === "string" ? params.userId : undefined;

  return <SendWhisperScreen username={username} userId={userId} />;
}
