import type { Metadata } from "next";

import { PLAY_STORE_READY, PLAY_STORE_URL } from "@/lib/appConfig";
import { siteOrigin } from "@/lib/siteUrl";

/**
 * THE DISCOVERY LAYER — one place that answers "what is Whisper, what is this
 * page, and which URL is canonical".
 *
 * WHY THIS FILE EXISTS AT ALL
 *
 * Three defects were keeping Whisper out of search and out of AI answers, and
 * all three were structural rather than cosmetic:
 *
 *   1. **Every page inherited the homepage's canonical.** The root layout
 *      declared `alternates.canonical: "/"` and no public page overrode it, so
 *      `/help-center`, `/privacy`, `/terms`, `/community-guidelines` and
 *      `/contact-support` each told crawlers "the real version of me is the
 *      homepage". A page that points its canonical elsewhere is not indexed on
 *      its own merits — it is dropped. That is the literal meaning of "not fully
 *      indexed".
 *
 *   2. **The homepage shipped an empty document.** `app/page.tsx` returned a
 *      loader while it checked for a session, and that check runs in an effect,
 *      so the server-rendered HTML for `/` was a spinner. Googlebot executes
 *      JavaScript and could still see the landing; the crawlers behind AI
 *      answers — GPTBot, OAI-SearchBot, ClaudeBot, PerplexityBot, CCBot — mostly
 *      do not. For them the front door was a blank page.
 *
 *   3. **Nothing answered the question.** The landing is a slogan ("Say what you
 *      actually think. Anonymously.") and the help centre is app instructions.
 *      Neither contains a page that says, in the words people type, "this is an
 *      anonymous messaging app; here is how you receive anonymous messages; here
 *      is how you post anonymously".
 *
 * So: one metadata helper (canonical is always *this* page), one structured-data
 * builder (the facts an answer engine can lift verbatim), and pages built on
 * both. `tests/discovery-seo.test.mjs` asserts all of it.
 */

/** The canonical origin used in every machine-readable statement below. */
export const CANONICAL_ORIGIN = "https://whi-sper.me";

/** The one-sentence definition. Reused verbatim, because answer engines quote
 *  the first sentence that answers the question — a different paraphrase on
 *  every page is how a brand gets described four ways. */
export const BRAND_DEFINITION =
  "Whisper is an anonymous messaging app: you create a personal link, share it anywhere, and anyone can send you a message without a name, a phone number, or an account.";

/** What Whisper is, in one line, for metadata and answer engines. */
/** Real third-party profiles of the brand, e.g. "https://x.com/whi_sper". Empty
 *  until they exist: a `sameAs` list of our own URLs would be self-citation. */
export const BRAND_PROFILES: string[] = [];

export const SITE_DESCRIPTION =
  "Whisper is an anonymous messaging app. Create your own whisper link, receive anonymous messages from anyone, post anonymously on the public feed, and chat with no names and no phone numbers.";

export type PageMetaInput = {
  /** The page's own title. The brand suffix is spelled here, not inherited. */
  title: string;
  description: string;
  /** This page's path, e.g. "/receive-anonymous-messages". */
  path: string;
  /** Alt text for the shared card. */
  ogAlt?: string;
};

/**
 * Metadata for a public page: unique title, unique description, and a canonical
 * pointing at THIS page.
 *
 * The canonical is the whole point. Every public route must call this (or state
 * its own `alternates`) or it inherits the homepage's and cannot be indexed
 * separately.
 */
export function pageMetadata({ title, description, path, ogAlt }: PageMetaInput): Metadata {
  const origin = siteOrigin();
  const canonical = path === "/" ? "/" : path;
  return {
    title,
    description,
    alternates: { canonical },
    openGraph: {
      type: "website",
      url: canonical,
      siteName: "Whisper",
      title,
      description,
      locale: "en_US",
      images: [{ url: `${origin}/og-image.png`, width: 1200, height: 630, alt: ogAlt ?? "Whisper" }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [`${origin}/og-image.png`],
    },
  };
}

type JsonLdNode = Record<string, unknown>;

/** The site itself: who publishes these pages, and what the product is. */
export function siteGraph(origin: string = siteOrigin()): JsonLdNode {
  const download = PLAY_STORE_READY ? PLAY_STORE_URL : null;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": `${origin}/#website`,
        url: `${origin}/`,
        name: "Whisper",
        alternateName: ["whi-sper.me", "Whisper anonymous messaging"],
        inLanguage: "en",
        description: BRAND_DEFINITION,
        publisher: { "@id": `${origin}/#organization` },
      },
      {
        "@type": "Organization",
        "@id": `${origin}/#organization`,
        name: "Whisper",
        url: `${origin}/`,
        logo: `${origin}/brand-mark-256.png`,
        description: BRAND_DEFINITION,
        /* The answer-engine "who is this company" node. `sameAs` is the list of
           third-party places a model can cross-check the brand against — store
           listing, social profiles, directory entries. Self-references do not
           count as corroboration, so it stays empty until those exist rather
           than pointing back at our own pages (see the discovery doc). */
        ...(BRAND_PROFILES.length ? { sameAs: BRAND_PROFILES } : {}),
      },
      {
        "@type": ["SoftwareApplication", "WebApplication"],
        "@id": `${origin}/#app`,
        name: "Whisper",
        applicationCategory: "SocialNetworkingApplication",
        applicationSubCategory: "Anonymous messaging",
        operatingSystem: "Android, Web",
        url: `${origin}/`,
        description: BRAND_DEFINITION,
        ...(download ? { downloadUrl: download } : {}),
        offers: [{ "@type": "Offer", price: "0", priceCurrency: "USD", description: "Free to create a link and receive anonymous messages." }],
        featureList: [
          "Anonymous messages through a personal whisper link",
          "Anonymous posts on a public feed",
          "Anonymous one-to-one chats with no names or phone numbers",
          "Photos and voice notes inside anonymous messages",
          "Chats that clear themselves after 24 hours",
        ],
        publisher: { "@id": `${origin}/#organization` },
      },
    ],
  };
}

