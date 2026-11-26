/**
 * A FRIEND REQUEST IS SENT, OR IT IS ALREADY WAITING — IT IS NEVER REFUSED
 * WITH "a request already exists".
 *
 * The report: tapping "add friend" on someone with no prior request, no block
 * and no friendship still answered "A friend request already exists between
 * you two", and the recipient never received anything.
 *
 * Root cause on the server side: the route mapped ANY 23505 (and any message
 * containing "already") to that sentence. A notification-trigger failure
 * aborted the friend_requests insert with 23505, so a failed send was reported
 * as a duplicate. Two fixes, guarded here:
 *
 *   1. `send_friend_request` is idempotent under concurrency — the pre-check
 *      and the insert are made one step by `on conflict do nothing` + re-read,
 *      so two taps converge on one pending row instead of raising 23505
 *      (supabase/migrations/202610200002_send_friend_request_idempotent.sql);
 *   2. the route reports duplicates as a no-op SUCCESS and keeps "already"
 *      for a genuine friendship.
 *
 * Guardrails are not relaxed: self, blocked pairs, missing recipients and
 * existing friendships are still refused by the RPC.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const route = read("app/api/friends/request/route.ts");
const migration = read("supabase/migrations/202610200002_send_friend_request_idempotent.sql");
const verification = read("lib/verification.ts");
const friendsPage = read("app/friends/page.tsx");
const discoverPage = read("app/discover/page.tsx");
const peopleCard = read("components/dashboard/DiscoverPeopleCard.tsx");
const publicFeed = read("app/public-feed/FeedClient.tsx");

/* ------------------------------------------------------------------------- *
 *  1. The RPC cannot raise 23505
 * ------------------------------------------------------------------------- */

assert.match(migration, /create or replace function public\.send_friend_request\(target_user_id uuid\)/);
assert.match(migration, /on conflict do nothing\s+returning id into request_id/);
assert.match(migration, /if request_id is null then\s+select id into request_id/);
assert.match(migration, /comment on function public\.send_friend_request\(uuid\)/);

/* The guardrails the original function had, still present and still the same
   sentences the route maps. */
assert.match(migration, /if target_user_id = auth\.uid\(\) then\s+raise exception 'Cannot add yourself'/);
assert.match(migration, /raise exception 'User not found'/);
assert.match(migration, /raise exception 'Cannot send request'/);
assert.match(migration, /raise exception 'Already friends'/);
assert.match(migration, /from public\.blocked_users/);
/* Both directions of the friendship is checked. */
assert.match(
  migration,
  /where \(user_id = auth\.uid\(\) and friend_id = target_user_id\)\s+or \(user_id = target_user_id and friend_id = auth\.uid\(\)\)/
);

/* ------------------------------------------------------------------------- *
 *  2. The route no longer lies about duplicates
 * ------------------------------------------------------------------------- */

/* The exact catch-all that turned every unique violation into "already
   exists" — including the notification one. It must not come back. */
assert.doesNotMatch(route, /\/already\/i\.test\(message\) \|\| error\.code === "23505"/);
assert.doesNotMatch(route, /error\.code === "23505"\) \{\s*return NextResponse\.json\(\s*\{\s*error: "A friend request already exists between you two\."/);
assert.doesNotMatch(route, /A friend request already exists between you two\./);

/* A pair that already has a pending request is asked BEFORE the cooldown is
   consumed and is answered 200 + duplicate — not an error. */
assert.match(route, /\.from\("friend_requests"\)/);
assert.match(route, /\.eq\("status", "pending"\)/);
assert.match(route, /success: true,\s+duplicate: true,\s+request_id: existingPending\.id/);
assert.match(route, /pending_incoming: true/);

/* "Already friends" has its own honest sentence... */
assert.match(route, /if \(\/already friends\/i\.test\(message\)\)/);
assert.match(route, /You're already friends with this person\./);

/* ...and a unique violation is only a duplicate when it is the friend_requests
   index. Anything else is a real failure and is logged, never re-labelled. */
assert.match(route, /if \(code === "23505" && \/friend_requests\/i\.test\(message\)\)/);
assert.match(route, /console\.error\("\[friends\/request\] RPC failed:", code, message\)/);

/* ------------------------------------------------------------------------- *
 *  3. The client understands "duplicate"
 * ------------------------------------------------------------------------- */

assert.match(verification, /export async function sendFriendRequest/);
assert.match(verification, /\{ ok: true; duplicate\?: boolean \}/);
assert.match(verification, /payload\.duplicate \? \{ ok: true, duplicate: true \} : \{ ok: true \}/);
assert.match(verification, /duplicate\?: boolean;/);

/* Every call site phrases the no-op as already sent, never as a fresh send. */
for (const [name, source] of [
  ["friends page", friendsPage],
  ["discover page", discoverPage],
  ["DiscoverPeopleCard", peopleCard],
  ["public feed", publicFeed],
]) {
  assert.match(
    source,
    /result\.duplicate \? "Already sent — it's still waiting for them\." : "Friend request sent\."/,
    `${name} must distinguish a duplicate from a fresh send`
  );
}

console.log("friend-request-idempotent: ok");
