import { NextResponse } from "next/server";

import { assetLinksStatements } from "@/lib/appLinks";

/**
 * ANDROID APP LINKS — Digital Asset Links for `https://whi-sper.me`.
 *
 * A verified link (an `https://whi-sper.me/...` URL opening the installed app
 * instead of the browser) requires this exact file, served from the exact host,
 * over HTTPS, with a valid certificate and no redirect.
 *
 * The document itself — and the rule that a fingerprint is never invented — is
 * in `lib/appLinks.ts`. With nothing configured this answers a valid EMPTY
 * list, which Google reads as "no app is associated" and leaves every link on
 * the website.
 *
 * Operator setup (the SHA-256 values) is in docs/DOMAIN-MIGRATION.md.
 */
export function GET() {
  return NextResponse.json(
    assetLinksStatements({
      ANDROID_APP_LINK_SHA256: process.env.ANDROID_APP_LINK_SHA256,
      ANDROID_APP_LINK_PACKAGE: process.env.ANDROID_APP_LINK_PACKAGE,
    }),
    {
      status: 200,
      headers: {
        /* Google re-reads this file; a short cache lets a newly registered
           signing key take effect without waiting a day. */
        "Cache-Control": "public, max-age=300, s-maxage=300",
        "Content-Type": "application/json",
      },
    }
  );
}
