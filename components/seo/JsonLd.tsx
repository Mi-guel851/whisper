import type { ReactNode } from "react";

/**
 * Structured data, injected once per page.
 *
 * A server component on purpose: the JSON must be in the HTML a crawler
 * receives, not added by hydration. Next renders this inline in the document
 * head/body, which is what Google and the answer-engine crawlers read.
 *
 * The payload is always built server-side from constants in `lib/seo.ts` — no
 * user input ever reaches this string, which is why the raw injection is safe.
 */
export default function JsonLd({ data }: { data: unknown }) {
  return (
    <script
      type="application/ld+json"
      // eslint-disable-next-line react/no-danger -- server-built constants only
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }}
    />
  );
}

export type { ReactNode };
