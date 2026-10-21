/**
 * Guards for "a block pauses a friendship instead of ending it"
 * (migration 202609190003) and for the glass pop-up template the anonymous
 * send flow wears on both clients.
 *
 * What would quietly rot back, and is therefore checked:
 *
 *   1. block_user no longer deletes friendship rows or pending requests — it
 *      counts them as suspended; unblock_user reports what came back;
 *   2. accept_friend_request refuses a frozen pair, so a pending request can
 *      never become a friendship mid-block;
 *   3. the enforcement that made the pause safe is still standing: the
 *      messages guard and start_call_log's block check (202609120002 /
 *      202609120001) read blocked_users, never friends;
 *   4. the web hub hides paused friendships from every list and names them in
 *      /blocklist ("Friendship paused"), with the unblock toast saying the
 *      true sentence — "friends again" — from the server's own answer;
 *   5. the chat composer and the call button die while a block stands, and a
 *      block of mine is named with its Unblock button where the fingers are;
 *   6. the anonymous-send pop-up is the screenshot's template on both clients:
 *      one centred glass container, identity first, and its blocked face is
 *      the same glass;
 *   7. the push-trigger repair that the 2026-09-19 screenshot's toast
 *      ("function net.http_post(text, jsonb, jsonb, integer) does not exist")
 *      demands is present and re-runnable.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

let failures = 0;
function ok(label, condition) {
  if (condition) {
    console.log("  ok  ", label);
  } else {
    failures += 1;
    console.log("  FAIL", label);
  }
}

/* ------------------------------------------------------------------------ */
console.log("the pause, in the database");

const pause = read("supabase/migrations/202609190003_block_suspends_friendship.sql");
const blockBody = pause.slice(
  pause.indexOf("create or replace function public.block_user"),
  pause.indexOf("create or replace function public.unblock_user")
);
const unblockBody = pause.slice(
  pause.indexOf("create or replace function public.unblock_user"),
  pause.indexOf("create or replace function public.accept_friend_request")
);
const acceptBody = pause.slice(pause.indexOf("create or replace function public.accept_friend_request"));

ok("block_user keeps the friendship rows", !/delete from public\.friends/.test(blockBody));
ok("block_user keeps pending requests", !/delete from public\.friend_requests/.test(blockBody));
ok("block_user still cancels ringing calls", /status = 'canceled'/.test(blockBody) && /ringing/.test(blockBody));
ok("block_user reports what it suspended", /suspended_friendships/.test(blockBody) && /suspended_requests/.test(blockBody));
ok("unblock_user reports the friendship coming back", /friendship_restored/.test(unblockBody) && /pending_request/.test(unblockBody));
ok("accept_friend_request refuses a frozen pair", /'blocked'/.test(acceptBody) && /blocked_users/.test(acceptBody));

const blockingGuard = read("supabase/migrations/202609120002_inbox_blocking.sql");
ok("new whispers still refused for a blocked pair", /whisper_block_guard/.test(blockingGuard) && /enforce_no_blocked_whispers/.test(blockingGuard));
const callSql = read("supabase/migrations/202609120001_call_connection_and_phantom_fixes.sql");
ok("calls still refused for a blocked pair", /blocked_users/.test(callSql) && /Cannot start a call/.test(callSql));

const repair = read("supabase/migrations/202609190004_push_trigger_repair_rerun.sql");
ok("the pg_net repair re-runs for projects that never got it", /net\.http_post/.test(repair) && /drop trigger if exists %I on %I\.%I/.test(repair));
ok("the repair re-attaches the safe delivery trigger", /notification_push_trigger/.test(repair) && /deliver_notification_push/.test(repair));

/* ------------------------------------------------------------------------ */
console.log("the pause, on the web");

const blocks = read("lib/blocks.ts");
ok("the web block client reads the server's pause payload", /friendshipRestored/.test(blocks) && /suspendedFriendships/.test(blocks));

const friendsPage = read("app/friends/page.tsx");
ok("the hub hides paused friendships from the roster", /!blockedIds\.has\(friend\.friend_id\)/.test(friendsPage));
ok("the hub hides frozen requests too", /!blockedIds\.has\(request\.sender_id\)/.test(friendsPage) && /!blockedIds\.has\(request\.receiver_id\)/.test(friendsPage));
ok("the hub's counters count the live relationship", /liveFriendCount/.test(friendsPage) && /liveIncomingCount/.test(friendsPage));
ok("blocking from the hub says pause, not ending", /paused — the friendship waits in your blocked list/.test(friendsPage));

