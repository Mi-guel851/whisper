import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

/* Chunk B — feed/avatar image-cache verification, in code.
 *
 * The feed-photo proxy sends Cache-Control: no-store (moderation/expiry
 * must stop serving on the next request), but expo-image's own disk
 * cache is keyed by URL and governed by cachePolicy, not by HTTP
 * headers: Glide DiskCacheStrategy / SDWebImage storeCacheType decide.
 * TimelineImage therefore disk-caches the 960x640 feed variant across
 * scrolls and launches with recyclingKey={uri}; the deliberate
 * disk-only default keeps decoded bitmaps out of the memory cache.
 * View-once surfaces stay memory-only. */
test("timeline photos disk-cache by URL with recycling, view-once stays memory", () => {
  const timeline = read("../components/TimelineImage.tsx");
  assert.match(timeline, /recyclingKey=\{uri\}/);
  assert.match(timeline, /cachePolicy=\{props\.cachePolicy \?\? "disk"\}/);
  assert.match(timeline, /allowDownscaling/);
  const photo = read("../components/feed/PhotoWhisper.tsx");
  assert.match(photo, /uri=\{openUri!\}[^\n]*cachePolicy="memory"/);
  assert.match(photo, /prefetch\(image, \{ cachePolicy: "memory-disk" \}\)/);
});

test("placeholder identical to the source is never decoded twice", () => {
  const timeline = read("../components/TimelineImage.tsx");
  assert.match(timeline, /preview && preview !== uri/);
});

test("drawer avatar and photo context menu use the memory cache", () => {
  /* expo-image's default cachePolicy is disk-only on both platforms;
     surfaces that reopen the same face/photo must say memory-disk. */
  assert.match(read("../components/feed/FeedAvatar.tsx"), /cachePolicy="memory-disk"/);
  const menu = read("../components/feed/PhotoContextMenu.tsx");
  assert.match(menu, /recyclingKey=\{uri\} cachePolicy="memory-disk"/);
});

test("generated avatars keep one canonical cached URL", () => {
  assert.match(read("../lib/avatarSizeCore.ts"), /CANONICAL_AVATAR_PIXELS = 256/);
  assert.match(read("../components/Avatar.tsx"), /cachePolicy="memory-disk"/);
});
