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
  summarizeReactionChips,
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

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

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
  /* Phase 2: previous grouping passed for chip-array identity reuse. */
  assert.match(conversation, /groupReactionsByMessage\(reactions, userId, reactionsByMessageRef\.current \?\? undefined\)/);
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

  /* The chip key is the emoji, so two chips for one emoji are impossible.
     The row now draws the compacted summary (at most three pills plus a "+N"),
     but each pill is still keyed by emoji and still reads its count from the
     grouped rows. */
  assert.match(conversation, /reactionSummary\.visible\.map\(\(chip\) => \(/);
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

/* ------------------------------------------------------------------------- *
 * COMPACTION — a busy message must not grow a pill per emoji.
 * ------------------------------------------------------------------------- */

test("a message with more reactions than the budget folds the rest into one count", () => {
  const chips = [
    { emoji: "❤️", count: 3, mine: false },
    { emoji: "😂", count: 2, mine: false },
    { emoji: "🔥", count: 2, mine: false },
    { emoji: "👍", count: 1, mine: false },
    { emoji: "😮", count: 4, mine: false },
  ];
  const summary = summarizeReactionChips(chips, 3);
  assert.deepEqual(summary.visible.map((chip) => chip.emoji), ["❤️", "😂", "🔥"]);
  assert.equal(summary.hiddenCount, 5, "the pill counts people, not distinct emoji");
  assert.equal(summary.total, 12);
  assert.equal(summary.visible.length, 3);
});

test("the viewer's own reaction is promoted into view, displacing the last chip", () => {
  const chips = [
    { emoji: "❤️", count: 1, mine: false },
    { emoji: "😂", count: 1, mine: false },
    { emoji: "🔥", count: 1, mine: false },
    { emoji: "😮", count: 1, mine: true },
  ];
  const summary = summarizeReactionChips(chips, 3);
  assert.ok(summary.visible.some((chip) => chip.mine), "my reaction is never hidden from me");
  assert.equal(summary.visible.length, 3);
  assert.equal(summary.hidden.length, 1);
  assert.equal(summary.hiddenCount, 1);
  assert.equal(summary.total, 4);
});

test("a summary within budget has no overflow and keeps order", () => {
  const chips = [
    { emoji: "❤️", count: 2, mine: true },
    { emoji: "😂", count: 1, mine: false },
  ];
  const summary = summarizeReactionChips(chips, 3);
  assert.deepEqual(summary.visible, chips);
  assert.deepEqual(summary.hidden, []);
  assert.equal(summary.hiddenCount, 0);
  assert.equal(summary.total, 3);
});

test("an empty row and a budget of zero are handled without throwing", () => {
  assert.deepEqual(summarizeReactionChips([], 3), { visible: [], hidden: [], hiddenCount: 0, total: 0 });
  const chips = [
    { emoji: "❤️", count: 1, mine: false },
    { emoji: "😂", count: 1, mine: false },
  ];
  const summary = summarizeReactionChips(chips, 0);
  assert.equal(summary.visible.length, 1, "the budget never collapses to nothing");
});

test("the transcript renders the compact summary, not one chip per emoji", () => {
  const screen = read("../app/conversation.tsx");
  assert.match(screen, /const REACTION_CHIPS_VISIBLE = 3;/);
  assert.match(screen, /summarizeReactionChips\(reactionChips, REACTION_CHIPS_VISIBLE\)/);
  assert.match(screen, /reactionSummary\.hiddenCount > 0/);
  assert.match(screen, /reactionSummary\.hidden\.map\(/);
  assert.doesNotMatch(screen, /reactionChips\.map\(\(chip\) => \(/, "the unbounded chip row is gone");
});
