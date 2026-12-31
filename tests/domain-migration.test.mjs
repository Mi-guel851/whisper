/**
 * CUSTOM-DOMAIN MIGRATION GUARDS.
 *
 * `https://whi-sper.me` is Whisper's canonical public origin. The Vercel
 * hostname the app shipped on is legacy: it keeps answering (and permanently
 * redirects browser navigation), but nothing new may be minted there.
 *
 * These tests are the thing that keeps that true. They load the real modules —
 * not copies — so a future edit that reintroduces a hardcoded production host,
 * weakens the redirect, or publishes an invented signing fingerprint fails
 * here instead of in a share sheet six months later.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const require = createRequire(import.meta.url);
const Module = require("node:module");
const root = fileURLToPath(new URL("../", import.meta.url));
const resolve = Module._resolveFilename;
Module._resolveFilename = function (id, ...args) {
  return resolve.call(this, id.startsWith("@/") ? path.join(root, id.slice(2)) : id, ...args);
};
for (const ext of [".ts", ".tsx"]) {
  Module._extensions[ext] = (module, filename) => {
    const { outputText } = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    });
    module._compile(outputText, filename);
  };
}

const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const LEGACY = "whisper-anonymous.vercel.app";
const CANONICAL = "https://whi-sper.me";

/* --------------------------------------------------------------------------- *
 * 1. The shared module is the single source of truth.
 * ------------------------------------------------------------------------- */
const origins = require("../shared/publicOrigins.ts");
const siteUrl = require("../lib/siteUrl.ts");
const appLinks = require("../lib/appLinks.ts");
const nativeUrls = require("../whisper-native/lib/publicUrls.ts");

assert.equal(origins.CANONICAL_PUBLIC_ORIGIN, CANONICAL);
assert.equal(origins.CANONICAL_PUBLIC_HOST, "whi-sper.me");
assert.deepEqual([...origins.LEGACY_PUBLIC_ORIGINS], [`https://${LEGACY}`]);
assert.ok(origins.LEGACY_PUBLIC_HOSTS.includes(LEGACY), "the retired host stays recognised for redirect + normalisation");
assert.ok(origins.isLegacyPublicHost(LEGACY));
assert.ok(origins.isLegacyPublicHost("WHISPER-ANONYMOUS.VERCEL.APP:443"));
assert.ok(origins.isCanonicalPublicHost("whi-sper.me"));
assert.ok(origins.isWwwPublicHost("www.whi-sper.me"));
assert.ok(!origins.isLegacyPublicHost("whisper-anonymous-git-feature.vercel.app"), "preview deployments are not the legacy host");
assert.ok(!origins.isLegacyPublicHost("localhost:3000"));
assert.ok(!origins.shouldRedirectToCanonical("whisper-anonymous-git-feature.vercel.app"));
assert.ok(!origins.shouldRedirectToCanonical("127.0.0.1"));
assert.ok(origins.shouldRedirectToCanonical(LEGACY));
assert.ok(origins.shouldRedirectToCanonical("www.whi-sper.me"));

/* --------------------------------------------------------------------------- *
 * 2. Normalising a public URL never loses the path, query or fragment.
 * ------------------------------------------------------------------------- */
assert.equal(
  origins.rewriteToCanonicalOrigin(`https://${LEGACY}/u/mfoniso?ref=story#top`),
  `${CANONICAL}/u/mfoniso?ref=story#top`
);
assert.equal(origins.rewriteToCanonicalOrigin("https://www.whi-sper.me/post/abc"), `${CANONICAL}/post/abc`);
assert.equal(origins.rewriteToCanonicalOrigin(`${CANONICAL}/u/name`), `${CANONICAL}/u/name`);
for (const untouched of [
  "https://res.cloudinary.com/w3a15ebq/image/upload/x.jpg",
  "https://checkout.paystack.com/xyz",
  "https://api.dicebear.com/9.x/personas/png?seed=a",
  "https://example.com/u/name",
  "not a url",
  "",
]) {
  assert.equal(origins.rewriteToCanonicalOrigin(untouched), untouched, `unrelated URL untouched: ${untouched}`);
}
assert.equal(
  origins.rewriteLegacyHostsInText(`Join me https://${LEGACY}/u/abc and https://www.whi-sper.me/u/abc`),
  `Join me ${CANONICAL}/u/abc and ${CANONICAL}/u/abc`
);

/* --------------------------------------------------------------------------- *
 * 3. A configured origin is validated, and fails closed to the canonical one.
 * ------------------------------------------------------------------------- */