export type FaqItem = { question: string; answer: string };

export function faqGraph(items: readonly FaqItem[], origin: string = siteOrigin()): JsonLdNode {
  return {
    "@type": "FAQPage",
    "@id": `${origin}/#faq`,
    mainEntity: items.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: { "@type": "Answer", text: item.answer },
    })),
  };
}

export type ContentPageGraphInput = {
  path: string;
  title: string;
  description: string;
  /** The H1, if it differs from the metadata title. */
  headline?: string;
  faqs?: readonly FaqItem[];
  /** Ordered steps, when the page answers "how do I…". Lets an answer engine
   *  extract a procedure instead of paraphrasing prose. */
  howTo?: { name: string; steps: readonly { name: string; text: string }[] };
  breadcrumbLabel?: string;
};

/**
 * The graph for a content page: the page, its breadcrumb, and — when it has one
 * — the FAQ / HowTo body an answer engine should quote.
 */
export function contentPageGraph(input: ContentPageGraphInput, origin: string = siteOrigin()): JsonLdNode {
  const url = `${origin}${input.path}`;
  const faqId = `${url}#faq`;
  const howToId = `${url}#howto`;
  const mainEntity = [
    ...(input.faqs?.length ? [{ "@id": faqId }] : []),
    ...(input.howTo ? [{ "@id": howToId }] : []),
  ];

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        "@id": `${url}#webpage`,
        url,
        name: input.title,
        headline: input.headline ?? input.title,
        description: input.description,
        inLanguage: "en",
        isPartOf: { "@id": `${origin}/#website` },
        about: { "@id": `${origin}/#app` },
        publisher: { "@id": `${origin}/#organization` },
        ...(mainEntity.length ? { mainEntity } : {}),
      },
      {
        "@type": "BreadcrumbList",
        "@id": `${url}#breadcrumb`,
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Whisper", item: `${origin}/` },
          { "@type": "ListItem", position: 2, name: input.breadcrumbLabel ?? input.title, item: url },
        ],
      },
      ...(input.faqs?.length ? [{ ...faqGraph(input.faqs, origin), "@id": faqId }] : []),
      ...(input.howTo
        ? [{
            "@type": "HowTo",
            "@id": howToId,
            name: input.howTo.name,
            totalTime: "PT2M",
            step: input.howTo.steps.map((step, index) => ({
              "@type": "HowToStep",
              position: index + 1,
              name: step.name,
              text: step.text,
              url: `${url}#step-${index + 1}`,
            })),
          }]
        : []),
    ],
  };
}

/** The pages built for the questions people actually type. One list, so the
 *  sitemap, the footer and the pages' own "related" blocks cannot drift. */
export const ANSWER_PAGES = [
  {
    path: "/anonymous-messaging-app",
    label: "Anonymous messaging app",
    title: "Whisper — the anonymous messaging app",
    description:
      "Whisper is an anonymous messaging app: share a personal link, receive anonymous messages, post anonymously, and chat without names or phone numbers.",
  },
  {
    path: "/receive-anonymous-messages",
    label: "Receive anonymous messages",
    title: "How to receive anonymous messages — Whisper",
    description:
      "Create a whisper link, share it in your bio or story, and anonymous messages arrive in your inbox. No app needed for the sender, no name attached.",
  },
  {
    path: "/post-anonymously",
    label: "Post anonymously",
    title: "How to post anonymously — Whisper",
    description:
      "Post to Whisper's public feed without your name, photo or username attached. Here is what anonymity does and does not cover when you post.",
  },
] as const;
