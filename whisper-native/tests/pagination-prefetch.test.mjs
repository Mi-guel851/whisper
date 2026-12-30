/**
 * Next-page prefetch at ~70% viewed, and generated-avatar pixel buckets:
 * the pure decisions behind feed/notifications pagination and list-image
 * sizing. The feed RPC is offset-only (p_offset, no cursor), so prefetch
 * asks for the next offset page early instead of changing the protocol.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { maxViewableIndex, shouldPrefetchNextPage } from "../lib/paginationCore.ts";
import { generatedAvatarPixelSize } from "../lib/avatarSizeCore.ts";

test("prefetch asks at 70% of loaded rows, not before", () => {
  assert.equal(shouldPrefetchNextPage(0, 30), false);
  assert.equal(shouldPrefetchNextPage(19, 30), false, "20/30 seen is 66%");
  assert.equal(shouldPrefetchNextPage(20, 30), true, "21/30 seen is 70%");
  assert.equal(shouldPrefetchNextPage(29, 30), true);
});

test("prefetch never asks for an empty or unknown list", () => {
  assert.equal(shouldPrefetchNextPage(-1, 30), false);
  assert.equal(shouldPrefetchNextPage(0, 0), false);
  assert.equal(shouldPrefetchNextPage(Number.NaN, 30), false);
  assert.equal(shouldPrefetchNextPage(5, Number.NaN), false);
});

test("a short first page prefetches once most of it is seen", () => {
  assert.equal(shouldPrefetchNextPage(2, 5), false);
  assert.equal(shouldPrefetchNextPage(3, 5), true);
  assert.equal(shouldPrefetchNextPage(0, 1), true);
});

test("maxViewableIndex reads the deepest viewable token only", () => {
  assert.equal(maxViewableIndex([]), -1);
  assert.equal(
    maxViewableIndex([
      { index: 3, isViewable: true },
      { index: 7, isViewable: true },
      { index: 12, isViewable: false },
      { index: null, isViewable: true },
    ]),
    7
  );
});

test("avatar pixels bucket by drawn size, legacy default preserved", () => {
  assert.equal(generatedAvatarPixelSize(), 160);
  assert.equal(generatedAvatarPixelSize(0), 160);
  assert.equal(generatedAvatarPixelSize(34), 128, "timeline face");
  assert.equal(generatedAvatarPixelSize(42), 128);
  assert.equal(generatedAvatarPixelSize(48), 192);
  assert.equal(generatedAvatarPixelSize(64), 192);
  assert.equal(generatedAvatarPixelSize(94), 288, "profile header");
  assert.equal(generatedAvatarPixelSize(128), 384);
});
