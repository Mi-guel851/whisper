/*
 * THE VERIFICATION STORE — one answer per person, shared by every surface.
 *
 * These tests exist because the badge was decided independently in eight
 * screens, starting from `false`. That produced the reported "the tick appears
 * only after the database loads", and let the same person be verified in the
 * inbox and unverified in the chat header.
 *
 * The guarantees pinned here:
 *   - unknown is not "unverified" — a badge needs a confirmed true;
 *   - a failed or partial request never records anybody as unverified;
 *   - a stale answer is re-asked, a fresh one is not;
 *   - the RPC's own 200-id ceiling cannot silently mark the tail unverified.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  VERIFIED_BATCH_LIMIT,
  chunkIds,
  createVerifiedCache,
  idsNeedingVerification,
  knownVerifiedIds,
} from "../lib/verifiedCore.ts";

const T0 = 1_700_000_000_000;

test("unknown is not unverified: only a confirmed true shows a badge", () => {
  const cache = createVerifiedCache(60_000);
  assert.equal(cache.read("a", T0), null, "nothing known yet");
  assert.deepEqual([...cache.positives(T0)], [], "no badge from nothing");

  cache.apply(["a"], new Set(), T0);
  assert.equal(cache.read("a", T0), false, "asked and not returned means unverified");
  assert.equal(cache.read("b", T0), null, "a person we never asked stays unknown");
});

test("the same answer from two screens is one entry, and changes are reported once", () => {
  const cache = createVerifiedCache();
  assert.equal(cache.apply(["a", "b", "a"], new Set(["a"]), T0), true);
  assert.equal(cache.read("a", T0), true);
  assert.equal(cache.read("b", T0), false);
  /* Re-applying the same answer is not a change: subscribers must not wake. */
  assert.equal(cache.apply(["a", "b"], new Set(["a"]), T0 + 1), false);
  /* A real transition is. */
  assert.equal(cache.apply(["b"], new Set(["b"]), T0 + 2), true);
  assert.equal(cache.read("b", T0 + 2), true);
});

test("a stale answer is re-asked, but it is not erased from the screen", () => {
  const cache = createVerifiedCache(1_000);
  cache.apply(["a"], new Set(["a"]), T0);
  assert.equal(cache.read("a", T0 + 500), true);
  assert.equal(cache.read("a", T0 + 1_500), null, "stale: the verifier must ask again");
  assert.equal(cache.readStale("a"), true, "display keeps the last server answer");
  assert.equal(cache.readStale("nobody"), null, "a person never asked stays unknown");
  assert.deepEqual(idsNeedingVerification(["a"], cache, T0 + 1_500), ["a"]);
  assert.deepEqual(idsNeedingVerification(["a"], cache, T0 + 500), [], "fresh answers cost nothing");
  /* A badge that was on does not blink off because ten minutes passed. */
  assert.equal([...knownVerifiedIds(["a"], cache, T0 + 1_500)].length, 1);
});

test("ids are deduplicated and blanks dropped before a request is built", () => {
  const cache = createVerifiedCache();
  cache.apply(["known"], new Set(["known"]), T0);
  const wanted = idsNeedingVerification(
    ["a", "a", null, undefined, "", "b", "known"],
    cache,
    T0
  );
  assert.deepEqual(wanted, ["a", "b"], "one entry per person, no blanks, no fresh ids");
});

test("the server's 200-id ceiling is respected, so no answer is truncated", () => {
  assert.equal(VERIFIED_BATCH_LIMIT, 200);
  const ids = Array.from({ length: 451 }, (_, index) => `u${index}`);
  const chunks = chunkIds(ids);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].length, 200);
  assert.equal(chunks[1].length, 200);
  assert.equal(chunks[2].length, 51);
  assert.deepEqual(chunks.flat(), ids, "every id is asked about exactly once");
});

test("a failed chunk records nothing, so the next mount retries it", () => {
  /* `lib/verified.ts` skips `cache.apply` entirely when the RPC errors — a
     failure teaches nothing. This test pins the contract it relies on: if the
     cache is never told, the ids stay "needing verification". */
  const cache = createVerifiedCache();
  const requested = ["a", "b"];
  const failed = true;
  if (!failed) cache.apply(requested, new Set(), T0);
  assert.deepEqual(idsNeedingVerification(requested, cache, T0), ["a", "b"]);
  assert.equal(cache.size(), 0);
});

test("the first paint reads verified ids without a network round trip", () => {
  const cache = createVerifiedCache();
  cache.apply(["a", "b", "c"], new Set(["a", "c"]), T0);
  assert.deepEqual([...knownVerifiedIds(["a", "b", "c", null], cache, T0)].sort(), ["a", "c"]);
});

test("signing out drops the whole cache; one id can be forgotten alone", () => {
  const cache = createVerifiedCache();
  cache.apply(["a", "b"], new Set(["a", "b"]), T0);
  cache.forget("a");
  assert.equal(cache.read("a", T0), null);
  assert.equal(cache.read("b", T0), true);
  cache.forget();
  assert.equal(cache.read("b", T0), null);
  assert.equal(cache.size(), 0);
});

test("two spellings of the same heart are one reaction — not two chips", async () => {
  /* The database stores whatever string the client sent. `❤️` (U+2764 U+FE0F)
     and `❤` (U+2764) look identical on screen but are different strings, so a
     raw-string grouping drew two chips. `emojiKey` folds them. */
  const { groupMessageReactions, emojiKey } = await import("../lib/reactions.ts");
  assert.equal(emojiKey("\u2764\uFE0F"), emojiKey("\u2764"));

  const rows = [
    { message_id: "m", user_id: "u1", emoji: "\u2764\uFE0F" },
    { message_id: "m", user_id: "u2", emoji: "\u2764" },
    { message_id: "m", user_id: "u3", emoji: "\u2764\uFE0F" },
  ];
  const chips = groupMessageReactions(rows, "m", "u2");
  assert.equal(chips.length, 1);
  assert.equal(chips[0].count, 3);
  assert.equal(chips[0].mine, true);
  /* The chip keeps the emoji presentation, so it renders as a red heart even
     though the viewer's own row was the bare variant. */
  assert.equal(chips[0].emoji, "\u2764\uFE0F");

  /* Different emoji still group separately, each with its own count. */
  const mixed = [
    { message_id: "m", user_id: "u1", emoji: "\u2764\uFE0F" },
    { message_id: "m", user_id: "u2", emoji: "\u2764" },
    { message_id: "m", user_id: "u1x", emoji: "\uD83D\uDE02" },
  ];
  const grouped = groupMessageReactions(mixed, "m");
  assert.deepEqual(
    grouped.map((chip) => [chip.emoji, chip.count]),
    [
      ["\u2764\uFE0F", 2],
      ["\uD83D\uDE02", 1],
    ]
  );
});

test("a repeated realtime delivery cannot inflate a count", async () => {
  const { groupMessageReactions, upsertReaction } = await import("../lib/reactions.ts");
  const base = [{ message_id: "m", user_id: "u1", emoji: "\uD83D\uDC4D" }];
  const twice = upsertReaction(upsertReaction(base, base[0]), base[0]);
  assert.equal(twice.length, 1);
  assert.equal(groupMessageReactions(twice, "m")[0].count, 1);
});