const blocklist = read("app/blocklist/page.tsx");
ok("the blocklist names the pause", /Friendship paused/.test(blocklist));
ok("unblocking says the friendship is live again, from the server", /friendshipRestored/.test(blocklist) && /live again/.test(blocklist));

const chat = read("app/chat/[conversationId]/page.tsx");
const chatFlat = chat.replace(/\s+/g, " ");
ok("the composer dies while a block stands", /disabled=\{loading \|\| acceptLocked \|\| blockedEither\}/.test(chatFlat));
ok("the call button dies while a block stands", /isFriendConversation && !blockState\.either/.test(chat));
ok("my own block is named with its Unblock button", /You blocked \{shownOtherLabel/.test(chat) && /unblockPeer/.test(chat));
ok("the other half stays neutral (no disclosure)", /This conversation is blocked\. Messages and calls are off\./.test(chat));
ok("a block moving on another device re-checks live", /table: "blocked_users"/.test(chat));

const sheet = read("components/profile/SendWhisperSheet.tsx");
ok("the pop-up wears the blocked face in the same glass", /SendWhisperBlockedPanel/.test(sheet) && /panelStyle=\{LIQUID_GLASS_PANEL\}/.test(sheet));
const profile = read("app/u/[username]/ClientPage.tsx");
ok("the profile's CTA shows Blocked while the block stands", /ShieldOff size=\{14\} aria-hidden \/> Blocked/.test(profile.replace(/\s+/g, " ")));
ok("the profile hands the sheet its block state", /blocked=\{relation === "blocked"\}/.test(profile));

/* ------------------------------------------------------------------------ */
console.log("the pause, on the native app");

const nativeBlocks = read("whisper-native/lib/blocks.ts");
ok("the native block client reads the same payload", /friendshipRestored/.test(nativeBlocks) && /suspendedFriendships/.test(nativeBlocks));

const nativeProfile = read("whisper-native/screens/profile/ProfileScreen.tsx");
ok("the native CTA opens the glass pop-up, not a route", /setSendSheet\(true\)/.test(nativeProfile) && /SendWhisperSheet/.test(nativeProfile));
ok("the native CTA shows Blocked while the block stands", /ctaBlockedText}>Blocked</.test(nativeProfile));
ok("the native sheet carries the unblock", /onUnblock=\{\(\) => applyBlockToggle\(true\)\}/.test(nativeProfile));

const nativeFriends = read("whisper-native/app/friends.tsx");
ok("the native hub hides paused friendships", /liveFriends/.test(nativeFriends) && /blockedIds\.has\(row\.friend_id\)/.test(nativeFriends));
ok("the native hub has its blocked list with Unblock", /Blocked accounts/.test(nativeFriends) && /doUnblock/.test(nativeFriends));

const nativeChat = read("whisper-native/app/conversation.tsx");
ok("the native composer dies while a block stands", /blockState\.either/.test(nativeChat) && /This conversation is blocked\./.test(nativeChat));
ok("the native call button dies while a block stands", /isFriend && !locked && !blockState\.either/.test(nativeChat));

/* ------------------------------------------------------------------------ */
console.log("the glass template, on both clients");

ok("web: centred glass card, identity first", /variant="center"/.test(sheet) && /Send an anonymous message/.test(sheet) && /receiver\.bio/.test(sheet));
ok("web: dashed attach row and gradient pill", /1px dashed var\(--hairline\)/.test(sheet) && /rounded-full p-4 font-bold/.test(sheet));
const nativeCard = read("whisper-native/components/SendWhisperCard.tsx");
ok("native: the same card, one implementation", /Send an anonymous message/.test(nativeCard) && /Attach an image \(optional\)/.test(nativeCard) && /Send Message/.test(nativeCard));
ok("native: centred over a blurred veil", /justifyContent: "center"/.test(nativeCard) && /BlurView/.test(nativeCard));
ok("native: the /whisper route hosts the same card", /SendWhisperScreen/.test(nativeCard) && /SendWhisperScreen/.test(read("whisper-native/app/whisper.tsx")));

console.log(failures === 0 ? "BLOCK-PAUSE AND GLASS-TEMPLATE GUARDS PASSED" : `${failures} GUARD(S) FAILED`);
if (failures > 0) process.exit(1);
