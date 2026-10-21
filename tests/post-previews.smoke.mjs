/* Real Next HTML/image smoke checks against tests/fixtures/post-preview-supabase.mjs.
 * Start the fixture and Next with its documented fixture env vars, then run
 * `node tests/post-previews.smoke.mjs`. This tests SSR, not deployed platforms. */
import assert from "node:assert/strict";

const base = process.env.POST_PREVIEW_BASE || "http://127.0.0.1:3200";
const fixture = process.env.POST_PREVIEW_FIXTURE || "http://127.0.0.1:41451";
const ids = {
  imageA: "11111111-1111-4111-8111-111111111111",
  imageB: "22222222-2222-4222-8222-222222222222",
  text: "33333333-3333-4333-8333-333333333333",
  viewOnce: "44444444-4444-4444-8444-444444444444",
  gallery: "55555555-5555-4555-8555-555555555555",
  missing: "66666666-6666-4666-8666-666666666666",
  hidden: "77777777-7777-4777-8777-777777777777",
  expired: "88888888-8888-4888-8888-888888888888",
  unknown: "99999999-9999-4999-8999-999999999999",
  deleted: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
const decode = (v) => v.replaceAll("&quot;", '"').replaceAll("&lt;", "<")
  .replaceAll("&gt;", ">").replaceAll("&amp;", "&");
const meta = (head, name) => {
  const tag = [...head.matchAll(/<meta [^>]+>/g)].map((entry) => entry[0]).find((tag) =>
    tag.includes(`property="${name}"`) || tag.includes(`name="${name}"`));
  return tag ? decode(tag.match(/content="([^"]*)"/)?.[1] ?? "") : null;
};
async function page(id, userAgent = "TelegramBot") {
  const response = await fetch(`${base}/post/${id}`, { headers: { "user-agent": userAgent }, cache: "no-store" });
  const html = await response.text();
  return { status: response.status, html, head: html.match(/<head>([\s\S]*?)<\/head>/)?.[1] ?? "" };
}
const localImage = (absolute) => new URL(new URL(absolute).pathname + new URL(absolute).search, base);
async function patch(id, changes) {
  const response = await fetch(`${fixture}/__fixture/patch`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, ...changes }),
  });
  assert.equal(response.status, 200, "fixture patch succeeded");
}
function expectPost(id, result) {
  assert.equal(result.status, 200);
  assert.ok(result.head, "tags are in the initial HTML <head>, before <body>");
  assert.equal(result.html.match(/<meta property="og:image"/g)?.length, 1, "one OG image, no inherited promo duplicate");
  assert.equal(meta(result.head, "og:url"), `https://whisper-anonymous.vercel.app/post/${id}`);
  assert.match(result.head, new RegExp(`rel="canonical" href="https://whisper-anonymous.vercel.app/post/${id}"`));
  assert.equal(meta(result.head, "og:title"), meta(result.head, "twitter:title"));
  assert.equal(meta(result.head, "og:description"), meta(result.head, "twitter:description"));
  assert.equal(meta(result.head, "og:image"), meta(result.head, "twitter:image"));
  assert.equal(meta(result.head, "og:site_name"), "Whisper");
  assert.equal(meta(result.head, "og:type"), "article");
  assert.equal(meta(result.head, "twitter:card"), "summary_large_image");
  assert.match(result.html, new RegExp(`/public-feed\\?post=${id}`), "existing deep link remains available");
  assert.ok(!result.html.includes("/feed-photos/"), "private storage path absent from SSR HTML");
}

assert.equal((await fetch(`${fixture}/__fixture/reset`, { method: "POST" })).status, 200, "fixture is available");
const [a, b, text, once, gallery, missing] = await Promise.all([
  ids.imageA, ids.imageB, ids.text, ids.viewOnce, ids.gallery, ids.missing,
].map((id) => page(id)));
for (const [id, result] of [[ids.imageA, a], [ids.imageB, b], [ids.text, text],
  [ids.viewOnce, once], [ids.gallery, gallery], [ids.missing, missing]]) expectPost(id, result);

assert.match(meta(a.head, "og:description"), /First image/);
assert.match(meta(b.head, "og:description"), /Second image/);
const aImage = meta(a.head, "og:image");
const bImage = meta(b.head, "og:image");
assert.notEqual(aImage, bImage, "distinct posts use distinct image previews");
for (const [url, expected] of [[aImage, "image-a"], [bImage, "image-b"]]) {
  assert.match(url, /\/api\/feed\/photo\?post=/);
  const response = await fetch(localImage(url));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/jpeg");
  assert.equal(response.headers.get("cache-control"), "no-store");
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(bytes.subarray(0, 2).toString("hex"), "ffd8", "fixture serves actual JPEGs");
  assert.match(bytes.toString("latin1"), new RegExp(expected));
}
assert.match(a.html, new RegExp(`src="/api/feed/photo\\?post=${ids.imageA}`), "post displays original photo");

