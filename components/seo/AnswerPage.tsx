import Link from "next/link";
import type { ReactNode } from "react";

import GlassPanel from "@/components/GlassPanel";
import JsonLd from "@/components/seo/JsonLd";
import { ANSWER_PAGES, BRAND_DEFINITION } from "@/lib/seo";

/**
 * The layout every discovery page shares.
 *
 * These pages exist to answer one question per page — "what is an anonymous
 * messaging app", "how do I receive anonymous messages", "how do I post
 * anonymously" — in the words a person types, in text that is in the server
 * HTML. They are deliberately plain: a heading, a lead that answers the
 * question in the first sentence, short sections, a visible FAQ, and links to
 * the other pages here plus the app.
 *
 * WHY A SHARED COMPONENT
 *
 * The three pages must not drift: the same definition, the same internal links,
 * the same structured-data shape, the same call to action. Drift is how a site
 * ends up telling a crawler three different things about itself.
 */

export type AnswerSection = {
  heading: string;
  body: ReactNode;
  /** Anchor id, so a section can be linked to (and used as an FAQ target). */
  id?: string;
};

export type AnswerFaq = { question: string; answer: string };

export type AnswerPageProps = {
  /** Small line above the H1, e.g. "Anonymous messaging, explained". */
  eyebrow: string;
  title: string;
  /** The answer, in one or two sentences, above the fold. */
  lead: string;
  sections: readonly AnswerSection[];
  faqs: readonly AnswerFaq[];
  /** The page's own graph, from `contentPageGraph`. */
  graph: unknown;
  related?: readonly { href: string; label: string }[];
};

export default function AnswerPage({
  eyebrow,
  title,
  lead,
  sections,
  faqs,
  graph,
  related,
}: AnswerPageProps) {
  const others = related ?? ANSWER_PAGES.map((page) => ({ href: page.path, label: page.label }));

  return (
    <main
      data-safe-snapshot
      className="relative min-h-screen overflow-hidden theme-bg-gradient text-white px-4 py-16 pb-28"
    >
      <JsonLd data={graph} />

      {/* The signature Whisper backdrop — same three glows as every public page. */}
      <div className="pointer-events-none absolute -top-40 -left-40 h-96 w-96 rounded-full bg-purple-600/25 blur-[150px]" />
      <div className="pointer-events-none absolute bottom-0 right-0 h-[500px] w-[500px] rounded-full bg-purple-600/20 blur-[180px]" />
      <div className="pointer-events-none absolute top-1/3 right-[-80px] h-72 w-72 rounded-full bg-cyan-500/10 blur-[130px]" />

      <div className="relative z-10 mx-auto max-w-3xl">
        <GlassPanel strong className="rounded-3xl p-8 md:p-12">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-purple-300">{eyebrow}</p>
          <h1 className="page-title mt-3">{title}</h1>
          <p className="page-subtitle mt-4 text-base leading-7 text-gray-300">{lead}</p>

          {/* The definition, quoted verbatim from lib/seo.ts. One sentence a
              search result or an answer engine can lift without paraphrasing. */}
          <div className="mt-6 rounded-2xl border border-white/10 bg-white/[0.04] p-4 text-left">
            <p className="text-sm leading-6 text-gray-300">
              <strong className="text-white">In one sentence:</strong> {BRAND_DEFINITION}
            </p>
          </div>

          <div className="mt-7 flex flex-wrap items-center gap-3">
            <Link
              href="/signup"
              className="rounded-2xl px-6 py-3 text-sm font-semibold text-white"
              style={{ background: "linear-gradient(100deg,#12a5fd,#7656fa)" }}
            >
              Create your whisper link
            </Link>
            <Link
              href="/help-center"
              className="rounded-2xl border border-white/15 px-5 py-3 text-sm font-semibold text-gray-200"
            >
              Help centre
            </Link>
          </div>
        </GlassPanel>

        <div className="mt-6 space-y-5">
          {sections.map((section) => (
            <GlassPanel key={section.heading} className="rounded-3xl p-7" as="section">
              <h2 id={section.id} className="text-lg font-bold text-white">
                {section.heading}
              </h2>
              <div className="mt-3 space-y-3 text-sm leading-6 text-gray-300">{section.body}</div>
            </GlassPanel>
          ))}

          <GlassPanel className="rounded-3xl p-7" as="section">
            <h2 className="text-lg font-bold text-white">Questions people ask</h2>
            {/* Never collapsed and never rendered on click: an answer that only
                exists after hydration is an answer most crawlers never see. */}
            <dl className="mt-4 space-y-5">
              {faqs.map((faq) => (
                <div key={faq.question}>
                  <dt className="text-sm font-semibold text-white">{faq.question}</dt>
                  <dd className="mt-1 text-sm leading-6 text-gray-300">{faq.answer}</dd>
                </div>
              ))}
            </dl>
          </GlassPanel>

          <GlassPanel className="rounded-3xl p-7" as="aside">
            <h2 className="text-lg font-bold text-white">Keep reading</h2>
            <ul className="mt-3 space-y-2 text-sm">
              <li>
                <Link href="/" className="text-purple-300 hover:text-purple-200">
                  Whisper — anonymous messaging, explained on the homepage
                </Link>
              </li>
              {others.map((item) => (
                <li key={item.href}>
                  <Link href={item.href} className="text-purple-300 hover:text-purple-200">
                    {item.label}
                  </Link>
                </li>
              ))}
              <li>
                <Link href="/community-guidelines" className="text-purple-300 hover:text-purple-200">
                  Community guidelines — what anonymity does not excuse
                </Link>
              </li>
              <li>
                <Link href="/privacy" className="text-purple-300 hover:text-purple-200">
                  Privacy policy — what Whisper stores
                </Link>
              </li>
            </ul>
          </GlassPanel>
        </div>
      </div>
    </main>
  );
}