for (const invalid of ["http://whi-sper.me", "javascript:alert(1)", "https://whi-sper.me/app", "https://user:pw@whi-sper.me", "https://whi-sper.me:8443"]) {
  assert.equal(origins.parsePublicOrigin(invalid), null, `rejected: ${invalid}`);
}
assert.equal(origins.parsePublicOrigin("https://staging.whi-sper.me"), "https://staging.whi-sper.me");
assert.equal(origins.parsePublicOrigin("https://whi-sper.me/"), "https://whi-sper.me");

const previousSite = process.env.NEXT_PUBLIC_SITE_URL;
const previousApi = process.env.NEXT_PUBLIC_API_ORIGIN;
delete process.env.NEXT_PUBLIC_SITE_URL;
delete process.env.NEXT_PUBLIC_API_ORIGIN;
assert.equal(siteUrl.siteOrigin(), CANONICAL, "unset domain falls back to the canonical origin");
assert.equal(siteUrl.apiOrigin(), CANONICAL);
assert.equal(siteUrl.publicProfileUrl("mfoniso"), `${CANONICAL}/u/mfoniso`);
assert.equal(siteUrl.publicUrl("/public-feed"), `${CANONICAL}/public-feed`);
assert.equal(siteUrl.siteHost(), "whi-sper.me");

process.env.NEXT_PUBLIC_SITE_URL = "https://stage.whi-sper.me";
assert.equal(siteUrl.siteOrigin(), "https://stage.whi-sper.me", "staging keeps its own origin");
process.env.NEXT_PUBLIC_SITE_URL = "javascript:alert(1)";
assert.equal(siteUrl.siteOrigin(), CANONICAL, "unsafe configuration fails closed");
delete process.env.NEXT_PUBLIC_SITE_URL;
process.env.NEXT_PUBLIC_API_ORIGIN = "https://api.whi-sper.me";
assert.equal(siteUrl.apiOrigin(), "https://api.whi-sper.me", "the API origin is separable from the site origin");
delete process.env.NEXT_PUBLIC_API_ORIGIN;
if (previousSite !== undefined) process.env.NEXT_PUBLIC_SITE_URL = previousSite;
if (previousApi !== undefined) process.env.NEXT_PUBLIC_API_ORIGIN = previousApi;

/* A share minted on the retired host must land on the canonical one; every
   other host (preview, localhost, Capacitor) keeps its own origin. */
const hadWindow = "window" in globalThis;
const previousWindow = globalThis.window;
globalThis.window = { location: { origin: `https://${LEGACY}` } };
assert.equal(siteUrl.shareOrigin(), CANONICAL, "legacy host never mints legacy links");
assert.equal(siteUrl.shareProfileUrl("ana"), `${CANONICAL}/u/ana`);
assert.equal(siteUrl.authRedirectOrigin(), CANONICAL, "OAuth never returns to the retired host");
globalThis.window = { location: { origin: "https://whisper-anonymous-git-x.vercel.app" } };
assert.equal(siteUrl.shareOrigin(), "https://whisper-anonymous-git-x.vercel.app", "previews share their own origin");
globalThis.window = { location: { origin: "http://localhost:3000" } };
assert.equal(siteUrl.shareOrigin(), "http://localhost:3000", "local development is not redirected in copy");
if (hadWindow) globalThis.window = previousWindow;
else delete globalThis.window;

/* --------------------------------------------------------------------------- *
 * 4. The native app has the same rules, and the same fallback.
 * --------------------------------------------------------------------------- */
const previousExpoSite = process.env.EXPO_PUBLIC_SITE_URL;
const previousExpoApi = process.env.EXPO_PUBLIC_API_BASE_URL;
const previousExpoApiUrl = process.env.EXPO_PUBLIC_API_URL;
delete process.env.EXPO_PUBLIC_SITE_URL;
delete process.env.EXPO_PUBLIC_API_BASE_URL;
delete process.env.EXPO_PUBLIC_API_URL;
assert.equal(nativeUrls.siteUrl(), CANONICAL);
assert.equal(nativeUrls.apiUrl(), CANONICAL);
assert.equal(nativeUrls.publicProfileUrl("ana"), `${CANONICAL}/u/ana`);
assert.equal(nativeUrls.publicProfileLabel("ana"), "whi-sper.me/u/ana");
assert.equal(nativeUrls.publicProfileUrl(null), null);
assert.equal(
  nativeUrls.canonicalPublicText(`ghost me https://${LEGACY}`),
  `ghost me ${CANONICAL}`
);
process.env.EXPO_PUBLIC_SITE_URL = "https://stage.whi-sper.me";
assert.equal(nativeUrls.siteUrl(), "https://stage.whi-sper.me");
process.env.EXPO_PUBLIC_SITE_URL = "http://insecure.example";
assert.equal(nativeUrls.siteUrl(), CANONICAL, "native fails closed too");
delete process.env.EXPO_PUBLIC_SITE_URL;
if (previousExpoSite !== undefined) process.env.EXPO_PUBLIC_SITE_URL = previousExpoSite;
if (previousExpoApi !== undefined) process.env.EXPO_PUBLIC_API_BASE_URL = previousExpoApi;
if (previousExpoApiUrl !== undefined) process.env.EXPO_PUBLIC_API_URL = previousExpoApiUrl;

