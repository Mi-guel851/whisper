import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const friendsLib = read("../lib/friends.ts");
const friendsScreen = read("../app/friends.tsx");

/* ------------------------------------------------------------------ */
/* Why friend requests "vanished" on native                            */
/* ------------------------------------------------------------------ */
/*
 * Accepting a request used to write the friendship rows directly from the
 * client — but `public.friends` carries only an owner-scoped SELECT policy
 * (202607100001): no INSERT policy, no DELETE policy. So the accept flipped
 * the request to 'accepted' (that UPDATE is allowed), then lost both
 * friendship inserts to RLS: no friend on either side, the request gone from
 * Incoming and "You asked" (they list pending only), and the sender's
 * acceptance push pointing at a friendship that never existed. Unfriending
 * failed the same way — the delete removed nothing, silently.
 *
 * The fix is what the web page already did: the SECURITY DEFINER RPCs
 * `accept_friend_request` (202609160001) and `remove_friend` (202609180001),
 * which run above RLS with the actor taken from the JWT. These guards pin
 * that the RPCs are the primary path, and that the legacy direct writes
 * survive only as an unmigrated-database fallback.
 */

test("acceptRequest calls the accept_friend_request RPC before any direct write", () => {
  assert.match(friendsLib, /supabase\.rpc\("accept_friend_request", \{\s*request_id: requestId,?\s*\}\)/);
  /* The RPC must be tried FIRST — the direct writes it replaced are why
     accepted requests were never recorded. */
  const rpcAt = friendsLib.indexOf('supabase.rpc("accept_friend_request"');
  const legacyAt = friendsLib.indexOf('.from("friend_requests")', rpcAt);
  assert.ok(rpcAt >= 0, "acceptRequest must call the accept_friend_request RPC");
  assert.ok(legacyAt > rpcAt, "the legacy direct path may only follow the RPC attempt");
});

test("acceptRequest maps the RPC's outcomes instead of trusting a bare call", () => {
  /* The RPC answers {success:false, error:'not_found'|'not_pending'} when the
     request is gone, and 'forbidden' when anyone but the recipient tries. The
     screen shows those as its own words. */
  assert.match(friendsLib, /if \(outcome\.error === "not_found" \|\| outcome\.error === "not_pending"\) \{\s*return \{ ok: false, gone: true, error: "This request is no longer available\." \};/);
  assert.match(friendsLib, /if \(outcome\.error === "forbidden"\) \{\s*return \{ ok: false, error: "Only the recipient can accept this request\." \};/);
});

test("the legacy accept fallback only runs when the RPC is missing", () => {
  /* 42883 undefined_function / PGRST202 are the unmigrated-database signals;
     anything else is a real failure and must surface, not fall through. */
  const missing = friendsLib.match(/const missing =\s*error\.code === "42883" \|\|\s*error\.code === "PGRST202" \|\|\s*\/does not exist\|could not find the function\/i\.test\(error\.message \?\? ""\);/);
  assert.ok(missing, "acceptRequest must detect an unmigrated database before its legacy path");
  assert.match(friendsLib, /if \(!missing\) return \{ ok: false, error: safeErrorMessage\(error, "Could not accept request\."\) \};/);
});

test("removeFriend calls the remove_friend RPC and never claims a silent no-op", () => {
  assert.match(friendsLib, /supabase\.rpc\("remove_friend", \{ friend_id: friendId \}\)/);
  /* 'not_friends' is the roster already being in the asked-for state — the
     screen says that instead of claiming a removal that removed nothing. */
  assert.match(friendsLib, /if \(outcome\.error === "not_friends"\) \{\s*\/\*[\s\S]*?\*\/\s*return \{ ok: false, gone: true, error: "They're no longer in your friends list\." \};/);
  /* The legacy fallback verifies by reading the roster back: a delete that
     affects nothing under RLS is silent, so only the read is proof. */
  const rpcAt = friendsLib.indexOf('supabase.rpc("remove_friend"');
  const verifyAt = friendsLib.indexOf(".from(\"friends\")", friendsLib.indexOf(".delete()", rpcAt));
  assert.ok(verifyAt > rpcAt, "the legacy unfriend fallback must verify the delete by reading back");
  assert.match(friendsLib, /return survivor\s*\?\s*\{ ok: false, error: "Couldn't remove this friend\. Please try again\." \}\s*:\s*\{ ok: true \};/);
});

test("the friends screen answers a 'gone' unfriend without the error styling", () => {
  /* The unfriend is optimistic now: the row leaves on the tap and only a
     non-"gone" refusal restores it — the toast keeps the same rule, that a
     "gone" answer is the desired end state, not an error. */
  assert.match(
    friendsScreen,
    /if \(result\.error\) \{\s*if \(!result\.gone\) setFriends\(prevFriends\);\s*showToast\(safeErrorMessage\(result\.error\), \{ variant: result\.gone \? "subtle" : "error" \}\);\s*\} else showToast\("Removed\.", \{ variant: "subtle" \}\);/
  );
});

test("the request stream still listens to both directions", () => {
  /* Both directions, but filtered: an unfiltered subscription woke this
     screen for every friend request in the product. */
  assert.match(
    friendsScreen,
    /\.on\("postgres_changes", \{ event: "\*", schema: "public", table: "friend_requests", filter: `receiver_id=eq\.\$\{userId\}` \}, \(\) => \{/
  );
  assert.match(
    friendsScreen,
    /\.on\("postgres_changes", \{ event: "\*", schema: "public", table: "friend_requests", filter: `sender_id=eq\.\$\{userId\}` \}, \(\) => \{/
  );
});
