import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  dedupeReactions,
  groupMessageReactions,
  groupReactionsByMessage,
  mergeAuthoritativeReactions,
  myReactionEmoji,
  previewReactionToggle,
  removeReaction,
  restoreReaction,
  upsertReaction,
} from "../lib/reactions.ts";

/**
 * WHATSAPP-STYLE REACTION GROUPING.
 *
 * The bug was not the emoji picker — it was the data model behind the chips.
 * Rows were appended per event, so two rows for one person (or a duplicate
 * realtime delivery) became two hearts, and "two users, one heart" was only
 * correct by luck. These tests exercise the keyed model the screen now uses.
 */

const row = (message_id, user_id, emoji, created_at = "2026-10-20T00:00:00.000Z") => ({
  message_id,
  user_id,
  emoji,
  created_at,
});

test("two people with the same emoji render one chip, count 2", () => {
  const rows = [row("m1", "u1", "❤️"), row("m1", "u2", "❤️")];
  assert.deepEqual(groupMessageReactions(rows, "m1", "u1"), [
    { emoji: "❤️", count: 2, mine: true },
  ]);
});

test("three people with the same emoji render one chip, count 3", () => {
  const rows = [row("m1", "u1", "😂"), row("m1", "u2", "😂"), row("m1", "u3", "😂")];
  assert.deepEqual(groupMessageReactions(rows, "m1", "u2"), [
    { emoji: "😂", count: 3, mine: true },
  ]);
});

test("different emojis are separate chips with their own counts and stable order", () => {
  const rows = [
    row("m1", "u1", "❤️"),
    row("m1", "u2", "😂"),
    row("m1", "u3", "😂"),
    row("m1", "u4", "👍"),
    row("m1", "u5", "😂"),
  ];
  assert.deepEqual(groupMessageReactions(rows, "m1", "u5"), [
    { emoji: "❤️", count: 1, mine: false },
    { emoji: "😂", count: 3, mine: true },
    { emoji: "👍", count: 1, mine: false },
  ]);
});

test("a duplicate event for one user never inflates the count", () => {
  let rows = [];
  rows = upsertReaction(rows, row("m1", "u1", "❤️"));
  rows = upsertReaction(rows, row("m1", "u1", "❤️"));
  rows = upsertReaction(rows, row("m1", "u1", "❤️"));
  assert.equal(rows.length, 1);
  assert.deepEqual(groupMessageReactions(rows, "m1", "u1"), [{ emoji: "❤️", count: 1, mine: true }]);

  /* The same duplicate arriving through a reload is collapsed too. */
  const duplicated = [row("m1", "u1", "❤️"), row("m1", "u1", "❤️"), row("m1", "u2", "❤️")];
  assert.deepEqual(groupMessageReactions(duplicated, "m1", null), [{ emoji: "❤️", count: 2, mine: false }]);
  assert.equal(dedupeReactions(duplicated).length, 2);
});

test("changing an emoji replaces the row; removing it deletes the chip", () => {
  const rows = [row("m1", "u1", "❤️"), row("m1", "u2", "❤️")];
  const changed = previewReactionToggle(rows, "m1", "u1", "😂");
  assert.equal(changed.removed, false);
  assert.deepEqual(changed.previous, rows[0]);
  assert.deepEqual(groupMessageReactions(changed.rows, "m1", "u1"), [
    { emoji: "❤️", count: 1, mine: false },
    { emoji: "😂", count: 1, mine: true },
  ]);

  const removed = previewReactionToggle(changed.rows, "m1", "u1", "😂");
  assert.equal(removed.removed, true);
  assert.deepEqual(groupMessageReactions(removed.rows, "m1", "u1"), [
    { emoji: "❤️", count: 1, mine: false },
  ]);

  const gone = removeReaction(removed.rows, { message_id: "m1", user_id: "u2" });
  assert.deepEqual(groupMessageReactions(gone, "m1", "u1"), []);
});

test("a failed write restores exactly the row it displaced", () => {
  const rows = [row("m1", "u1", "❤️", "2026-10-19T10:00:00.000Z")];
  const preview = previewReactionToggle(rows, "m1", "u1", "😂");
  const rolledBack = restoreReaction(preview.rows, preview.previous);
  assert.deepEqual(rolledBack, rows);
  assert.equal(myReactionEmoji(rolledBack, "m1", "u1"), "❤️");
});

