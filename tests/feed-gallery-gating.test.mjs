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
 *      `public_feed_post_photos` with a limit, and FAIL CLOSED: any error —
 *      no such table, no permission, no session — means "not offered";
 *   2. the web composer's multi-select and four-photo limit ride on
 *      `canGallery` — verified AND the probe answered yes — never on the
 *      badge alone;
 *   3. the native composer's picker limit and its "attach up to four"
 *      label ride on the same conjunction;
 *   4. the server route keeps its refund-intact 503 as the safety net for a
 *      client that sends a gallery anyway.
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

/* 2. Web probe: reads the gallery table, and every refusal is "not yet". */
assert.match(webProbe, /from\("public_feed_post_photos"\)/);
assert.match(webProbe, /cachedSupport = !error/);
assert.match(webProbe, /cachedSupport = false/);

const gallerySupport = require("../lib/feedGallerySupport.ts");
assert.equal(gallerySupport.feedGalleriesKnown(), null, "no answer until the probe has been asked");
assert.equal(typeof gallerySupport.feedGalleriesSupported, "function");

/* 3. Native probe: same table, same fail-closed answer. */
assert.match(nativeProbe, /export async function galleriesSupported\(\)/);
assert.match(nativeProbe, /from\("public_feed_post_photos"\)/);
assert.match(nativeProbe, /gallerySupport = !error/);
assert.match(nativeProbe, /gallerySupport = false/);

/* 4. Web composer: the gallery rides on verified AND the probe — the picker
      must not offer four photos a server would refuse after the upload. */
assert.match(webComposer, /const canGallery = canFeature && galleriesOffered/);
assert.match(webComposer, /multiple=\{canGallery\}/);
assert.match(webComposer, /const limit = canGallery \? 4 : 1/);
assert.match(webComposer, /feedGalleriesSupported\(\)\.then/);

/* 5. Native composer: same conjunction gates the picker and its label. */
assert.match(nativeComposer, /const limit = verified && galleriesOffered && !isReply \? 4 : 1/);
assert.match(nativeComposer, /verified && galleriesOffered && !isReply \? "Attach up to four photos" : "Attach a photo"/);
assert.match(nativeComposer, /galleriesSupported\(\)\.then/);

/* 6. The server keeps the refund-intact refusal as the safety net for a
      client that sends a gallery to an unmigrated deployment anyway. */
assert.match(feedPostRoute, /Multi-photo posts aren't available on this server yet\. You have not been charged\./);

console.log("feed-gallery-gating: ok");