assert.match(meta(text.head, "og:description"), /text-only whisper.*<script>alert\(1\)<\/script>/);
assert.match(text.head, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/, "unsafe markup is HTML-escaped in metadata");
assert.ok(!text.html.includes('<script>alert(1)</script>'), "unsafe markup not injected into HTML");
assert.match(meta(text.head, "og:image"), /\/api\/og\/post\//, "text post uses its own caption card");
assert.equal(meta(text.head, "og:image:width"), "1200");
assert.equal(meta(text.head, "og:image:height"), "630");
const captionImage = await fetch(localImage(meta(text.head, "og:image")));
assert.equal(captionImage.status, 200);
assert.equal(captionImage.headers.get("content-type"), "image/png");
assert.equal(captionImage.headers.get("cache-control"), "no-store");
assert.equal(Buffer.from(await captionImage.arrayBuffer()).subarray(0, 8).toString("hex"), "89504e470d0a1a0a");

assert.match(meta(once.head, "og:image"), /\/api\/og\/post\//, "view-once pixels never in metadata");
assert.equal((await fetch(`${base}/api/feed/photo?post=${ids.viewOnce}`)).status, 404);
assert.equal((await fetch(localImage(meta(once.head, "og:image")))).status, 200, "view-once text card remains available");
assert.match(once.html, /View-once photo/);
const cover = meta(gallery.head, "og:image");
assert.match(cover, new RegExp(`post=${ids.gallery}(?:&|$)`));
assert.ok(!cover.includes("index=1"), "index zero is the cover");
for (const [index, name] of [[0, "cover"], [1, "gallery-1"], [2, "gallery-2"]]) {
  const response = await fetch(`${base}/api/feed/photo?post=${ids.gallery}&index=${index}`);
  assert.equal(response.status, 200);
  assert.match(await response.text(), new RegExp(name));
  if (index > 0) assert.match(gallery.html, new RegExp(`index=${index}`), `gallery renders photo ${index}`);
}
assert.match(meta(missing.head, "og:image"), /\/api\/og\/post\//, "missing media falls back to caption card");
assert.equal((await fetch(`${base}/api/feed/photo?post=${ids.missing}`)).status, 404);

for (const id of [ids.hidden, ids.expired, ids.unknown]) {
  const result = await page(id);
  assert.equal(result.status, 404);
  assert.ok(!result.html.includes("SECRET"), "restricted content absent from HTML");
  assert.equal((await fetch(`${base}/api/og/post/${id}`)).status, 404);
  assert.notEqual((await fetch(`${base}/api/feed/photo?post=${id}`)).status, 200);
}
// Next 16 can otherwise stream metadata after </head> for unknown crawlers.
const generic = await page(ids.text, "UnknownPreviewBot/1.0");
expectPost(ids.text, generic);

try {
  await patch(ids.text, { body: "Edited text-only caption" });
  const edited = await page(ids.text);
  assert.equal(meta(edited.head, "og:description"), "Edited text-only caption");
  assert.notEqual(meta(text.head, "og:image"), meta(edited.head, "og:image"), "caption edits version the card");
  await patch(ids.imageA, { image_path: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/image-b.jpg" });
  const replaced = await page(ids.imageA);
  assert.notEqual(meta(a.head, "og:image"), meta(replaced.head, "og:image"), "primary media change versions URL");
  assert.match(await (await fetch(localImage(meta(replaced.head, "og:image")))).text(), /image-b/);
  await patch(ids.imageA, { hidden: true });
  assert.equal((await page(ids.imageA)).status, 404, "moderation invalidates metadata immediately");
  assert.equal((await fetch(`${base}/api/feed/photo?post=${ids.imageA}`)).status, 404, "moderation invalidates media immediately");
  assert.equal((await fetch(`${base}/api/og/post/${ids.imageA}`)).status, 404);

  await patch(ids.imageA, { hidden: false, image_path: "http://127.0.0.1/private.jpg" });
  const unsafe = await page(ids.imageA);
  assert.match(meta(unsafe.head, "og:image"), /\/api\/og\/post\//, "unsafe media URLs fall back to a card");
  assert.ok(!unsafe.html.includes("private.jpg"), "unsafe URL is never serialized to HTML");
  assert.equal((await fetch(`${base}/api/feed/photo?post=${ids.imageA}`)).status, 404, "photo proxy rejects unsafe URL");

  await patch(ids.imageB, { expires_at: "2020-01-01T00:00:00Z" });
  assert.equal((await page(ids.imageB)).status, 404, "expiry invalidates SSR immediately");
  assert.equal((await fetch(`${base}/api/feed/photo?post=${ids.imageB}`)).status, 404, "expiry invalidates photos immediately");

  expectPost(ids.deleted, await page(ids.deleted));
  assert.equal((await fetch(`${fixture}/__fixture/delete?id=${ids.deleted}`, { method: "POST" })).status, 200);
  const deleted = await page(ids.deleted);
  assert.equal(deleted.status, 404);
  assert.ok(!deleted.html.includes("Temporary public post"));
  assert.equal((await fetch(`${base}/api/og/post/${ids.deleted}`)).status, 404);
  assert.equal((await fetch(`${base}/api/feed/photo?post=${ids.deleted}`)).status, 404);
} finally {
  await fetch(`${fixture}/__fixture/reset`, { method: "POST" });
}

console.log("post previews smoke: initial SSR tags (Telegram + generic UA), valid JPEGs/text/gallery/missing/view-once, RLS 404s, escaped UGC, edit/hide/expiry/delete invalidation, unsafe URL rejection");
