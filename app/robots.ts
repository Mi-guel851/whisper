import type { MetadataRoute } from "next";

import { siteOrigin } from "@/lib/siteUrl";

/**
 * ROBOTS — one canonical host, one sitemap.
 *
 * `host` and `sitemap` both come from `lib/siteUrl.ts`, so a crawler that reads
 * this file on `https://whi-sper.me` is pointed at the same host it is already
 * on. The legacy Vercel hostname permanently redirects here (see
 * `middleware.ts`), and a 308 is the signal that moves an indexed URL — no
 * second sitemap is published under the old name.
 *
 * The disallowed paths are the signed-in product and the API. Blocking them is
 * housekeeping, not access control: every one of those routes still enforces
 * auth, and `/u/<username>` is `noindex` per page rather than blocked, so a
 * crawler can read the `noindex` and drop it.
 */
export default function robots(): MetadataRoute.Robots {
  const origin = siteOrigin();

  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: [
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
        ],
      },
    ],
    sitemap: `${origin}/sitemap.xml`,
    host: origin,
  };
}
