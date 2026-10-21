import type { Metadata } from "next";
import ChatProfilePage from "@/components/chat/ChatProfilePage";

export const metadata: Metadata = {
  title: "Chat profile | Whisper",
  robots: { index: false, follow: false },
};

/** A real conversation subroute, not a modal layered over the transcript. */
export default function Page() {
  return <ChatProfilePage />;
}
