import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  CHAT_AUTO_DELETE_24H_COLUMN,
  CHAT_EXPIRY_COPY,
  CHAT_EXPIRY_SWEEP_INTERVAL_MS,
  resetChatExpirySweepThrottle,
  sweepMyExpiredDirectMessages,
} from "../shared/chatExpiry.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("the shared contract pins a default-ON column and mirrored opt-out copy", () => {
  assert.equal(CHAT_AUTO_DELETE_24H_COLUMN, "chat_auto_delete_24h");
  assert.match(CHAT_EXPIRY_COPY.label, /24 hours/);
  assert.match(CHAT_EXPIRY_COPY.detail, /permanently deleted/);
  assert.match(CHAT_EXPIRY_COPY.optOutDetail, /either person/i);
});

test("the lazy user-scoped sweep is throttled and swallows errors", async () => {
  resetChatExpirySweepThrottle();
  let calls = 0;
  const client = {
    async rpc(fn, args) {
      calls++;
      assert.equal(fn, "sweep_my_expired_direct_messages");
      assert.equal(args.p_limit, 100);
      return { error: null };
    },
  };
  assert.equal(await sweepMyExpiredDirectMessages(client, 1_000_000), true);
  assert.equal(await sweepMyExpiredDirectMessages(client, 1_000_000 + 1000), false);
  assert.equal(calls, 1);
  assert.equal(
    await sweepMyExpiredDirectMessages(client, 1_000_000 + CHAT_EXPIRY_SWEEP_INTERVAL_MS + 1),
    true
  );
  assert.equal(calls, 2);

  resetChatExpirySweepThrottle();
  const failing = { async rpc() { return { error: new Error("offline") }; } };
  assert.equal(await sweepMyExpiredDirectMessages(failing, 5_000_000), false);
});

test("the migration hard-deletes expired opted-in chats, never opted-out ones", () => {
  const sql = read("supabase/migrations/202612240001_dm_24h_expiry.sql");
  assert.match(sql, /add column if not exists chat_auto_delete_24h boolean not null default true/);
  assert.match(sql, /as restrictive for select to authenticated/);
  assert.match(sql, /created_at <= clock_timestamp\(\) - interval '24 hours'/);
  assert.match(sql, /delete from public\.direct_messages where id = any\(v_doomed\)/);
  assert.match(sql, /insert into public\.cloudinary_deletion_queue/);
  assert.match(sql, /delete from storage\.objects/);
  assert.match(sql, /where type = 'message' and source_id = any\(v_doomed\)/);
  assert.match(sql, /revoke all on function public\.sweep_expired_direct_messages\(integer\) from public, anon, authenticated/);
  assert.match(sql, /grant execute on function public\.sweep_my_expired_direct_messages\(integer\) to authenticated/);
  assert.match(sql, /chat_expiry_conversation_ids\(\)/);
});

test("web and native settings both expose the default-ON opt-out", () => {
  const web = read("app/settings/page.tsx");
  const native = read("whisper-native/app/settings.tsx");
  assert.match(web, /<ChatAutoDeleteSettingRow/);
  assert.match(native, /CHAT_AUTO_DELETE_24H_COLUMN/, "native must use the opt-out column");
  assert.match(native, /CHAT_EXPIRY_COPY\.label/, "native must show the shared label");
  const webRow = read("components/ChatAutoDeleteSettingRow.tsx");
  assert.ok(webRow.includes(CHAT_AUTO_DELETE_24H_COLUMN), "web must read/write the opt-out column");
  assert.ok(webRow.includes(CHAT_EXPIRY_COPY.label), "web must show the shared label");
  assert.match(webRow, /useState\(true\)/);
  assert.match(native, /useState\(true\)/);
  assert.match(read("shared/settingsSearch.ts"), /24 hours/);
});

test("both clients trigger the sweep and native purges its local-first cache", () => {
  assert.match(read("app/chat/[conversationId]/page.tsx"), /sweepMyExpiredDirectMessages\(supabase\)/);
  assert.match(read("components/inbox/InboxScreen.tsx"), /sweepMyExpiredDirectMessages\(supabase\)/);
  const nativeHelper = read("whisper-native/lib/chatExpiry.ts");
  assert.match(nativeHelper, /sweepMyExpiredDirectMessages\(supabase\)/);
  assert.match(nativeHelper, /chat_expiry_conversation_ids/);
  assert.match(nativeHelper, /purgeExpiredLocalMessages/);
  assert.match(read("whisper-native/lib/localFirst/repository.ts"), /export async function purgeExpiredLocalMessages/);
  assert.match(read("whisper-native/lib/localFirst/media.ts"), /export async function forgetMediaForMessages/);
  assert.match(read("whisper-native/app/conversation.tsx"), /sweepAndPurgeExpiredChats/);
  assert.match(read("whisper-native/screens/InboxScreen.tsx"), /sweepAndPurgeExpiredChats/);
  // Realtime DELETE already handled by native's subscribeInboxLive tombstone path.
  assert.match(read("whisper-native/app/conversation.tsx"), /void removeTranscriptMessages\(userId, conversationId, \[removed\.id\]\)/);
});

test("the server backstop is cron-secret gated without adding Vercel crons", () => {
  const route = read("app/api/chat/sweep/route.ts");
  assert.match(route, /sweep_expired_direct_messages/);
  assert.match(route, /token !== cronSecret/);
  const vercel = JSON.parse(read("vercel.json"));
  assert.ok(!vercel.crons || vercel.crons.length === 0);
});

test("call history expires on the messages' clock, and the web thread says so", () => {
  const page = read("app/chat/[conversationId]/page.tsx");
  /* The thread asks the database which clock this conversation is on, then hides
     the cards the server would no longer return. */
  assert.match(page, /rpc\("conversation_auto_delete_24h", \{ p_conversation_id: conversationId \}\)/);
  assert.match(page, /isCallEntryVisible\(entry\.started_at, callExpiryOn === true\)/);
  /* Realtime DELETEs carry their identity in `old`; the expired-call deletions
     were being dropped because the handler only read `new`. */
  assert.match(page, /payload\.eventType === "DELETE" \? payload\.old : payload\.new \?\? payload\.old/);

  const shared = read("shared/chatExpiry.ts");
  assert.match(shared, /export const CALL_LOG_RETENTION_MS/);
  assert.match(shared, /export function isCallEntryVisible/);
  assert.match(shared, /export function pruneExpiredCallEntries/);
  assert.match(shared, /call history/i);

  const sql = read("supabase/migrations/202612270001_call_logs_24h_expiry.sql");
  assert.match(sql, /create policy "Call logs expire after 24 hours"/);
  assert.match(sql, /delete from public\.call_logs/);
  assert.match(sql, /sweep_expired_direct_messages_core/);

  /* The native phone purges its own copy of the call page with the cache. */
  assert.match(read("whisper-native/lib/chatExpiry.ts"), /purgeExpiredLocalCallHistory/);
});
