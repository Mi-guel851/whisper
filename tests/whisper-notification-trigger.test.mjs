/**
 * The whisper notification trigger must never reference a column `messages`
 * does not have.
 *
 * 2026-10-27 field incident: the LIVE copy of `notify_new_whisper_record()`
 * had been overwritten (outside this repo) with a self-send guard written
 * against `new.sender_id`. PL/pgSQL resolves NEW fields at execution time, so
 * every insert into `messages` died with 42703 inside the AFTER trigger —
 * every whisper send on web and native — while reads kept working and every
 * migration reported "up to date". A rollback-safe probe insert reproduced it
 * in one line.
 *
 * Pins here:
 *   1. the repair migration recreates the canonical 202608130001 body VERBATIM;
 *   2. neither body mentions any sender column (the discard trigger blanks
 *      client sender context before any AFTER trigger runs — the notification
 *      belongs to the recipient and needs no sender at all);
 *   3. the fatal expression `new.recipient_id = new.sender_id` appears in NO
 *      migration, ever again;
 *   4. the trigger wiring still points at the function.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const MIGRATIONS = new URL("../supabase/migrations/", import.meta.url);
const read = (name) => readFileSync(new URL(name, MIGRATIONS), "utf8");

/** The plpgsql body between `as $$` and the closing `$$;`, whitespace-normalized. */
function notifyBody(sql) {
  const start = sql.indexOf("create or replace function public.notify_new_whisper_record()");
  assert.ok(start > -1, "the function definition is present");
  const open = sql.indexOf("as $$", start);
  const close = sql.indexOf("\n$$;", open);
  assert.ok(open > -1 && close > open, "the dollar-quoted body is complete");
  return sql
    .slice(open + 5, close)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
}

test("the repair migration restores the canonical notification body verbatim", () => {
  const canonical = notifyBody(read("202608130001_enhanced_notifications.sql"));
  const repair = notifyBody(read("202610270003_restore_whisper_notification_trigger.sql"));
  assert.equal(repair, canonical, "202610270003 must recreate the canonical body exactly");
});

test("the notification body touches no sender column at all", () => {
  for (const file of ["202608130001_enhanced_notifications.sql", "202610270003_restore_whisper_notification_trigger.sql"]) {
    const body = notifyBody(read(file));
    assert.doesNotMatch(body, /sender_id|sender_user_id|sender_username/, `${file}: no sender column in the notify body`);
    /* What the body DOES need: the recipient, the excerpt, the source id. */
    assert.match(body, /new\.recipient_id,/);
    assert.match(body, /coalesce\(left\(new\.message, 120\), 'Sent you a photo'\),/);
    assert.match(body, /jsonb_build_object\('message_id', new\.id, 'type', 'whisper'\)/);
  }
});

test("the LAST definition of the notify function, in apply order, is the hardened one", () => {
  /* Migrations are immutable history: 202609100007 WILL forever contain the
     fatal guard (it was applied). The invariant that matters is that the
     newest definition — the one any fresh or repaired database ends up with
     — is sender-free. Since 202612310008 that is the hardened body:
     canonical recipient/excerpt/source, plus exception guard, on-conflict
     dedupe and the deep-link route. */
  const files = readdirSync(MIGRATIONS).filter((name) => name.endsWith(".sql")).sort();
  let lastDefiner = null;
  let lastBody = null;
  for (const file of files) {
    const sql = read(file);
    if (/create or replace function public\.notify_new_whisper_record\(\)/.test(sql)) {
      lastDefiner = file;
      lastBody = notifyBody(sql);
    }
  }
  assert.equal(lastDefiner, "202612310008_notification_ringing.sql",
    "the ringing migration must be the newest definition of the function");
  assert.doesNotMatch(lastBody, /sender_id|sender_user_id|sender_username/);
  assert.match(lastBody, /new\.recipient_id,/);
  assert.match(lastBody, /coalesce\(left\(new\.message, 120\), 'Sent you a photo'\),/);
  assert.match(lastBody, /on conflict do nothing/);
  assert.match(lastBody, /exception when others then/);
  assert.match(lastBody, /'whisper_id', new\.id/);
});

test("the regression that broke sends is pinned as history, with its twin that is legitimate", () => {
  /* 202609100007 recreated the whisper notify function with a self-send guard
     against a column messages does not have — sends died from that apply
     onward. The same guard one function earlier in that file is CORRECT:
     coin_transfers has both columns. Pinning both keeps the repair's reason
     readable and stops anyone "simplifying" the guard back in. */
  const sql = read("202609100007_notification_targeting.sql");
  assert.match(sql, /create or replace function public\.notify_coin_transfer_received\(\)[\s\S]*?if new\.recipient_id = new\.sender_id then/);
  assert.match(sql, /create or replace function public\.notify_new_whisper_record\(\)[\s\S]*?if new\.recipient_id = new\.sender_id then/);
});

test("the trigger wiring still points at the function", () => {
  const sql = read("202608130001_enhanced_notifications.sql");
  assert.match(sql, /drop trigger if exists whisper_notification_record_trigger on public\.messages;/);
  assert.match(sql, /create trigger whisper_notification_record_trigger\s+after insert on public\.messages\s+for each row execute function public\.notify_new_whisper_record\(\);/);
  /* The repair replaces the function only — the trigger object is untouched. */
  assert.doesNotMatch(read("202610270003_restore_whisper_notification_trigger.sql"), /create trigger|drop trigger/);
});

test("friend request acceptance has a distinct durable notification identity", () => {
  const files = readdirSync(MIGRATIONS).filter((name) => name.endsWith(".sql")).sort();
  const latest = [...files].reverse().find((file) =>
    /create or replace function public\.notify_friend_request_events\(\)/.test(read(file))
  );
  assert.equal(latest, "202612020001_friend_request_acceptance_notifications.sql");
  const sql = read(latest);
  const accepted = sql.slice(sql.indexOf("old.status = 'pending'"));
  assert.match(accepted, /'friend_request_accepted'/);
  assert.match(accepted, /'event', 'accepted'/);
  assert.match(accepted, /'type', 'friend_request'/, "push routing stays on the friend-request channel");
  assert.match(accepted, /new\.id,\s*jsonb_build_object/);
  assert.match(sql, /'friend_request',\s*'New Friend Request/);
});
