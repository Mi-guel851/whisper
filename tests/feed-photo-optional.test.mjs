import assert from "node:assert/strict";
import { register } from "node:module";
import { pathToFileURL } from "node:url";

// Reuse the existing route harness; moderation runs unchanged against its blocklist.
register(new URL("./feed-moderation/hooks.mjs", import.meta.url), pathToFileURL("./"));
const stub = await import("./feed-moderation/stubs/supabase-js.mjs");
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
process.env.SUPABASE_SERVICE_ROLE_KEY = stub.SERVICE_ROLE_KEY;
process.env.OPENAI_MODERATION_ENABLED = "false";

const { POST } = await import("@/app/api/coins/feed-post/route");
const { MODERATION_BLOCK_MESSAGE } = await import("@/lib/moderation/engine");
const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_FOLDERS } = await import("@/lib/cloudinary");
const imagePath = `https://res.cloudinary.com/${CLOUDINARY_CLOUD_NAME}/image/upload/v1/${CLOUDINARY_FOLDERS.feedPhotos}/${stub.USER_ID}/photo.jpg`;
const imagePreview = "data:image/jpeg;base64,AAAA";
const originalFetch = globalThis.fetch;
const imageRequests = [];
let imageExists = true;

// Do not upload to a real account: only the existing server HEAD check is doubled.
globalThis.fetch = async (url, options) => {
  assert.equal(url, imagePath, "only the supplied photo may be checked");
  assert.equal(options?.method, "HEAD", "photo existence validation stays intact");
  imageRequests.push(url);
  return new Response(null, { status: imageExists ? 200 : 404 });
};

async function attempt(body) {
  stub.resetState();
  imageRequests.length = 0;
  const response = await POST(new Request("http://localhost/api/coins/feed-post", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${stub.VALID_TOKEN}`,
    },
    body: JSON.stringify(body),
  }));
  return { status: response.status, json: await response.json() };
}

try {
  // Missing, null and empty media must all work, including the mode sent by
  // the current web/native composers when photo-mode support is available.
  for (const media of [{}, { imagePath: null, imagePreview: null }, { imagePath: "", imagePreview: "" }]) {
    for (const mode of [{}, { isViewOnce: null }, { isViewOnce: false }, { isViewOnce: true }]) {
      const result = await attempt({ message: "Hello everyone", ...media, ...mode });
      assert.equal(result.status, 200, `text-only post must succeed: ${JSON.stringify({ ...media, ...mode })}`);
      assert.equal(result.json.success, true);
      assert.equal(stub.feedWrites(), 1);
      assert.equal(stub.state.inserts[0].body, "Hello everyone");
      for (const field of ["image_path", "image_preview", "is_view_once"]) {
        assert.equal(Object.hasOwn(stub.state.inserts[0], field), false, `no empty ${field} is inserted`);
      }
      assert.equal(Object.hasOwn(result.json.post, "photo_view_once"), false);
      assert.equal(imageRequests.length, 0, "no photo storage request for a text-only post");
      assert.equal(stub.state.moderationEvents[0]?.action, "allowed");
    }
  }

  const allowed = await attempt({ message: "Had a great day at the beach with friends", isViewOnce: false });
  assert.equal(allowed.status, 200, "ordinary allowed text still publishes without a photo");

  for (const mode of [{}, { isViewOnce: false }, { isViewOnce: true }]) {
    const result = await attempt({ message: "Hello everyone", imagePath, imagePreview, ...mode });
    assert.equal(result.status, 200, "text plus photo still publishes");
    assert.equal(stub.state.inserts[0].image_path, imagePath);
    assert.equal(stub.state.inserts[0].image_preview, imagePreview);
    assert.equal(stub.state.inserts[0].is_view_once, mode.isViewOnce);
    assert.equal(result.json.post.photo_view_once, mode.isViewOnce ?? true);
    assert.equal(imageRequests.length, 1, "the supplied photo is still checked");
  }

  for (const message of ["kill", "kkkiiillllll", "k-i-l-l"]) {
    for (const media of [{ imagePath: null, imagePreview: null }, { imagePath, imagePreview }]) {
      const result = await attempt({ message, isViewOnce: false, ...media });
      assert.equal(result.status, 400);
      assert.ok(result.json.error.startsWith(MODERATION_BLOCK_MESSAGE), "the existing moderation message is unchanged");
      assert.equal(stub.feedWrites(), 0, "blocked text must never be inserted");
      assert.equal(stub.state.debits.length, 0, "blocked text must not be charged");
      assert.equal(stub.state.moderationEvents[0]?.action, "blocked");
    }
  }

  // Photo-only and completely empty posts were already refused: preserve that.
  for (const message of ["", "   "]) {
    for (const media of [{}, { imagePath, imagePreview }]) {
      const result = await attempt({ message, isViewOnce: false, ...media });
      assert.equal(result.status, 400);
      assert.equal(result.json.error, "Write something first");
      assert.equal(stub.feedWrites(), 0);
    }
  }

  // This fix is for root posts only; the shared route's reply validation stays as-is.
  const parentPostId = "aaaaaaaa-0000-0000-0000-000000000001";
  const reply = await attempt({ message: "A friendly reply", parentPostId });
  assert.equal(reply.status, 200);
  assert.equal(stub.state.inserts[0].parent_post_id, parentPostId);
  for (const isViewOnce of [false, true]) {
    const replyMode = await attempt({ message: "A friendly reply", parentPostId, isViewOnce });
    assert.equal(replyMode.status, 400);
    assert.equal(replyMode.json.error, "Attach a photo first.");
    assert.equal(stub.feedWrites(), 0);
  }

  const missingPreview = await attempt({ message: "Hello everyone", imagePath, isViewOnce: false });
  assert.equal(missingPreview.status, 400);
  assert.equal(missingPreview.json.error, "That photo couldn't be prepared. Please pick it again.");
  const largePreview = await attempt({ message: "Hello everyone", imagePath, imagePreview: "x".repeat(4001) });
  assert.equal(largePreview.status, 400);
  assert.equal(largePreview.json.error, "That photo preview is too large.");
  const wrongOwner = await attempt({ message: "Hello everyone", imagePath: imagePath.replace(stub.USER_ID, "another-user"), imagePreview });
  assert.equal(wrongOwner.status, 403);
  assert.equal(wrongOwner.json.error, "That photo isn't yours.");
  imageExists = false;
  const missingPhoto = await attempt({ message: "Hello everyone", imagePath, imagePreview });
  assert.equal(missingPhoto.status, 400);
  assert.equal(missingPhoto.json.error, "That photo didn't finish uploading. Try again.");
  assert.equal(stub.feedWrites(), 0);
} finally {
  globalThis.fetch = originalFetch;
}

console.log("PASS public-feed optional photo: text-only succeeds, photo validation and moderation stay intact, empty/photo-only posts stay refused");
