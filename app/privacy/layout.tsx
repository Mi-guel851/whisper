import type { Metadata } from "next";

import { pageMetadata } from "@/lib/seo";

/** Its own title, description and canonical — see `lib/seo.ts`. */
export const metadata: Metadata = pageMetadata({
  title: "Privacy policy — Whisper",
  description:
    "What Whisper stores, what it never shows to other people, how long messages are kept, and how to remove your data.",
  path: "/privacy",
  ogAlt: "Whisper privacy policy",
});

export default function PrivacyLayout({ children }: { children: React.ReactNode }) {
  return children;
}
