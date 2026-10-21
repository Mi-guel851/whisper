/* Local-only PostgREST/Storage stand-in for the post preview HTML smoke test.
 * Run with node tests/fixtures/post-preview-supabase.mjs, then start Next with
 * NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:41451,
 * NEXT_PUBLIC_SUPABASE_ANON_KEY=anon-fixture and
 * SUPABASE_SERVICE_ROLE_KEY=service-fixture. No production credentials. */
import http from "node:http";

const author = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ids = {
  imageA: "11111111-1111-4111-8111-111111111111",
  imageB: "22222222-2222-4222-8222-222222222222",
  text: "33333333-3333-4333-8333-333333333333",
  viewOnce: "44444444-4444-4444-8444-444444444444",
  gallery: "55555555-5555-4555-8555-555555555555",
  missing: "66666666-6666-4666-8666-666666666666",
  hidden: "77777777-7777-4777-8777-777777777777",
  expired: "88888888-8888-4888-8888-888888888888",
  deleted: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  threadRoot: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  reply: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  nested: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  sibling: "ffffffff-ffff-4fff-8fff-ffffffffffff",
};
const future = () => new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
const past = new Date(Date.now() - 60_000).toISOString();
const key = (n) => `${author}/${n}.jpg`;
const rows = new Map(Object.entries({
  [ids.imageA]: { body: "First image — bright city skyline.", image_path: key("image-a") },
  [ids.imageB]: { body: "Second image — quiet mountain landscape.", image_path: key("image-b") },
  [ids.text]: { body: `An actual text-only whisper & "a quote" <script>alert(1)</script>`, image_path: null },
  [ids.viewOnce]: { body: "Only the words may be shared; the photo is view-once.", image_path: key("view-once"), is_view_once: true },
  [ids.gallery]: { body: "A gallery where image zero is the cover.", image_path: key("cover") },
  [ids.missing]: { body: "This photo has gone missing, but the words remain.", image_path: key("missing") },
  [ids.hidden]: { body: "SECRET HIDDEN CAPTION", image_path: key("hidden"), hidden: true },
  [ids.expired]: { body: "SECRET EXPIRED CAPTION", image_path: key("expired"), expires_at: past },
  [ids.deleted]: { body: "Temporary public post to delete", image_path: null },
  [ids.threadRoot]: { body: "Conversation root: a post from the feed", image_path: null },
  [ids.reply]: { body: "First-level reply visible in the conversation", image_path: null, parent_post_id: ids.threadRoot },
  [ids.nested]: { body: "Nested reply visible in the conversation", image_path: null, parent_post_id: ids.reply },
  [ids.sibling]: { body: "Another reply on the root", image_path: null, parent_post_id: ids.threadRoot },
}).map(([id, extra]) => [id, {
  id, author_id: author, body: extra.body, image_path: extra.image_path,
  parent_post_id: extra.parent_post_id ?? null, image_preview: null, is_anonymous: true,
  is_view_once: extra.is_view_once ?? false, hidden: extra.hidden ?? false,
  created_at: new Date().toISOString(), expires_at: extra.expires_at ?? future(),
}]));
const originalRows = new Map([...rows].map(([id, row]) => [id, { ...row }]));
const extraPhotos = [1, 2].map((image_index) => ({
  post_id: ids.gallery, image_index, image_path: key(`gallery-${image_index}`), image_preview: "data:image/jpeg;base64,AA==",
}));
// Valid 12×12 JPEGs with distinct pixels, not just strings labeled image/jpeg.
// The COM marker carries a fixture name for assertions without corrupting JPEG.
const jpegPixels = [
  "/9j/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wAARCAAMAAwDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAL/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABgj/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCQBlST/9k=",
  "/9j/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wAARCAAMAAwDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAT/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAB//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AJQDgN3/2Q==",
  "/9j/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wAARCAAMAAwDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAT/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABgf/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwC4AZQp/9k=",
];
const assets = new Map(["image-a", "image-b", "view-once", "cover", "gallery-1", "gallery-2", "hidden"]
  .map((name, index) => {
    const photo = Buffer.from(jpegPixels[index % jpegPixels.length], "base64");
    const label = Buffer.from(`JPEG-fixture-${name}`);
    const comment = Buffer.alloc(4);
    comment[0] = 0xff; comment[1] = 0xfe;
    comment.writeUInt16BE(label.length + 2, 2);
    return [key(name), Buffer.concat([photo.subarray(0, 2), comment, label, photo.subarray(2)])];
  }));

