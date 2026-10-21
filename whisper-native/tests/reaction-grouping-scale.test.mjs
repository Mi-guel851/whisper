/*
 * GROUPING MANY REACTIONS — correctness first, then cost.
 *
 * `groupReactionsByMessage` used to call `groupMessageReactions(rows, id)` once
 * per message id, and that function dedupes the whole reaction list on every
 * call. The transcript therefore did (messages × reactions) work — and
 * allocated a Map per message — every time a chip changed. On a long thread
 * that is the difference between a reaction that appears under the thumb and
 * one that appears after a visible pause.
 *
 * The first test proves the single-pass rewrite is output-identical to the
 * per-message definition it replaced. The second proves it no longer scales
 * with the product.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  groupMessageReactions,
  groupReactionsByMessage,
  upsertReaction,
} from "../lib/reactions.ts";

const EMOJI = ["\u2764\uFE0F", "\u2764", "\uD83D\uDE02", "\uD83D\uDC4D", "\uD83D\uDD25"];

/** The definition the optimised function must match, written the slow way. */
function reference(rows, viewerId) {
  const grouped = new Map();
  for (const messageId of new Set(rows.map((row) => row.message_id))) {
    grouped.set(messageId, groupMessageReactions(rows, messageId, viewerId));
  }
  return grouped;
}

function rowsFor(messageCount, reactionsPerMessage, users) {
  const rows = [];
  for (let m = 0; m < messageCount; m += 1) {
    for (let r = 0; r < reactionsPerMessage; r += 1) {
      rows.push({
        message_id: `m${m}`,
        user_id: `u${(m + r) % users}`,
        emoji: EMOJI[(m + r) % EMOJI.length],
      });
    }
  }
  return rows;
}

function assertSameGrouping(actual, expected, label) {
  assert.deepEqual(
    [...actual.keys()].sort(),
    [...expected.keys()].sort(),
    `${label}: same messages`
  );
  for (const [messageId, chips] of expected) {
    assert.deepEqual(actual.get(messageId), chips, `${label}: ${messageId}`);
  }
}

test("one pass produces exactly the per-message grouping", () => {
  for (const [messageCount, perMessage, users] of [
    [1, 1, 1],
    [5, 3, 4],
    [20, 6, 9],
    [40, 2, 3],
  ]) {
    const rows = rowsFor(messageCount, perMessage, users);
    assertSameGrouping(
      groupReactionsByMessage(rows, "u1"),
      reference(rows, "u1"),
      `${messageCount}×${perMessage}`
    );
  }
});

test("duplicates, missing fields and leaving-reactions behave identically", () => {
  const rows = [
    { message_id: "a", user_id: "u1", emoji: "\u2764\uFE0F" },
    { message_id: "a", user_id: "u1", emoji: "\uD83D\uDE02" }, // same key: last wins
    { message_id: "a", user_id: "u2", emoji: "\u2764" }, // same emoji, other spelling
    { message_id: "a", user_id: "u3", emoji: "  \uD83D\uDC4D  " }, // padded
    { message_id: "a", user_id: "u4", emoji: "" }, // dropped
    { message_id: "b", user_id: null, emoji: "\uD83D\uDD25" }, // dropped
    { message_id: "c", user_id: "u5", emoji: "\u2764\uFE0F" },
    { message_id: "c", user_id: "u5", emoji: "\u2764\uFE0F" }, // exact duplicate
  ];
  assertSameGrouping(groupReactionsByMessage(rows, "u2"), reference(rows, "u2"), "mixed");
  assertSameGrouping(groupReactionsByMessage(rows, null), reference(rows, null), "anonymous");
});

test("a message whose every row is malformed still maps to an empty chip list", () => {
  const rows = [{ message_id: "empty", user_id: "", emoji: "\u2764\uFE0F" }];
  const grouped = groupReactionsByMessage(rows, "u1");
  assert.deepEqual(grouped.get("empty"), []);
});

test("realtime replays do not change the grouping", () => {
  const base = rowsFor(10, 3, 5);
  const withReplays = base.reduce((rows, row) => upsertReaction(rows, row), []);
  assertSameGrouping(
    groupReactionsByMessage(base, "u1"),
    groupReactionsByMessage(withReplays, "u1"),
    "replayed"
  );
});

test("cost grows with the rows, not with messages × reactions", () => {
  /* Ten times the messages, same reactions per message: a linear pass should
     cost about ten times as much; the old loop cost about a hundred times.
     The bound is deliberately loose (30×) so this measures the algorithm
     rather than the machine. */
  const time = (rows) => {
    const started = process.hrtime.bigint();
    for (let run = 0; run < 5; run += 1) groupReactionsByMessage(rows, "u1");
    return Number(process.hrtime.bigint() - started) / 5;
  };

  const small = rowsFor(200, 3, 40);
  const large = rowsFor(2_000, 3, 40);
  time(small); // warm up the JIT
  time(large);

  const ratio = time(large) / Math.max(1, time(small));
  assert.ok(
    ratio < 30,
    `10× the messages should cost far less than the 100× a per-message rescan implies (measured ${ratio.toFixed(1)}×)`
  );
});
