import type { Metadata } from "next";

import JsonLd from "@/components/seo/JsonLd";
import { HELP_FAQS } from "@/lib/helpFaqs";
import { faqGraph, pageMetadata } from "@/lib/seo";

/**
 * The help centre's metadata and structured data.
 *
 * The page itself is a client component (it owns the accordion state), so its
 * head belongs to this layout: its own title, its own description, and — the
 * part that matters for answer engines — its canonical pointing at
 * `/help-center` instead of inheriting the homepage's.
 *
 * The FAQPage graph is built from the same array the page renders, so the
 * answers a crawler reads and the answers a person reads cannot diverge.
 */
export const metadata: Metadata = pageMetadata({
  title: "Help centre — Whisper",
  description:
    "How Whisper works: creating your anonymous link, who can see your display name, attachments, pinned messages, Whisper Coins, account deletion and data safety.",
  path: "/help-center",
  ogAlt: "Whisper help centre",
});

export default function HelpCenterLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <JsonLd data={{ "@context": "https://schema.org", "@graph": [faqGraph(HELP_FAQS.map((faq) => ({ question: faq.q, answer: faq.a })))] }} />
      {children}
    </>
  );
}
