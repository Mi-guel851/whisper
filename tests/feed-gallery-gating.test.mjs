/**
 * GUARDS FOR MULTI-PHOTO GALLERY GATING.
 *
 * The failure these guards prevent: a verified author picks several photos,
 * waits through the uploads, and only then learns — as a toast over a dead
 * post — "Multi-photo posts aren't available on this server yet." That is
 * `/api/coins/feed-post` honestly refusing to lose the extra photos on a
 * database without `public_feed_post_photos`, and it is a refusal the
 * composers should never let a user reach. So, like the photo-mode choice,
 * the gallery is offered only after the deployment has answered that it can
 * store one — and the table itself is the probe:
 *
 *   1. `lib/feedGallerySupport.ts` (web) and `galleriesSupported` in
 *      `whisper-native/lib/feedCapabilities.ts` read
 *      `public_feed_post_photos` with a limit. The deployment is only
 *      pronounced incapable when the TABLE IS MISSING; a read that merely
 *      failed (no session yet, a network blip) is not evidence about the
 *      schema. The web probe additionally waits for the session, because the
 *      table is granted to `authenticated` only — probing as `anon` on mount
 *      answered "no" forever and silently disabled the gallery. (2026-10-20)
 *   2. the web composer's multi-select and four-photo limit ride on
 *      `canGallery`, which is the CAPABILITY **and the badge** (2026-10-20,
 *      revised): multiple photos per post is bought with verification. The
 *      earlier revision made it capability-only and that was reverted — the
 *      product decision is a badge feature, and the server enforces it;
 *   3. the native composer's picker limit and its "attach up to four"
 *      label ride on the same conjunction;
 *   4. the server route keeps its refund-intact 503 as the safety net for a
 *      client that sends a gallery anyway, and refuses more than one photo
 *      from an author without a live badge (403), because a client-side gate
 *      is a courtesy and not a rule.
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

const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const migration = read("supabase/migrations/202610010001_verified_feed_photo_galleries.sql");
const webProbe = read("lib/feedGallerySupport.ts");
const nativeProbe = read("whisper-native/lib/feedCapabilities.ts");
const webComposer = read("components/feed/FeedComposer.tsx");
const nativeComposer = read("whisper-native/app/create-whisper.tsx");
const feedPostRoute = read("app/api/coins/feed-post/route.ts");

/* 1. The probe is meaningful: the migration creates the table and grants
      authenticated readers a select on it, so a limited read can only
      succeed on a database that stores galleries. */
assert.match(migration, /create table if not exists public\.public_feed_post_photos/);
assert.match(migration, /grant select \(post_id, image_index, image_preview\)/);

/* 2. Web probe: reads the gallery table, asks only once the reader is signed
      in, and only a genuinely absent table answers "not supported". */
assert.match(webProbe, /from\("public_feed_post_photos"\)/);
assert.match(webProbe, /await supabase\.auth\.getSession\(\)/);
assert.match(webProbe, /if \(!session\)/);
assert.match(webProbe, /function isMissingTable/);
assert.match(webProbe, /code === "42P01" \|\| code === "PGRST205"/);
assert.match(webProbe, /cachedSupport = false/);
/* The old fail-closed answer — every error means "no galleries" — is the bug
   that made the web composer single-photo on a healthy deployment. */
assert.doesNotMatch(webProbe, /cachedSupport = !error/);

const gallerySupport = require("../lib/feedGallerySupport.ts");
assert.equal(gallerySupport.feedGalleriesKnown(), null, "no answer until the probe has been asked");
assert.equal(typeof gallerySupport.feedGalleriesSupported, "function");

/* 3. Native probe: same table, same fail-closed answer. */
assert.match(nativeProbe, /export async function galleriesSupported\(\)/);
assert.match(nativeProbe, /from\("public_feed_post_photos"\)/);
assert.match(nativeProbe, /gallerySupport = !error/);
assert.match(nativeProbe, /gallerySupport = false/);

/* 4. Web composer: gallery size is the deployment capability AND the
      membership allowance (Free 1, Premium 10, Gold 10 — 2026-11-18; the
      badge's four-photo grant is retired). The picker never offers photos the
      server will refuse. */
assert.match(webComposer, /maxPhotos\?: number/);
assert.match(webComposer, /const canGallery = galleriesOffered && maxPhotos > 1;/);
assert.match(webComposer, /multiple=\{canGallery\}/);
assert.match(webComposer, /const limit = canGallery \? maxPhotos : 1/);
assert.match(webComposer, /feedGalleriesSupported\(\)\.then/);
assert.match(webComposer, /Upgrade membership for a larger gallery\./);
/* Verification still owns the body limit and the featured flag. */
assert.match(webComposer, /featured: canFeature \? featured : false/);
const feedPage = read("app/public-feed/FeedClient.tsx");
assert.match(feedPage, /const maxFeedPhotos = feedPhotoLimitFor\(membershipTier\);/);
assert.match(feedPage, /const maxFeedChars = feedTextLimitFor\(membershipTier\);/);
assert.match(feedPage, /maxChars=\{maxFeedChars\}/);
assert.doesNotMatch(feedPage, /planFor\(/, "the membership table is read through the shared helpers");
assert.match(feedPage, /maxPhotos=\{maxFeedPhotos\}/);

/* 5. Native composer: the same membership allowance gates picker and label. */
assert.match(nativeComposer, /const feedPhotoLimit = feedPhotoLimitFor\(membership\?\.tier \?\? "free"\);/);
assert.match(nativeComposer, /const maxChars = isReply \? REPLY_BODY_LIMIT : feedTextLimitFor\(membership\?\.tier \?\? "free"\);/);
assert.match(nativeComposer, /const limit = galleriesOffered && !isReply \? feedPhotoLimit : 1/);
assert.match(nativeComposer, /galleriesOffered && !isReply && feedPhotoLimit > 1 \? `Attach up to \$\{feedPhotoLimit\} photos` : "Attach a photo"/);
assert.match(nativeComposer, /galleriesSupported\(\)\.then/);

/* 6. The server keeps the refund-intact refusal as the safety net for a
      client that sends a gallery to an unmigrated deployment anyway. */
assert.match(feedPostRoute, /Multi-photo posts aren't available on this server yet\. You have not been charged\./);

/* 7. The route enforces the membership entitlement itself, against the live
      server allowance — never against anything the request body says. */
assert.match(feedPostRoute, /membership_feed_photo_limit/);
assert.match(feedPostRoute, /if \(imagePaths\.length > allowedPhotos\)/);
assert.match(feedPostRoute, /Upgrade membership for a larger gallery\./);
assert.match(feedPostRoute, /Multiple photos are available on normal posts only\./);

/* 8. The read side supports the full 1-10 gallery and is author-agnostic. */
const feedCard = read("components/feed/FeedPostCard.tsx");
const photoRoute = read("app/api/feed/photo/route.ts");
assert.match(feedPostRoute, /const MAX_FEED_PHOTOS = 10;/);
assert.match(feedCard, /photoCount=\{node\.local_photo_urls\?\.length \?\? 1 \+ \(node\.additional_image_previews\?\.length \?\? 0\)\}/);
assert.match(photoRoute, /\.from\("public_feed_post_photos"\)/);
assert.match(photoRoute, /\.eq\("image_index", photoIndex\)/);

