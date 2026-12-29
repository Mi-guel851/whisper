import type { MetadataRoute } from "next";

import { siteOrigin } from "@/lib/siteUrl";

/**
 * ROBOTS — one canonical host, one sitemap, and an explicit welcome to the
 * crawlers behind AI answers.
 *
 * WHAT WAS WRONG
 *
 * The rules were a single `*` group with an allow and a list of disallowed
 * paths. Functionally that already permitted everything public, but it left two
 * things to chance:
 *
 *   - `*` is a *default*, and a default can be tightened later by someone
 *     blocking "bots" at large. Answer engines are the one class of crawler
 *     Whisper actively wants: being absent from ChatGPT, Perplexity, Copilot and
 *     Claude answers is not neutral, it is a competitor being cited instead.
 *   - nothing said *which* URL is the sitemap's home, so a crawler that arrived
 *     on the retired host could sit there.
 *
 * So the AI/search agents are named. They are allowed the public pages and the
 * same private paths are withheld from them as from everyone. Naming them is not
 * access control — every private route still enforces auth — it is a published
 * choice about being readable.
 *
 * `/u/<username>` stays `noindex` per page (app/u/[username]/layout.tsx) rather
 * than blocked here: a crawler must be able to fetch it to read the `noindex`.
 * Public feed posts are `noindex` too. Nothing in either rule list exposes a
 * user's identity, because none of it is public in the first place.
 */

/** The signed-in product and the API: never a search result. */
const PRIVATE_PATHS = [
  "/api/",
  "/admin",
  "/dashboard",
  "/inbox",
  "/chat",
  "/profile",
  "/settings",
  "/coins",
  "/premium",
  "/notifications",
  "/complete-profile",
  "/login",
  "/signup",
  "/forgot-password",
  "/reset-password",
  "/change-password",
];

/**
 * Search engines and the answer engines whose citations put a brand in front of
 * somebody who never opened a search result page.
 *
 * `Google-Extended` and `Applebot-Extended` are the AI-training/answer switches
 * for those two ecosystems: leaving them unmentioned leaves the decision to a
 * vendor default.
 */
const ANSWER_ENGINES = [
  "GPTBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "ClaudeBot",
  "Claude-User",
  "anthropic-ai",
  "PerplexityBot",
  "Perplexity-User",
  "Googlebot",
  "Google-Extended",
  "Bingbot",
  "DuckDuckBot",
  "Applebot",
  "Applebot-Extended",
  "CCBot",
  "Amazonbot",
  "Meta-ExternalAgent",
  "cohere-ai",
  "YouBot",
];

export default function robots(): MetadataRoute.Robots {
  const origin = siteOrigin();

  return {
    rules: [
      { userAgent: "*", allow: "/", disallow: PRIVATE_PATHS },
      /* Same permissions, stated for the answer engines by name. */
      { userAgent: ANSWER_ENGINES, allow: "/", disallow: PRIVATE_PATHS },
    ],
    sitemap: `${origin}/sitemap.xml`,
    host: origin,
  };
}