/* --------------------------------------------------------------------------- *
 * 5. App-link documents publish only what was configured.
 * ------------------------------------------------------------------------- */
const fingerprint = "AA:".repeat(31) + "AA";
assert.deepEqual(appLinks.assetLinksStatements({}), [], "no fingerprint configured → no association, not a guess");
assert.deepEqual(appLinks.assetLinksStatements({ ANDROID_APP_LINK_SHA256: "not-a-fingerprint" }), []);
const statements = appLinks.assetLinksStatements({
  ANDROID_APP_LINK_SHA256: `${fingerprint.toLowerCase()}, ${fingerprint}, garbage`,
});
assert.equal(statements.length, 1);
assert.equal(statements[0].target.namespace, "android_app");
assert.equal(statements[0].target.package_name, "com.whisper.app");
assert.deepEqual(statements[0].target.sha256_cert_fingerprints, [fingerprint], "deduped, upper-cased, invalid entries dropped");
assert.deepEqual(statements[0].relation, ["delegate_permission/common.handle_all_urls"]);
assert.equal(
  appLinks.assetLinksStatements({ ANDROID_APP_LINK_SHA256: fingerprint, ANDROID_APP_LINK_PACKAGE: "com.other.app" })[0].target.package_name,
  "com.other.app"
);
assert.equal(
  appLinks.assetLinksStatements({ ANDROID_APP_LINK_SHA256: fingerprint, ANDROID_APP_LINK_PACKAGE: "bad package name!" })[0].target.package_name,
  "com.whisper.app",
  "an invalid override falls back to the real package"
);

assert.equal(appLinks.appleAppSiteAssociation({}), null, "no team id → no document (404), never a placeholder");
assert.equal(appLinks.appleAppSiteAssociation({ APPLE_TEAM_ID: "short" }), null);
const aasa = appLinks.appleAppSiteAssociation({ APPLE_TEAM_ID: "ab12cd34ef" });
assert.deepEqual(aasa.applinks.details[0].appIDs, ["AB12CD34EF.com.whisper.app"]);
/* Modern components format: exclusions first, then exactly the claimed set. */
const components = aasa.applinks.details[0].components;
const claimed = components.filter((c) => !c.exclude).map((c) => c["/"]);
const excluded = components.filter((c) => c.exclude).map((c) => c["/"]);
assert.deepEqual(claimed, ["/post/*", "/chat/*", "/call/*"], "AASA claims exactly the Android set");
assert.ok(components.findIndex((c) => !c.exclude) > components.map((c) => !!c.exclude).lastIndexOf(true), "exclusions evaluated first");
for (const path of ["/api/*", "/.well-known/*", "/login", "/coins", "/premium"]) {
  assert.ok(excluded.includes(path), `AASA excludes ${path}`);
}
assert.ok(!claimed.some((value) => value.startsWith("/u/")), "the whisper page stays on the web");
assert.ok(!claimed.some((value) => value.startsWith("/public-feed")), "the feed stays on the web");

/* --------------------------------------------------------------------------- *
 * 6. The redirect is host-specific, preserves the request, and spares /api.
 * ------------------------------------------------------------------------- */
const middleware = read("middleware.ts");
assert.match(middleware, /shouldRedirectToCanonical\(host\)/, "the redirect is driven by the shared host list");
assert.match(middleware, /NextResponse\.redirect\(target, 308\)/, "permanent redirect, method-preserving");
assert.match(middleware, /pathname === "\/api" \|\| pathname\.startsWith\("\/api\/"\)/, "API traffic is never redirected");
assert.match(middleware, /method !== "GET" && method !== "HEAD"/, "non-browser methods are never redirected");
assert.match(middleware, /new URL\(`\$\{pathname\}\$\{search\}`, CANONICAL_PUBLIC_ORIGIN\)/, "path and query are preserved");
assert.ok(
  middleware.indexOf("canonicalHostRedirect(req)") < middleware.indexOf("const nonce"),
  "the redirect runs before any other middleware work"
);

