import { NextResponse } from "next/server";

import { appleAppSiteAssociation } from "@/lib/appLinks";

/**
 * iOS UNIVERSAL LINKS — the Apple App Site Association for `whi-sper.me`.
 *
 * Served from `https://whi-sper.me/.well-known/apple-app-site-association`
 * with `Content-Type: application/json`, no redirect, no `.json` extension.
 * Requires the `associated-domains` entitlement (`applinks:whi-sper.me`) in the
 * built binary — see whisper-native/app.json → `expo.ios.associatedDomains`.
 *
 * The document and the team-id rule are in `lib/appLinks.ts`. Until
 * `APPLE_TEAM_ID` is a real Apple Developer Team ID this answers 404 —
 * deliberately, because a placeholder would be cached by Apple's CDN and fail
 * verification in a way that is much harder to diagnose than a clean 404 (which
 * simply leaves links in the browser).
 */
export function GET() {
  const document = appleAppSiteAssociation({
    APPLE_TEAM_ID: process.env.APPLE_TEAM_ID,
    APPLE_APP_LINK_BUNDLE_ID: process.env.APPLE_APP_LINK_BUNDLE_ID,
  });

  if (!document) {
    return NextResponse.json(
      { error: "Universal links are not configured for this deployment." },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
  }

  return NextResponse.json(document, {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "public, max-age=300, s-maxage=300",
    },
  });
}
