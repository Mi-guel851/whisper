import type { Metadata } from "next";

import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Terms of service — Whisper",
  description:
    "The terms you agree to when you use Whisper: your account, acceptable use, anonymity, Whisper Coins and the limits of the service.",
  path: "/terms",
  ogAlt: "Whisper terms of service",
});

export default function TermsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
