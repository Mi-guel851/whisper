/**
 * CALL HISTORY EXPIRES WITH THE CHAT (2026-12-27).
 *
 * The report: "text messages disappear after 24 hrs but the call logs don't".
 * Messages were hidden by a restrictive RLS policy and hard-deleted by the
 * sweep; call_logs was in neither, so a 24-hour chat could empty itself of
 * messages while its call list survived forever — and the timeline interleaves
 * both, so the user saw the inconsistency inside one thread.
 *
 * Pinned here:
 *   1. the shared rule: 24 hours, default-ON, opt-out keeps the history;
 *   2. the database: a restrictive policy + a sweep that deletes call rows
 *      (executed for real in tests/sql/call-log-24h-expiry.check.mjs);
 *   3. the clients: the web thread asks for the conversation's clock and
 *      filters, the native thread filters its cached page and its timeline, and
 *      the native sweep purges the phone's copy;
 *   4. the copy that is shown to people mentions call history.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  CALL_LOG_RETENTION_MS,
  CHAT_EXPIRY_COPY,
  isCallEntryVisible,
  isOnChatExpiryClock,
  pruneExpiredCallEntries,
} from "../../shared/chatExpiry.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const NOW = Date.parse("2026-12-27T12:00:00.000Z");
const hoursAgo = (hours) => new Date(NOW - hours * 60 * 60 * 1000).toISOString();

test("the rule is the messages' rule: 24 hours, and only while both people keep it on", () => {
  assert.equal(CALL_LOG_RETENTION_MS, 24 * 60 * 60 * 1000);
  assert.equal(isOnChatExpiryClock(true), true);
  assert.equal(isOnChatExpiryClock(undefined), true, "the column defaults to ON");
  assert.equal(isOnChatExpiryClock(null), true);
  assert.equal(isOnChatExpiryClock(false), false, "either side opting out keeps history");

  assert.equal(isCallEntryVisible(hoursAgo(23.5), true, NOW), true, "inside 24 hours");
  assert.equal(isCallEntryVisible(hoursAgo(24.5), true, NOW), false, "past 24 hours");
  assert.equal(isCallEntryVisible(hoursAgo(24.5), false, NOW), true, "opted out: always kept");
  assert.equal(isCallEntryVisible(hoursAgo(0.5), false, NOW), true);
  /* Never hide a row because its stamp was unreadable. */
  assert.equal(isCallEntryVisible(null, true, NOW), true);
  assert.equal(isCallEntryVisible("not a date", true, NOW), true);
});

test("pruning a cached page keeps the fresh calls and the whole list when opted out", () => {
  const entries = [
    { id: "old", started_at: hoursAgo(30) },
    { id: "edge", started_at: hoursAgo(23.9) },
    { id: "new", started_at: hoursAgo(1) },
  ];
  assert.deepEqual(
    pruneExpiredCallEntries(entries, true, NOW).map((entry) => entry.id),
    ["edge", "new"]
  );
  assert.deepEqual(
    pruneExpiredCallEntries(entries, false, NOW).map((entry) => entry.id),
    ["old", "edge", "new"]
  );
  assert.deepEqual(pruneExpiredCallEntries([], true, NOW), []);
});

test("the copy people read says call history disappears too", () => {
  assert.match(CHAT_EXPIRY_COPY.detail, /call history/i);
  assert.match(CHAT_EXPIRY_COPY.detail, /permanently deleted/);
  assert.match(CHAT_EXPIRY_COPY.privacyNote, /call history/i);
});

test("the database hides and deletes aged call rows", () => {
  const sql = read("../../supabase/migrations/202612270001_call_logs_24h_expiry.sql");
  assert.match(sql, /create policy "Call logs expire after 24 hours"\s+on public\.call_logs as restrictive for select to authenticated/);
  assert.match(sql, /started_at > clock_timestamp\(\) - interval '24 hours'\s+or not public\.conversation_auto_delete_24h\(conversation_id\)/);
  assert.match(sql, /delete from public\.call_logs cl/);
  assert.match(sql, /cl\.started_at <= clock_timestamp\(\) - interval '24 hours'/);
  assert.match(sql, /coalesce\(pa\.chat_auto_delete_24h, true\) = true/);
  /* The sweep must still be callable by cron, the route and signed-in clients. */
  assert.match(sql, /create or replace function public\.sweep_expired_direct_messages_core/);
  assert.doesNotMatch(sql, /revoke all on function public\.sweep_my_expired_direct_messages/);
});

test("the web thread learns the clock and filters its call cards", () => {
  const page = read("../../app/chat/[conversationId]/page.tsx");
  assert.match(page, /rpc\("conversation_auto_delete_24h", \{ p_conversation_id: conversationId \}\)/);
  assert.match(page, /isCallEntryVisible\(entry\.started_at, callExpiryOn === true\)/);
  /* A DELETE broadcast carries its id in `old`; reading `new` alone dropped
     every expired-call deletion on the floor. */
  assert.match(page, /payload\.eventType === "DELETE" \? payload\.old : payload\.new \?\? payload\.old/);
});

test("the native thread filters its cached page, its timeline and its purge", () => {
  const screen = read("../app/conversation.tsx");
  const expiry = read("../lib/chatExpiry.ts");
  const repository = read("../lib/localFirst/repository.ts");

  assert.match(screen, /isConversationOnExpiryClock\(conversationId\)/);
  assert.match(screen, /isCallEntryVisible\(entry\.started_at, onClock\)/, "the cached page is filtered on load");
  assert.match(screen, /pruneExpiredCallEntries\(Object\.values\(callEntries\), callExpiryOn\)/, "and so is the timeline");
  assert.match(screen, /hydrateExpiryClock\(userId\)/, "a cold start hydrates the clock from disk");

  assert.match(expiry, /export function isConversationOnExpiryClock/);
  assert.match(expiry, /chat_expiry_conversation_ids/);
  assert.match(expiry, /export async function purgeExpiredLocalCallHistory/);
  assert.match(expiry, /export async function hydrateExpiryClock/);
  assert.match(expiry, /forgetCallEntriesWhere/, "the RAM snapshot is purged with the cache");
  assert.match(expiry, /forgetTranscriptWhere/, "and the expired messages leave the snapshot too");
  assert.match(repository, /export async function purgeExpiredLocalMessages/);

  /* An unknown clock never hides history: the server's RLS is the authority. */
  assert.match(expiry, /if \(!conversationId \|\| !clockIds\) return false;/);
});