test("an authoritative reload keeps pending optimism, drops stale rows, and stays deduplicated", () => {
  const server = [row("m1", "u1", "❤️"), row("m1", "u2", "❤️")];
  const local = [
    row("m1", "u1", "❤️"),
    row("m1", "u2", "😂"), // stale: the server now says u2 chose ❤️
    row("m1", "u3", "👍"), // pending: written after the read started
    row("m2", "u1", "😂"), // a different message: the read did not cover it
  ];
  const merged = mergeAuthoritativeReactions(server, local, {
    messageIds: ["m1"],
    pendingKeys: new Set(["m1\u0000u3"]),
  });
  assert.deepEqual(groupMessageReactions(merged, "m1", "u3"), [
    { emoji: "❤️", count: 2, mine: false },
    { emoji: "👍", count: 1, mine: true },
  ]);
  assert.equal(groupMessageReactions(merged, "m2", null)[0].emoji, "😂");
});

test("grouping is per message and cannot leak a count across bubbles", () => {
  const rows = [row("m1", "u1", "❤️"), row("m1", "u2", "❤️"), row("m2", "u1", "😂")];
  const grouped = groupReactionsByMessage(rows, "u1");
  assert.deepEqual(grouped.get("m1"), [{ emoji: "❤️", count: 2, mine: true }]);
  assert.deepEqual(grouped.get("m2"), [{ emoji: "😂", count: 1, mine: true }]);
  assert.equal(grouped.has("m3"), false);
});

test("the transcript subscribes to reactions and derives counts from rows, not events", () => {
  const conversation = readFileSync(new URL("../app/conversation.tsx", import.meta.url), "utf8");

  /* Live propagation for other people's reactions. */
  assert.match(conversation, /table: "message_reactions"/);
  assert.match(conversation, /event: "INSERT", schema: "public", table: "message_reactions"/);
  assert.match(conversation, /event: "UPDATE", schema: "public", table: "message_reactions"/);
  assert.match(conversation, /event: "DELETE", schema: "public", table: "message_reactions"/);
  assert.match(conversation, /setReactions\(\(current\) => upsertReaction\(current, row\)\)/);
  assert.match(conversation, /removeReaction\(current, \{ message_id:/);

  /* The count is grouped from deduplicated rows. */
  assert.match(conversation, /groupReactionsByMessage\(reactions, userId\)/);
  assert.doesNotMatch(conversation, /\bcount: \(.*\) \+ 1/);
  assert.doesNotMatch(conversation, /existing\[reaction\.emoji\]/);

  /* The optimistic transition is applied before the write and can be undone. */
  const start = conversation.indexOf("const toggleReaction = useCallback(");
  const end = conversation.indexOf("const reactionsByMessage", start);
  const handler = conversation.slice(start, end);
  assert.ok(handler.indexOf("setReactions((prev) => {") < handler.indexOf('await supabase.from("message_reactions")'));
  assert.match(handler, /previewReactionToggle\(/);
  assert.match(handler, /restoreReaction\(prev, preview\.previous\)/);
  assert.match(handler, /reactionSequence\.current\.get\(persistedId\) !== sequence/);
  assert.match(handler, /onConflict: "message_id,user_id"/);

  /* The chip key is the emoji, so two chips for one emoji are impossible. */
  assert.match(conversation, /reactionChips\.map\(\(chip\) => \(/);
  assert.match(conversation, /key=\{chip\.emoji\}/);
  assert.doesNotMatch(conversation, /Object\.entries\(reactions\)/);
});

test("the database already enforces one reaction per person per message", () => {
  const migration = readFileSync(
    new URL("../../supabase/migrations/202608070001_voice_notes_and_pins.sql", import.meta.url),
    "utf8"
  );
  assert.match(migration, /create table if not exists public\.message_reactions/);
  assert.match(migration, /primary key \(message_id, user_id\)/);
  assert.match(migration, /alter table public\.message_reactions enable row level security/);
  assert.match(migration, /for insert with check \([\s\S]{0,200}user_id = auth\.uid\(\)/);
  assert.match(migration, /for delete using \(user_id = auth\.uid\(\)\)/);
  assert.match(migration, /alter publication supabase_realtime add table public\.message_reactions/);
});
