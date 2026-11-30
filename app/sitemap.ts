import type { MetadataRoute } from "next";

import { siteOrigin } from "@/lib/siteUrl";

/**
 * SITEMAP — public, indexable pages only.
 *
 * The canonical origin comes from `lib/siteUrl.ts`, so every URL in this file
 * is `https://whi-sper.me/...` in production and follows the deployment
 * automatically everywhere else. `sitemap.xml` is referenced from
 * `app/robots.ts`, which is how crawlers find it on the new domain without any
 * dashboard step.
 *
 * Deliberately absent:
 *
 *   /u/<username>   anonymous-message links. They are `noindex` by design
 *                   (app/u/[username]/layout.tsx) and enumerating them would
 *                   publish a directory of every handle. They still work; they
 *                   just are not advertised.
 *   /post/<id>      shared feed posts; ephemeral (7-day expiry) and `noindex`
 *                   when unavailable.
 *   every signed-in screen (dashboard, inbox, chat, coins, settings, admin…)
 *                   — no standalone public value and some carry user data.
 *   /api/*          route handlers, never pages.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const origin = siteOrigin();
  const lastModified = new Date();

  const pages: Array<{ path: string; priority: number; changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"] }> = [
    { path: "/", priority: 1, changeFrequency: "weekly" },
    { path: "/help-center", priority: 0.7, changeFrequency: "monthly" },
    { path: "/community-guidelines", priority: 0.6, changeFrequency: "yearly" },
    { path: "/contact-support", priority: 0.6, changeFrequency: "yearly" },
    { path: "/privacy", priority: 0.5, changeFrequency: "yearly" },
    { path: "/terms", priority: 0.5, changeFrequency: "yearly" },
  ];

  return pages.map(({ path, priority, changeFrequency }) => ({
    url: `${origin}${path}`,
    lastModified,
    changeFrequency,
    priority,
  }));
}
