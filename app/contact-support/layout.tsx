import type { Metadata } from "next";

import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Contact support — Whisper",
  description:
    "Report abuse, report a bug or ask a question about your Whisper account. How to reach the team and what to include.",
  path: "/contact-support",
  ogAlt: "Contact Whisper support",
});

export default function ContactSupportLayout({ children }: { children: React.ReactNode }) {
  return children;
}
