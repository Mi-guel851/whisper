/**
 * A NOTIFICATION IS A SIDE EFFECT. IT NEVER FAILS THE WRITE THAT CAUSED IT.
 *
 * The report: sending a chat message failed with the raw text
 *   duplicate key value violates unique constraint "notifications_user_type_source_uniq"
 * and friend requests failed with the same violation wearing a friend-request
 * message. One cause: `public.notifications` allows one row per
 * (user_id, type, source_id), the AFTER triggers on `direct_messages` and
 * `friend_requests` write into it, and a second writer/trigger for the same
 * event raised 23505 — which aborts the message or request insert itself.
 *
 * The repair (supabase/migrations/202610200001_notifications_never_block_writes.sql)
 * has three layers, all guarded here:
 *
 *   1. one notification trigger per table event — every other AFTER trigger on
 *      `direct_messages` / `friend_requests` whose function writes a
 *      notification is dropped by name, not by function;
 *   2. every writer is re-stated with `on conflict do nothing` AND a swallowed
 *      exception, so neither a duplicate nor a missing column can roll back the
 *      parent row;
 *   3. a BEFORE INSERT guard on the table itself skips a duplicate, so even a
 *      writer that forgets the guard cannot raise.
 *
 * Plus the presentation half: no raw database text may reach a toast.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const migration = read("supabase/migrations/202610200001_notifications_never_block_writes.sql");
const target = read("supabase/migrations/202609100007_notification_targeting.sql");
const safe = read("lib/safeErrorMessage.ts");
const chatPage = read("app/chat/[conversationId]/page.tsx");

/* ------------------------------------------------------------------------- *
 *  1. Exactly one notification writer per table event
 * ------------------------------------------------------------------------- */

assert.match(migration, /v_writer_fns constant text\[\]/);
assert.match(migration, /'notify_new_direct_message'/);
assert.match(migration, /'notify_friend_request_events'/);
assert.match(migration, /drop trigger if exists %I on %s/);
assert.match(migration, /tg\.tgname <> v_keep\[i\]/);
assert.match(migration, /create trigger %I after insert on %s for each row execute function public\.%I\(\)/);
assert.match(migration, /create trigger %I after insert or update on %s for each row execute function public\.%I\(\)/);
assert.match(migration, /drop trigger if exists friend_request_notification_trigger on public\.friend_requests/);
assert.match(migration, /drop trigger if exists friend_requests_notification_trigger on public\.friend_requests/);
/* The CANONICAL names must not be dropped after being rebuilt — that would
   re-create the trigger and then quietly delete it, killing chat + request
   notifications while every other assertion still passed. */
for (const canonical of ["friend_request_event_trigger", "direct_message_notification_trigger"]) {
  const drop = new RegExp(`^drop trigger if exists ${canonical} `, "m");
  assert.doesNotMatch(migration, drop, `canonical trigger ${canonical} is dropped at top level`);
}

/* ------------------------------------------------------------------------- *
 *  2. Every writer is duplicate-safe and failure-safe
 * ------------------------------------------------------------------------- */

assert.match(migration, /create or replace function public\.notify_new_direct_message\(\)/);
assert.match(migration, /create or replace function public\.notify_friend_request_events\(\)/);

/* Both writes in the friend-request trigger (new request, accepted) and the
   message write carry the conflict guard. */
assert.equal(
  (migration.match(/insert into public\.notifications/g) ?? []).length,
  3,
  "the message writer and both friend-request branches"
);
assert.equal(
  (migration.match(/on conflict do nothing;/g) ?? []).length,
  3,
  "every notification insert is conflict-guarded"
);

/* And each is wrapped in an exception handler that raises a WARNING instead of
   propagating: a notification failure must be visible to the operator, not
   fatal to the user. */
assert.equal(
  (migration.match(/raise warning 'notify_/g) ?? []).length,
  3,
  "every notification insert has a handler that warns instead of raising"
);
assert.match(migration, /raise warning 'notify_new_direct_message: notification skipped \(%\)', sqlerrm/);
assert.match(migration, /raise warning 'notify_friend_request_events \(insert\): notification skipped \(%\)'/);
assert.match(migration, /raise warning 'notify_friend_request_events \(accept\): notification skipped \(%\)'/);

/* The bodies are the deployed 202609100004 versions — title, copy, source id
   and preference filtering all preserved. Losing any of those would silently
   change what people receive. */
assert.match(target, /'New Inbox Message 💬'/);
assert.match(migration, /'New Inbox Message 💬'/);
assert.match(migration, /'New Friend Request 🤝'/);
assert.match(migration, /'Friend Request Accepted! ✨'/);
assert.match(migration, /p\.notify_friend_requests is not distinct from false/);
/* A message's notification is keyed to the message row. */
assert.match(migration, /left\(body_text, 240\),\s+new\.id,/);

/* ------------------------------------------------------------------------- *
 *  3. The table refuses to duplicate on its own
 * ------------------------------------------------------------------------- */

assert.match(migration, /create or replace function public\.notifications_skip_duplicate\(\)/);
assert.match(migration, /if new\.source_id is null then\s+return new;/);
assert.match(migration, /where n\.user_id = new\.user_id\s+and n\.type = new\.type\s+and n\.source_id = new\.source_id/);
assert.match(migration, /return null;/);
assert.match(migration, /create trigger notifications_skip_duplicate\s+before insert on public\.notifications/);

/* The index itself is kept — one notification per source row is still the
   invariant — and duplicates are pruned newest-first before it is attached. */
assert.match(migration, /create unique index notifications_user_type_source_uniq/);
assert.match(migration, /on public\.notifications \(user_id, type, source_id\)\s+where source_id is not null/);
assert.match(migration, /\(newer\.created_at, newer\.id\) > \(n\.created_at, n\.id\)/);

/* ------------------------------------------------------------------------- *
 *  4. Raw database text cannot reach a toast
 * ------------------------------------------------------------------------- */

assert.match(safe, /duplicate key/);
assert.match(safe, /violates \(unique\|check\|foreign\) constraint/);
/* The chat surfaces go through the gate, with a human fallback sentence. */
assert.match(chatPage, /safeErrorMessage\(error, "Couldn't send that message\."\)/);

console.log("notifications-never-block-writes: ok");