function json(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(value));
}

const server = http.createServer(async (req, res) => {
  // Browser hydration checks run on the local Next server (not on the user's
  // preview host). Keep CORS restricted to those local origins only.
  const origin = req.headers.origin;
  if (/^http:\/\/127\.0\.0\.1:320[01]$/.test(origin ?? "")) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Headers", "apikey, authorization, content-type, x-client-info, prefer, accept-profile, content-profile");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
  }
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const role = req.headers.authorization === "Bearer service-fixture" ? "service" : "anon";
  if (url.pathname === "/__fixture/reset" && req.method === "POST") {
    rows.clear();
    for (const [id, row] of originalRows) rows.set(id, { ...row });
    return json(res, 200, {});
  }
  if (url.pathname === "/__fixture/patch" && req.method === "POST") {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const { id, ...changes } = JSON.parse(Buffer.concat(chunks).toString());
    if (!rows.has(id)) return json(res, 404, {});
    rows.set(id, { ...rows.get(id), ...changes });
    return json(res, 200, rows.get(id));
  }
  if (url.pathname === "/__fixture/delete" && req.method === "POST") {
    rows.delete(url.searchParams.get("id"));
    return json(res, 200, {});
  }
  if (url.pathname === "/rest/v1/public_feed_posts") {
    const select = url.searchParams.get("select")?.split(",") ?? [];
    if (role === "anon" && select.includes("image_path")) return json(res, 403, { code: "42501" });
    const inValues = (value) => value?.startsWith("in.(")
      ? value.slice(4, -1).split(",").map((id) => id.replaceAll('"', "")) : null;
    const idFilter = url.searchParams.get("id");
    const parentFilter = url.searchParams.get("parent_post_id");
    const candidates = [...rows.values()].filter((row) =>
      (!idFilter || row.id === idFilter.replace(/^eq\./, "") || inValues(idFilter)?.includes(row.id)) &&
      (!parentFilter || inValues(parentFilter)?.includes(row.parent_post_id)));
    // Simulate RLS; service_role could read hidden posts, anon never can.
    const visible = candidates.filter((row) =>
      (role === "service" || (row.expires_at > new Date().toISOString() && !row.hidden)) &&
      (url.searchParams.get("hidden") !== "eq.false" || row.hidden === false));
    return json(res, 200, visible.map((row) => Object.fromEntries(select.map((field) => [field, row[field] ?? null]))));
  }
  if (url.pathname === "/rest/v1/rpc/public_feed_verified_author_ids") {
    // The SQL regression separately tests the real, narrowly scoped function.
    return json(res, 200, [author]);
  }
  if (url.pathname === "/rest/v1/public_feed_post_photos") {
    const postId = url.searchParams.get("post_id")?.replace(/^eq\./, "");
    const index = url.searchParams.get("image_index")?.replace(/^eq\./, "");
    const select = url.searchParams.get("select")?.split(",") ?? [];
    if (role !== "service" && select.includes("image_path")) return json(res, 403, { code: "42501" });
    const values = extraPhotos.filter((row) => row.post_id === postId && (!index || String(row.image_index) === index))
      .map((row) => Object.fromEntries(select.map((field) => [field, row[field]])));
    return json(res, 200, values);
  }
  const info = "/storage/v1/object/info/feed-photos/";
  const download = "/storage/v1/object/feed-photos/";
  if (url.pathname.startsWith(info) || url.pathname.startsWith(download)) {
    if (role !== "service") return json(res, 403, { error: "private" });
    const pathname = url.pathname.startsWith(info) ? info : download;
    const path = decodeURIComponent(url.pathname.slice(pathname.length));
    const bytes = assets.get(path);
    if (!bytes) return json(res, 404, { error: "missing" });
    if (pathname === info) return json(res, 200, { name: path.split("/").pop(), bucket_id: "feed-photos", size: bytes.length, content_type: "image/jpeg" });
    res.writeHead(200, { "Content-Type": "image/jpeg", "Content-Length": bytes.length });
    return res.end(bytes);
  }
  return json(res, 404, { error: "unexpected mock request", path: url.pathname });
});
const port = Number(process.env.FIXTURE_PORT || 41451);
server.listen(port, "0.0.0.0", () => console.log(`post-preview fixture ready on ${port}`, ids));
