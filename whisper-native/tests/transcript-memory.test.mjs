/**
 * THE RAM SNAPSHOT A THREAD OPENS FROM (lib/transcriptMemory.ts).
 *
 * Why this file exists: the chat screen's first render reads this module
 * synchronously, so a bug here is not a slow screen — it is a wrong history or,
 * worse, someone else's messages. The properties pinned below are exactly the
 * ones the screen relies on:
 *
 *   - a warm conversation returns its rows, and an unknown one returns null
 *     (never an empty array, which would paint "this chat is empty");
 *   - the account is part of the identity: switching accounts clears the map,
 *     including snapshots taken before the switch;
 *   - the map is bounded, evicting least-recently-used conversations;
 *   - a purge can drop the expired rows and the expired call cards without
 *     throwing away the rest of the thread.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CALL_MEMORY_ENTRIES,
  TRANSCRIPT_MEMORY_CONVERSATIONS,
  TRANSCRIPT_MEMORY_ROWS,
  clearTranscriptMemory,
  forgetCallEntriesWhere,
  forgetConversation,
  forgetTranscriptWhere,
  peekCallEntries,
  peekConversation,
  peekTranscript,
  rememberCallEntries,
  rememberConversation,
  rememberTranscript,
  transcriptMemoryOwner,
  transcriptMemorySize,
} from "../lib/transcriptMemory.ts";

const row = (id, createdAt = "2026-12-27T10:00:00.000Z") => ({
  id,
  conversation_id: "c1",
  sender_id: "u1",
  content: `message ${id}`,
  created_at: createdAt,
  is_view_once: false,
  image_path: null,
  image_viewed_at: null,
  audio_path: null,
  audio_viewed_at: null,
  audio_duration_ms: null,
  audio_waveform: null,
  audio_mime: null,
  media_url: null,
  media_kind: null,
  media_width: null,
  media_height: null,
  delivered_at: null,
  read_at: null,
  reply_to_id: null,
});

test("a warm thread paints its rows; an unknown one says null, not empty", () => {
  clearTranscriptMemory();
  assert.equal(peekTranscript("owner-a", "c1"), null, "nothing is warm yet");
  rememberTranscript("owner-a", "c1", [row("m1"), row("m2")]);
  assert.deepEqual(
    peekTranscript("owner-a", "c1")?.map((message) => message.id),
    ["m1", "m2"]
  );
  assert.equal(peekTranscript("owner-a", "c2"), null, "a different chat is not warm");
  assert.equal(transcriptMemoryOwner(), "owner-a");
});

test("switching accounts wipes every snapshot — no thread survives a sign-out", () => {
  clearTranscriptMemory();
  rememberTranscript("owner-a", "c1", [row("m1")]);
  rememberConversation("owner-a", "c1", { id: "c1", user_a: "u1", user_b: "u2" });
  assert.equal(transcriptMemorySize(), 1);

  /* Reading as another account clears the map before it answers. */
  assert.equal(peekTranscript("owner-b", "c1"), null);
  assert.equal(transcriptMemorySize(), 0);
  /* And the previous owner's rows are gone for good. */
  assert.equal(peekTranscript("owner-a", "c1"), null);
});

test("the conversation row and the call cards are part of the snapshot", () => {
  clearTranscriptMemory();
  rememberConversation("owner-a", "c1", { id: "c1", user_a: "u1", user_b: "u2" });
  rememberCallEntries("owner-a", "c1", [
    { id: "call-1", started_at: "2026-12-27T09:00:00.000Z", caller_id: "u1", callee_id: "u2", call_type: "voice", status: "ended" },
    { id: "call-2", started_at: "2026-12-27T08:00:00.000Z", caller_id: "u2", callee_id: "u1", call_type: "voice", status: "missed" },
  ]);
  assert.equal(peekConversation("owner-a", "c1")?.user_b, "u2");
  assert.deepEqual(
    peekCallEntries("owner-a", "c1")?.map((entry) => entry.id),
    ["call-1", "call-2"]
  );
  assert.equal(peekConversation("owner-a", "c9"), null);
  assert.equal(peekCallEntries("owner-a", "c9"), null);
});

