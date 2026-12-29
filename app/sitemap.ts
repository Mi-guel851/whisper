import type { MetadataRoute } from "next";

import { ANSWER_PAGES } from "@/lib/seo";
import { siteOrigin } from "@/lib/siteUrl";

/**
 * SITEMAP — every public page that is worth indexing, and nothing else.
 *
 * TWO THINGS FIXED HERE
 *
 *  1. **The discovery pages were missing.** `/anonymous-messaging-app`,
 *     `/receive-anonymous-messages` and `/post-anonymously` are the pages built
 *     for the questions people actually type; a sitemap that omits them is a
 *     sitemap of a site with no answers on it. They come from `ANSWER_PAGES`, so
 *     adding a page there adds it here.
 *
 *  2. **`lastModified` was `new Date()` for every URL, on every request.** That
 *     tells a crawler the whole site changed seconds ago, every time it asks —
 *     and a signal that is always "everything changed" is a signal crawlers learn
 *     to discount. Each entry now carries the date its content last actually
 *     changed.
 *
 * Deliberately absent, unchanged:
 *
 *   /u/<username>   anonymous-message links. `noindex` by design
 *                   (app/u/[username]/layout.tsx); enumerating them would
 *                   publish a directory of every handle.
 *   /post/<id>      shared feed posts; ephemeral (seven-day expiry) and `noindex`.
 *   every signed-in screen (dashboard, inbox, chat, coins, settings, admin…)
 *   /api/*          route handlers, never pages.
 */

/** The date each page's copy last changed. Bump the one you edited. */
const CONTENT_CHANGED: Record<string, string> = {
  "/": "2026-12-29",
  "/anonymous-messaging-app": "2026-12-29",
  "/receive-anonymous-messages": "2026-12-29",
  "/post-anonymously": "2026-12-29",
  "/help-center": "2026-12-29",
  "/community-guidelines": "2026-12-29",
  "/contact-support": "2026-12-29",
  "/privacy": "2026-12-29",
  "/terms": "2026-12-29",
};

export default function sitemap(): MetadataRoute.Sitemap {
  const origin = siteOrigin();

  const pages: Array<{
    path: string;
    priority: number;
    changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"];
  }> = [
    { path: "/", priority: 1, changeFrequency: "weekly" },
    /* The three pages built for the queries: high priority, low churn. */
    ...ANSWER_PAGES.map((page) => ({
      path: page.path as string,
      priority: 0.9,
      changeFrequency: "monthly" as const,
    })),
    { path: "/help-center", priority: 0.7, changeFrequency: "monthly" },
    { path: "/community-guidelines", priority: 0.6, changeFrequency: "yearly" },
    { path: "/contact-support", priority: 0.6, changeFrequency: "yearly" },
    { path: "/privacy", priority: 0.5, changeFrequency: "yearly" },
    { path: "/terms", priority: 0.5, changeFrequency: "yearly" },
  ];

  return pages.map(({ path, priority, changeFrequency }) => ({
    url: `${origin}${path}`,
    lastModified: new Date(`${CONTENT_CHANGED[path] ?? "2026-12-29"}T00:00:00.000Z`),
    changeFrequency,
    priority,
  }));
}
