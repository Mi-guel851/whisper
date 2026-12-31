/**
 * THE APP-LINK DOCUMENTS, AS PURE FUNCTIONS.
 *
 * `/​.well-known/assetlinks.json` and
 * `/​.well-known/apple-app-site-association` are served by thin route handlers
 * (`app/.well-known/…/route.ts`); the logic that decides *what* to serve lives
 * here so it can be unit-tested without a running server, and so the two
 * answers cannot drift.
 *
 * NOTHING IN HERE INVENTS AN IDENTIFIER
 *
 *   - Android needs the package name AND the SHA-256 of the certificate the
 *     installed APK is signed with. Fingerprints come from
 *     `ANDROID_APP_LINK_SHA256` (comma-separated, multi-fingerprint: EVERY
 *     binary that claims these links must be listed — the Expo/EAS signing
 *     certificate, the Capacitor shell's certificate, and the Play App
 *     Signing certificate if Play re-signs; both binaries share package
 *     `com.whisper.app`, so one statement carries all of them).
 *     With none configured the document is a valid EMPTY list — "no app is
 *     associated" — which is the truthful state and leaves links on the web.
 *   - iOS needs the Apple Developer Team ID that signed the binary; it comes
 *     from `APPLE_TEAM_ID`. Until it is set there is no document (the route
 *     answers 404) rather than one with a placeholder team id, which Apple
 *     would cache and fail to verify in a much harder-to-diagnose way.
 */

import { AASA_EXCLUDED_PATHS, APP_LINK_PACKAGE, CLAIMED_AASA_PATHS } from "@/shared/appLinkRouting";

/** `whisper-native/app.json` → expo.android.package / expo.ios.bundleIdentifier. */
export const DEFAULT_APP_ID = APP_LINK_PACKAGE;

const FINGERPRINT = /^([0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2}$/;
const PACKAGE_NAME = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/;
const TEAM_ID = /^[A-Z0-9]{10}$/;

/**
 * The claimed paths, from the single source (`shared/appLinks.js` via
 * `shared/appLinkRouting.ts`): ONLY `/post/*`, `/chat/*`, `/call/*`.
 * `/u/<name>`, `/public-feed` and `/notifications` are deliberately NOT
 * claimed (X-style): browsing stays on the web, shared content opens the
 * app, and the web smart banner offers the app on the unclaimed surfaces.
 * The Expo prebuild plugin and the Capacitor manifest declare exactly this
 * set — tests/app-links.test.mjs pins all three to the shared source.
 */
export const APP_LINK_PATHS = CLAIMED_AASA_PATHS;

export type AssetLinkStatement = {
  relation: string[];
  target: {
    namespace: "android_app";
    package_name: string;
    sha256_cert_fingerprints: string[];
  };
};

/** Distinct, upper-case, well-formed SHA-256 fingerprints from a raw env value. */
export function parseAndroidFingerprints(raw: string | null | undefined): string[] {
  const seen = new Set<string>();
  for (const part of (raw ?? "").split(",")) {
    const value = part.trim().toUpperCase();
    if (FINGERPRINT.test(value)) seen.add(value);
  }
  return [...seen];
}

/** The package the document names — validated, defaulted, never arbitrary text. */
export function androidPackageName(raw: string | null | undefined): string {
  const configured = (raw ?? "").trim();
  return PACKAGE_NAME.test(configured) ? configured : DEFAULT_APP_ID;
}

/**
 * The Digital Asset Links document.
 *
 * An empty array is a legitimate response: it says "this host delegates to no
 * Android app", so every link opens the website. That is the correct answer
 * until the operator supplies a real signing certificate.
 */
export function assetLinksStatements(
  env: { ANDROID_APP_LINK_SHA256?: string | null; ANDROID_APP_LINK_PACKAGE?: string | null } = {}
): AssetLinkStatement[] {
  const fingerprints = parseAndroidFingerprints(env.ANDROID_APP_LINK_SHA256);
  if (!fingerprints.length) return [];
  return [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: androidPackageName(env.ANDROID_APP_LINK_PACKAGE),
        sha256_cert_fingerprints: fingerprints,
      },
    },
  ];
}

export type AasaComponent = { "/": string; exclude?: true };

export type AppleAppSiteAssociation = {
  applinks: {
    details: Array<{ appIDs: string[]; components: AasaComponent[] }>;
  };
};

/**
 * The Apple App Site Association document, or null when universal links are
 * not configured (the route then answers 404).
 */
export function appleAppSiteAssociation(
  env: { APPLE_TEAM_ID?: string | null; APPLE_APP_LINK_BUNDLE_ID?: string | null } = {}
): AppleAppSiteAssociation | null {
  const team = (env.APPLE_TEAM_ID ?? "").trim().toUpperCase();
  if (!TEAM_ID.test(team)) return null;
  const bundle = androidPackageName(env.APPLE_APP_LINK_BUNDLE_ID);
  /* Modern `components` format (iOS 13+; the legacy `paths` array is
     deprecated and cannot express exclusions). Exclusions come FIRST —
     Apple evaluates components in order — so /api/*, /.well-known/*, auth,
     payment and admin URLs can never be claimed even if a future claimed
     prefix overlaps them. The claimed components are exactly the Android
     set: no drift between platforms. */
  return {
    applinks: {
      details: [
        {
          appIDs: [`${team}.${bundle}`],
          components: [
            ...AASA_EXCLUDED_PATHS.map((path): AasaComponent => ({ "/": path, exclude: true })),
            ...CLAIMED_AASA_PATHS.map((path): AasaComponent => ({ "/": path })),
          ],
        },
      ],
    },
  };
}