/* --------------------------------------------------------------------------- *
 * 7. Metadata, sitemap and robots all speak the same origin.
 * ------------------------------------------------------------------------- */
const layout = read("app/layout.tsx");
assert.match(layout, /metadataBase: new URL\(siteOrigin\(\)\)/);
assert.match(layout, /openGraph/);
assert.match(layout, /twitter/);
assert.match(layout, /alternates: \{ canonical: "\/" \}/);
/* The graph moved to lib/seo.ts on 2026-12-29 so the discovery pages can share
   one definition; the contract is unchanged, so it is re-stated where the code
   now lives rather than deleted. */
const seoLib = read("lib/seo.ts");
assert.match(seoLib, /"@type": "WebSite"/, "structured data names the site");
assert.match(seoLib, /"@type": "Organization"/, "structured data names the publisher");
assert.match(layout, /siteGraph\(siteOrigin\(\)\)/, "structured data uses the canonical origin");
assert.match(read("app/sitemap.ts"), /siteOrigin\(\)/);
assert.match(read("app/robots.ts"), /sitemap: `\$\{origin\}\/sitemap\.xml`/);
assert.match(read("app/opengraph-image.tsx"), /siteOrigin\(\)/);
assert.match(read("app/manifest.ts"), /start_url: "\/"/);
for (const page of ["app/login/page.tsx", "app/signup/page.tsx"]) {
  assert.match(read(page), /authRedirectOrigin\(\)/, `${page} sends OAuth back to a canonical-aware origin`);
}
const profileLayout = read("app/u/[username]/layout.tsx");
assert.match(profileLayout, /publicProfileUrl\(username\)/, "profile previews use the canonical link builder");
assert.match(profileLayout, /index: false/, "anonymous profiles stay out of search");

/* --------------------------------------------------------------------------- *
 * 8. No application code hardcodes the retired host.
 * ------------------------------------------------------------------------- */
const ALLOWED_LEGACY_REFERENCES = new Set([
  "shared/publicOrigins.ts", // the one legitimate declaration + redirect rules
  "middleware.ts", // explains which hosts it redirects
  "lib/admin/announcements.ts", // allowed CTA hosts, kept during the transition
  "shared/appLinkRouting.ts", // inbound-link recognition mirror of publicOrigins, guard-tested to match
]);
const walk = (dir, out = []) => {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    if (["node_modules", ".next", ".git"].includes(entry.name)) continue;
    const relative = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) walk(relative, out);
    else if (/\.(ts|tsx|js|mjs|cjs|json|html)$/.test(entry.name)) out.push(relative);
  }
  return out;
};
const offenders = [];
for (const dir of ["app", "components", "lib", "shared", "public", "whisper-native/app", "whisper-native/lib", "whisper-native/components", "whisper-native/plugins"]) {
  for (const file of walk(dir)) {
    if (ALLOWED_LEGACY_REFERENCES.has(file)) continue;
    if (read(file).includes(LEGACY)) offenders.push(file);
  }
}
assert.deepEqual(offenders, [], "no application file may reference the retired host");
assert.ok(!read("whisper-native/app.json").includes(LEGACY));
assert.match(read("capacitor.config.ts"), /url: 'https:\/\/whi-sper\.me'/);

/* --------------------------------------------------------------------------- *
 * 9. App-link declarations point at the canonical host on both platforms.
 * --------------------------------------------------------------------------- */
const expoConfig = JSON.parse(read("whisper-native/app.json"));
assert.deepEqual(expoConfig.expo.ios.associatedDomains, ["applinks:whi-sper.me"]);
assert.ok(
  expoConfig.expo.plugins.some((plugin) => plugin === "./plugins/withWhisperAppLinks"),
  "the Android app-link plugin is part of every prebuild"
);
assert.equal(expoConfig.expo.scheme, "whisper", "the custom scheme is preserved for installed builds");
assert.match(read("android/app/src/main/AndroidManifest.xml"), /android:autoVerify="true"/);
assert.match(read("android/app/src/main/AndroidManifest.xml"), /android:host="whi-sper\.me"/);

console.log("domain migration guards: ok");
