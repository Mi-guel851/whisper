import type { Metadata } from "next";

/**
 * The admin sign-in page's own segment.
 *
 * It exists for two things the page itself cannot do, because the page is a
 * client component:
 *
 *   1. `noindex`. The root layout lets crawlers index every page, and this
 *      address is not linked from anywhere. The middleware also sends
 *      `X-Robots-Tag`; the meta tag is the belt to that pair of braces.
 *   2. `force-dynamic`. A statically rendered page is served with a long
 *      shared-cache lifetime by Next, and the middleware's `private, no-store`
 *      is not worth arguing about. Rendering on demand costs nothing here —
 *      the page fetches no data — and keeps the response headers honest.
 */
export const metadata: Metadata = {
  title: "Admin sign in",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default function AdminLoginLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
