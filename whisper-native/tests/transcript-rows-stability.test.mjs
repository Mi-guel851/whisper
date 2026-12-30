/**
 * Stable transcript row identity: one arriving message must not mint new row
 * objects for the messages already on screen, or the memoized TranscriptRow
 * repaints the whole visible transcript. Also pins single-flight load
 * joining and reaction chip-array reuse — the three halves of that contract.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { buildTranscriptRows, createTranscriptRowCache } from "../lib/transcriptRowsCore.ts";
import { createSingleFlight } from "../lib/singleFlightCore.ts";
import { groupReactionsByMessage } from "../lib/reactions.ts";

const msg = (id, sender, at, extra = {}) => ({
  id,
  sender_id: sender,
  created_at: at,
  reply_to_id: null,
  content: `body ${id}`,
  ...extra,
});
const divider = (stamp) => stamp.slice(0, 10);
const preview = (message) => message.content;

test("appending one message reuses every existing row object", () => {
  const cache = createTranscriptRowCache();
  const a = msg("a", "peer", "2026-01-01T10:00:00Z");
  const b = msg("b", "me", "2026-01-01T10:01:00Z");
  const first = buildTranscriptRows(cache, [a, b], [], null, divider, preview);
  const c = msg("c", "peer", "2026-01-01T10:02:00Z");
  const second = buildTranscriptRows(cache, [a, b, c], [], null, divider, preview);
  /* Divider + a + b are the same objects; only c is new. (b's run position
     is unchanged: its neighbours are still a and a different sender.) */
  assert.equal(second[0], first[0]);
  assert.equal(second[1], first[1]);
  assert.equal(second[2], first[2]);
  assert.equal(second[3].message, c);
});

test("a same-sender arrival only re-mints the run neighbour it changes", () => {
  const cache = createTranscriptRowCache();
  const a = msg("a", "peer", "2026-01-01T10:00:00Z");
  const b = msg("b", "peer", "2026-01-01T10:01:00Z");
  const first = buildTranscriptRows(cache, [a, b], [], null, divider, preview);
  assert.equal(first[1].position, "first");
  assert.equal(first[2].position, "last");
  const c = msg("c", "peer", "2026-01-01T10:02:00Z");
  const second = buildTranscriptRows(cache, [a, b, c], [], null, divider, preview);
  assert.equal(second[1], first[1], "a is untouched");
  assert.notEqual(second[2], first[2], "b moved from last to middle");
  assert.equal(second[2].position, "middle");
  assert.equal(second[3].position, "last");
});

test("an edited message (new object) gets a new row; neighbours keep theirs", () => {
  const cache = createTranscriptRowCache();
  const a = msg("a", "peer", "2026-01-01T10:00:00Z");
  const b = msg("b", "me", "2026-01-01T10:01:00Z");
  const first = buildTranscriptRows(cache, [a, b], [], null, divider, preview);
  const bEdited = { ...b, content: "edited" };
  const second = buildTranscriptRows(cache, [a, bEdited], [], null, divider, preview);
  assert.equal(second[1], first[1]);
  assert.notEqual(second[2], first[2]);
  assert.equal(second[2].message, bEdited);
});

test("reply preview resolves in the builder and re-mints only when it changes", () => {
  const cache = createTranscriptRowCache();
  const quoted = msg("q", "peer", "2026-01-01T09:59:00Z");
  const reply = msg("r", "me", "2026-01-01T10:01:00Z", { reply_to_id: "q" });
  const withoutQuoted = buildTranscriptRows(cache, [reply], [], null, divider, preview);
  assert.equal(withoutQuoted[1].replyPreview, "Earlier message");
  const withQuoted = buildTranscriptRows(cache, [quoted, reply], [], null, divider, preview);
  assert.equal(withQuoted[2].replyPreview, "body q");
  assert.notEqual(withQuoted[2], withoutQuoted[1]);
  const again = buildTranscriptRows(cache, [quoted, reply], [], null, divider, preview);
  assert.equal(again[2], withQuoted[2], "stable once the preview settles");
});

test("call rows, dividers and the unread marker keep identity; markers prune", () => {
  const cache = createTranscriptRowCache();
  const a = msg("a", "peer", "2026-01-01T10:00:00Z");
  const call = { id: "call1", started_at: "2026-01-01T10:00:30Z" };
  const b = msg("b", "peer", "2026-01-02T10:00:00Z");
  const first = buildTranscriptRows(cache, [a, b], [call], { id: "b", count: 1 }, divider, preview);
  assert.deepEqual(first.map((row) => row.kind), ["divider", "message", "call", "divider", "unread", "message"]);
  const second = buildTranscriptRows(cache, [a, b], [call], { id: "b", count: 1 }, divider, preview);
  first.forEach((row, index) => assert.equal(second[index], row));
  /* A call between same-sender messages breaks the run on both sides. */
  assert.equal(first[1].position, "single");
  assert.equal(first[5].position, "single");
  /* Dropping the anchor prunes its marker from the cache. */
  buildTranscriptRows(cache, [a], [], null, divider, preview);
  assert.equal(cache.markers.has("unread-divider"), false);
});

test("single-flight joins concurrent callers, forces on demand, never joins stale", async () => {
  let clock = 0;
  const flight = createSingleFlight({ maxAgeMs: 1500, now: () => clock });
  let runs = 0;
  let release;
  const task = () => {
    runs += 1;
    return new Promise((resolve) => { release = () => resolve(runs); });
  };
  const first = flight.run("chat", task);
  const joined = flight.run("chat", task);
  assert.equal(joined, first);
  assert.equal(runs, 1);
  release();
  assert.equal(await first, 1);

  /* After settling, the next caller runs fresh work. */
  const second = flight.run("chat", task);
  assert.equal(runs, 2);
  /* Forced: a mutation just committed, even a just-started load is stale. */
  const forced = flight.run("chat", task, { force: true });
  assert.equal(runs, 3);
  assert.notEqual(forced, second);
  release();
  await forced;

  /* An in-flight load older than the window is not joined. */
  clock = 10_000;
  const slow = flight.run("chat", task);
  clock = 12_000;
  const fresh = flight.run("chat", task);
  assert.notEqual(fresh, slow);
  release();
  await fresh;
});

test("single-flight does not poison later callers after a rejection", async () => {
  const flight = createSingleFlight();
  await assert.rejects(flight.run("chat", async () => { throw new Error("boom"); }));
  assert.equal(await flight.run("chat", async () => "ok"), "ok");
});

test("reaction grouping reuses chip arrays for unchanged messages", () => {
  const rows = [
    { message_id: "a", user_id: "u1", emoji: "❤️" },
    { message_id: "b", user_id: "u1", emoji: "🔥" },
  ];
  const first = groupReactionsByMessage(rows, "me");
  const second = groupReactionsByMessage(
    [...rows, { message_id: "b", user_id: "u2", emoji: "🔥" }],
    "me",
    first
  );
  assert.equal(second.get("a"), first.get("a"), "a's chips are the same array");
  assert.notEqual(second.get("b"), first.get("b"), "b changed and re-mints");
  assert.equal(second.get("b")[0].count, 2);
});