test("the map is bounded: oldest conversations are evicted, newest stay", () => {
  clearTranscriptMemory();
  for (let index = 0; index < TRANSCRIPT_MEMORY_CONVERSATIONS + 2; index += 1) {
    rememberTranscript("owner-a", `c${index}`, [row(`m${index}`)]);
  }
  assert.equal(transcriptMemorySize(), TRANSCRIPT_MEMORY_CONVERSATIONS);
  assert.equal(peekTranscript("owner-a", "c0"), null, "the first one was evicted");
  assert.ok(peekTranscript("owner-a", `c${TRANSCRIPT_MEMORY_CONVERSATIONS + 1}`), "the newest is warm");
});

test("reading a conversation keeps it recent, so the LRU evicts the untouched one", () => {
  clearTranscriptMemory();
  rememberTranscript("owner-a", "c1", [row("m1")]);
  rememberTranscript("owner-a", "c2", [row("m2")]);
  for (let index = 0; index < TRANSCRIPT_MEMORY_CONVERSATIONS - 2; index += 1) {
    rememberTranscript("owner-a", `extra${index}`, [row(`e${index}`)]);
  }
  assert.ok(peekTranscript("owner-a", "c1"), "touch c1 so it is the most recent");
  rememberTranscript("owner-a", "c3", [row("m3")]); // evicts c2, the oldest untouched
  assert.ok(peekTranscript("owner-a", "c1"), "the touched conversation survived");
  assert.equal(peekTranscript("owner-a", "c2"), null);
});

test("only the newest rows are kept — a snapshot is a window, not an archive", () => {
  clearTranscriptMemory();
  rememberTranscript(
    "owner-a",
    "c1",
    Array.from({ length: TRANSCRIPT_MEMORY_ROWS + 25 }, (_, index) => row(`m${index}`))
  );
  const rows = peekTranscript("owner-a", "c1") ?? [];
  assert.equal(rows.length, TRANSCRIPT_MEMORY_ROWS);
  assert.equal(rows.at(-1)?.id, `m${TRANSCRIPT_MEMORY_ROWS + 24}`, "the newest row is kept");
  assert.equal(rows[0]?.id, "m25", "the oldest were dropped");
});

test("call cards are capped too", () => {
  clearTranscriptMemory();
  rememberCallEntries(
    "owner-a",
    "c1",
    Array.from({ length: CALL_MEMORY_ENTRIES + 10 }, (_, index) => ({
      id: `call-${index}`,
      started_at: "2026-12-27T09:00:00.000Z",
      caller_id: "u1",
      callee_id: "u2",
      call_type: "voice",
      status: "ended",
    }))
  );
  assert.equal(peekCallEntries("owner-a", "c1")?.length, CALL_MEMORY_ENTRIES);
});

test("a purge drops expired rows and expired calls without losing the thread", () => {
  clearTranscriptMemory();
  const old = row("old", "2026-12-20T10:00:00.000Z");
  const fresh = row("fresh", "2026-12-27T10:00:00.000Z");
  rememberTranscript("owner-a", "c1", [old, fresh]);
  rememberConversation("owner-a", "c1", { id: "c1", user_a: "u1", user_b: "u2" });
  rememberCallEntries("owner-a", "c1", [
    { id: "old-call", started_at: "2026-12-20T10:00:00.000Z", caller_id: "u1", callee_id: "u2", call_type: "voice", status: "ended" },
    { id: "fresh-call", started_at: "2026-12-27T10:00:00.000Z", caller_id: "u1", callee_id: "u2", call_type: "voice", status: "ended" },
  ]);

  forgetTranscriptWhere("owner-a", "c1", (message) => message.id === "old");
  forgetCallEntriesWhere("owner-a", "c1", (entry) => entry.id === "old-call");

  assert.deepEqual(peekTranscript("owner-a", "c1")?.map((message) => message.id), ["fresh"]);
  assert.deepEqual(peekCallEntries("owner-a", "c1")?.map((entry) => entry.id), ["fresh-call"]);
  assert.equal(peekConversation("owner-a", "c1")?.id, "c1", "the header row survives the purge");

  forgetConversation("owner-a", "c1");
  assert.equal(peekTranscript("owner-a", "c1"), null);
  assert.equal(peekConversation("owner-a", "c1"), null);
});

test("a signed-out read is a miss, and signing back in starts empty", () => {
  clearTranscriptMemory();
  rememberTranscript("owner-a", "c1", [row("m1")]);
  assert.equal(peekTranscript(null, "c1"), null, "no owner, no snapshot");
  rememberTranscript("owner-a", "c1", [row("m1")]);
  assert.equal(peekTranscript("owner-a", "c1")?.length, 1);
});
