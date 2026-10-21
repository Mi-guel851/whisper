import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// Load the real server-side modules, with only the database/Cloudinary network
// boundary faked. No service-role key is supplied to a browser or HTML fixture.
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
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    });
    module._compile(outputText, filename);
  };
}

process.env.NEXT_PUBLIC_SITE_URL = "https://whisper-anonymous.vercel.app";
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://db.whisper.test";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-fixture";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-fixture";
process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME = "w3a15ebq";

const author = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ids = {
  first: "11111111-1111-4111-8111-111111111111",
  second: "22222222-2222-4222-8222-222222222222",
  text: "33333333-3333-4333-8333-333333333333",
  viewOnce: "44444444-4444-4444-8444-444444444444",
  gallery: "55555555-5555-4555-8555-555555555555",
  missing: "66666666-6666-4666-8666-666666666666",
  hidden: "77777777-7777-4777-8777-777777777777",
  expired: "88888888-8888-4888-8888-888888888888",
};
const urlFor = (name) => `https://res.cloudinary.com/w3a15ebq/image/upload/v1740000000/whisper/feed-photos/${author}/${name}.jpg`;
const expires = new Date(Date.now() + 60 * 60_000).toISOString();
const post = (id, body, image_path = null, extra = {}) => ({
  id, author_id: author, body, image_path,
  hidden: false, is_view_once: false, created_at: new Date().toISOString(), expires_at: expires,
  ...extra,
});
const rows = new Map([
  post(ids.first, "An image of the first place", urlFor("first")),
  post(ids.second, "Another image and another caption", urlFor("second")),
  post(ids.text, 'Text <script>" & dangerous </script> \u202e words'),
  post(ids.viewOnce, "Public caption, private pixels", urlFor("secret"), { is_view_once: true }),
  post(ids.gallery, "Gallery post cover", urlFor("cover")),
  post(ids.missing, "Broken image, still a real caption", urlFor("gone")),
  post(ids.hidden, "HIDDEN PRIVATE CAPTION", urlFor("hidden"), { hidden: true }),
  post(ids.expired, "EXPIRED PRIVATE CAPTION", urlFor("expired"), { expires_at: "2020-01-01T00:00:00Z" }),
].map((row) => [row.id, row]));
const calls = [];
const realFetch = globalThis.fetch;
let mime = "image/jpeg";
let length = "400000";
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(input.toString());
  calls.push({ url, init });
  if (url.hostname === "res.cloudinary.com") {
    assert.equal(init.method, "HEAD", "never download remote bytes to decide social metadata");
    assert.equal(init.redirect, "error", "no SSRF redirects");
    return new Response(null, { status: url.pathname.endsWith("gone.jpg") ? 404 : 200,
      headers: { "content-type": mime, "content-length": length } });
  }
  if (url.hostname !== "db.whisper.test") throw new Error(`Unexpected fetch to ${url}`);
  const role = new Headers(init.headers).get("authorization") === "Bearer service-fixture" ? "service" : "anon";
  if (url.pathname === "/rest/v1/public_feed_posts") {
    const columns = (url.searchParams.get("select") ?? "").split(",");
    if (role === "anon") assert.ok(!columns.includes("image_path"), "anon must never SELECT a media path");
    const id = url.searchParams.get("id")?.replace(/^eq\./, "");
    const row = rows.get(id);
    const visible = row && (!row.hidden && row.expires_at > new Date().toISOString());
    const found = (role === "service" ? row : visible) && row.hidden === (url.searchParams.get("hidden") === "eq.false" ? false : row.hidden);
    const data = found ? [Object.fromEntries(columns.map((field) => [field, row[field]]))] : [];
    return new Response(JSON.stringify(data), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (url.pathname === "/rest/v1/public_feed_post_photos") {
    return new Response(JSON.stringify([{ image_index: 1 }, { image_index: 2 }]), { status: 200, headers: { "content-type": "application/json" } });
  }
  throw new Error(`Unexpected DB path: ${url.pathname}`);
};

try {
  const { siteOrigin, publicPostUrl } = require("../lib/postUrl.ts");
  const { getPublicPost, postSocialImage, captionExcerpt, feedPhotoSource, getPublicGalleryIndexes, postPreviewVersion } = require("../lib/postPreview.ts");
  assert.equal(publicPostUrl(ids.first), `${siteOrigin()}/post/${ids.first}`);
  process.env.NEXT_PUBLIC_SITE_URL = "javascript:alert(1)";
  assert.equal(siteOrigin(), "https://whisper-anonymous.vercel.app", "unsafe domain configuration fails closed");
  process.env.NEXT_PUBLIC_SITE_URL = "https://whisper-anonymous.vercel.app";
  assert.equal(captionExcerpt("  Hi\r\n  there\u202e  "), "Hi there", "controls and spoofing marks removed");
  assert.ok(captionExcerpt("🚀".repeat(220)).endsWith("…"), "long Unicode captions truncated cleanly");

  const [first, second, text, viewOnce, gallery, missing] = await Promise.all([
    ids.first, ids.second, ids.text, ids.viewOnce, ids.gallery, ids.missing,
  ].map(getPublicPost));
  const images = await Promise.all([first, second, text, viewOnce, gallery, missing].map(postSocialImage));
  assert.match(images[0].url, new RegExp(`/api/feed/photo\\?post=${ids.first}`));
  assert.match(images[1].url, new RegExp(`/api/feed/photo\\?post=${ids.second}`));
  assert.notEqual(images[0].url, images[1].url, "two image posts have unique primary media URLs");
  assert.match(images[0].alt, /first place/);
  assert.match(images[1].alt, /another caption/);
  assert.match(images[2].url, new RegExp(`/api/og/post/${ids.text}`), "text-only card shows its caption");
  assert.match(images[3].url, new RegExp(`/api/og/post/${ids.viewOnce}`), "view-once media never becomes public OG art");
  assert.match(images[4].url, new RegExp(`/api/feed/photo\\?post=${ids.gallery}(?:&|$)`), "gallery uses the index-zero cover");
  assert.deepEqual(await getPublicGalleryIndexes(ids.gallery), [1, 2]);
  assert.match(images[5].url, new RegExp(`/api/og/post/${ids.missing}`), "broken photos fall back to a real caption card");
  assert.ok(images[2].width === 1200 && images[2].height === 630);
  assert.equal(images[0].width, undefined, "don't lie about unknown upload dimensions");
  assert.equal((await postSocialImage({ ...first, body: "" })).alt, "Photo on Whisper", "captionless photos have useful alt");

  const before = calls.length;
  assert.equal(await getPublicPost(ids.hidden), null, "moderated post denied to anonymous reader");
  assert.equal(await getPublicPost(ids.expired), null, "expired post denied");
  assert.equal(await getPublicPost("not-a-uuid"), null, "malformed id never reaches database");
  assert.equal(calls.length, before + 2, "restricted ids never trigger a service-role path lookup");

  for (const invalid of [
    "javascript:alert(1)", "http://127.0.0.1/image.jpg", "https://res.cloudinary.com.evil.test/x",
    `https://res.cloudinary.com/w3a15ebq/image/upload/v1/whisper/view-once/${author}/private.jpg`,
    `https://res.cloudinary.com/w3a15ebq/image/upload/v1/whisper/feed-photos/other/secret.jpg`,
    `https://res.cloudinary.com/w3a15ebq/image/upload/l_fetch:aHR0cHM6Ly9ldmlsLmV4YW1wbGU=/v1/whisper/feed-photos/${author}/first.jpg`,
    `${urlFor("first")}?token=secret`,
    `${author}/../private.jpg`, `${author}/file.svg`, "https://127.0.0.1/signed.jpg",
  ]) assert.equal(feedPhotoSource(invalid, author), null, `unsafe media refused: ${invalid}`);
  assert.equal(feedPhotoSource(urlFor("first"), author), "cloudinary");
  assert.equal(feedPhotoSource(`${author}/legacy-image.jpg`, author), "storage");

  const oldVersion = postPreviewVersion(first);
  assert.notEqual(postPreviewVersion({ ...first, body: "Edited" }), oldVersion, "caption edits change image URL");
  assert.notEqual(postPreviewVersion({ ...first, image_path: urlFor("replacement") }), oldVersion, "media changes change image URL");
  assert.notEqual(postPreviewVersion({ ...first, is_view_once: true }), oldVersion, "visibility changes change image URL");

  mime = "image/svg+xml";
  assert.match((await postSocialImage({ ...first })).url, /\/api\/og\/post\//, "active SVG is never selected");
  mime = "image/jpeg"; length = "999999999";
  assert.match((await postSocialImage({ ...first })).url, /\/api\/og\/post\//, "oversized images are never selected");
  console.log("post previews: RLS-first reads, distinct image URLs/captions, text/view-once/gallery/missing fallback, safe URLs/MIME, versioned edits");
} finally {
  globalThis.fetch = realFetch;
}
