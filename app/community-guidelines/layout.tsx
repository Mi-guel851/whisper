import type { Metadata } from "next";

import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Community guidelines — Whisper",
  description:
    "The rules that keep anonymous messaging honest: no harassment, no hate, no doxxing, no spam — and how reporting works.",
  path: "/community-guidelines",
  ogAlt: "Whisper community guidelines",
});

export default function CommunityGuidelinesLayout({ children }: { children: React.ReactNode }) {
  return children;
}
