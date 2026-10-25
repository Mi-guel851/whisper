/**
 * SLICE 5 — THE PINNED WHISPER.
 *
 * X lets one post open a profile: the account decides what a stranger reads
 * first instead of leaving it to recency. Whisper had nowhere to put that
 * choice. Now it does — one row per account in `profile_pins`
 * (`202610170001`), a marker on the card, and the same two menu entries in all
 * three places a post can be long-pressed.
 *
 * WHAT IS RUN, AND WHAT IS ONLY READ
 *
 * `lib/pinCore.ts` is pure, so its rules are executed below: who may pin, what
 * the refusal says, and where the pinned card ends up. The screens and the SQL
 * are read — and the SQL is *run* for real, against PGlite, in
 * `tests/sql/profile-pin.check.mjs`, which is where "cannot pin someone else's
 * whisper" is proved rather than quoted.
 *
 * THE RULE THIS FILE EXISTS FOR
 *
 * A pinned whisper is the account's own headline. The tests below hold the two
 * halves of that: the client refuses to *offer* a pin that the server would
 * refuse, and the server refuses anything the client forgot to check.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  PIN_DETAIL,
  PIN_MARKER,
  PIN_MENU_LABEL,
  UNPIN_MENU_LABEL,
  applyPin,
  canPinPost,
  nextPinAfterDelete,
  pinMenuLabel,
  pinRefusal,
  pinRefusalMessage,
} from "../lib/pinCore.ts";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const profile = read("../screens/profile/ProfileScreen.tsx");
const feed = read("../screens/feed/PublicFeedScreen.tsx");
const detail = read("../app/whisper-detail.tsx");
const card = read("../components/profile/ProfileTabBar.tsx");
const pins = read("../lib/profilePins.ts");
const core = read("../lib/pinCore.ts");
const migration = read("../../supabase/migrations/202610170001_profile_pin.sql");

const ALICE = "11111111-1111-1111-1111-111111111111";
const BOB = "22222222-2222-2222-2222-222222222222";
const NOW = Date.parse("2026-10-17T12:00:00Z");

const live = (id, author = ALICE) => ({
  id,
  author_id: author,
  expires_at: new Date(NOW + 60 * 60 * 1000).toISOString(),
});

/* ===================================================================== *
 * 1. Who may pin what                                                   *
 * ===================================================================== */

test("only your own whisper can be pinned", () => {
  assert.equal(pinRefusal(live("p1"), ALICE, NOW), null);
  assert.equal(canPinPost(live("p1"), ALICE, NOW), true);

  /* Somebody else's whisper is the case the whole feature has to get right:
     pinning it would draft a stranger's words into your profile as yours. */
  assert.equal(pinRefusal(live("p1", BOB), ALICE, NOW), "not-own");
  assert.equal(canPinPost(live("p1", BOB), ALICE, NOW), false);
  assert.match(pinRefusalMessage("not-own"), /your own whispers/);

  /* Signed out: nobody to own the pin. */
  assert.equal(pinRefusal(live("p1"), null, NOW), "not-own");
  assert.equal(pinRefusal(live("p1"), undefined, NOW), "not-own");
});

test("a whisper still sending has nothing to pin", () => {
  const sending = { ...live("pending-m0abc-zz11") };
  assert.equal(pinRefusal(sending, ALICE, NOW), "pending");
  assert.equal(canPinPost(sending, ALICE, NOW), false);
  assert.match(pinRefusalMessage("pending"), /still sending/);
  /* The prefix is spelled the same way the composer spells it. The core cannot
     import `lib/ownPosts.ts` (a bare test cannot resolve an extensionless TS
     import), so the literal is repeated — and pinned equal here, which is what
     stops the two from drifting apart. */
  const ownPosts = read("../lib/ownPosts.ts");
  assert.match(ownPosts, /if\s*\(([^)]*)\) id\.startsWith\("pending-"\),|id\.startsWith\("pending-"\)/);
  assert.match(ownPosts, /return `pending-\$/);
  assert.match(core, /const PENDING_POST_PREFIX = "pending-";/);
  assert.match(core, /if \(post\.id\.startsWith\(PENDING_POST_PREFIX\)\) return "pending";/);
  /* And the core stays loadable bare, like every other `*Core` in this app. */
  assert.ok(!/^import /m.test(core), "lib/pinCore must not import anything");
});

test("an expired whisper cannot be pinned, and an unknown deadline is not a guess", () => {
  const past = { ...live("p1"), expires_at: new Date(NOW - 1000).toISOString() };
  assert.equal(pinRefusal(past, ALICE, NOW), "expired");
  assert.match(pinRefusalMessage("expired"), /expired/);

  /* A row without a usable timestamp is left to the server — the client must
     not refuse a pin it cannot prove is dead. */
  assert.equal(pinRefusal({ id: "p1", author_id: ALICE }, ALICE, NOW), null);
  assert.equal(pinRefusal({ id: "p1", author_id: ALICE, expires_at: null }, ALICE, NOW), null);
  assert.equal(pinRefusal({ id: "p1", author_id: ALICE, expires_at: "not a date" }, ALICE, NOW), null);
});

test("the menu says X's two things, and nothing else", () => {
  assert.equal(PIN_MENU_LABEL, "Pin to profile");
  assert.equal(UNPIN_MENU_LABEL, "Unpin from profile");
  assert.equal(pinMenuLabel(false), PIN_MENU_LABEL);
  assert.equal(pinMenuLabel(true), UNPIN_MENU_LABEL);
  assert.equal(PIN_MARKER, "Pinned");
  /* The sentence under the row is where the 24-hour honesty lives. */
  assert.match(PIN_DETAIL, /as long as the whisper lasts/);
});

test("every refusal is a sentence a person can act on", () => {
  for (const reason of ["not-own", "pending", "expired"]) {
    const message = pinRefusalMessage(reason);
    assert.ok(message.length > 10, `${reason} needs a real sentence`);
    assert.ok(!/[A-Z]{2,}\d|PGRST|SQLSTATE|Error:|undefined|null/i.test(message), `${reason} leaked developer text`);
    assert.ok(message.trim().endsWith("."), `${reason} must read like a sentence`);
  }
});

/* ===================================================================== *
 * 2. Where the pinned card goes                                         *
 * ===================================================================== */

const rows = (...ids) => ids.map((id) => ({ key: id, post: { id } }));

test("the pinned whisper is first, and everything else keeps its order", () => {
  const input = rows("a", "b", "c", "d");
  const { rows: out, pinnedKey } = applyPin(input, "c");
  assert.equal(pinnedKey, "c");
  assert.deepEqual(out.map((row) => row.post.id), ["c", "a", "b", "d"]);
  assert.deepEqual(input.map((row) => row.post.id), ["a", "b", "c", "d"], "the input is not mutated");
});

test("nothing moves when there is no pin, or the pin is not on this page", () => {
  const input = rows("a", "b");
  assert.deepEqual(applyPin(input, null), { rows: input, pinnedKey: null });
  assert.deepEqual(applyPin(input, "zzz"), { rows: input, pinnedKey: null });
  /* Already first: the key still says "this is the pin", the order does not move. */
  assert.deepEqual(applyPin(input, "a"), { rows: input, pinnedKey: "a" });
  assert.deepEqual(applyPin(rows(), "a"), { rows: [], pinnedKey: null });
});

test("deleting the pinned whisper unpins it", () => {
  assert.equal(nextPinAfterDelete("c", "c"), null);
  assert.equal(nextPinAfterDelete("c", "d"), "c");
  assert.equal(nextPinAfterDelete(null, "c"), null);
  assert.equal(nextPinAfterDelete(undefined, "c"), null);
});

/* ===================================================================== *
 * 3. The profile shows it                                              *
 * ===================================================================== */

test("the profile opens with the pin, even when it is older than the loaded window", () => {
  /* The newest forty rows are what `fetchMyPosts` returns; a pin older than that
     is fetched by id, so "pinned" means pinned and not "pinned, if recent". */
  assert.match(profile, /if \(!pinnedId \|\| posts\.some\(\(post\) => post\.id === pinnedId\)\) \{/);
  assert.match(profile, /const found = await fetchPost\(pinnedId\);/);
  assert.match(profile, /const \{ rows, pinnedKey \} = applyPin\(whisperRows, pin\.postId\);/);
  /* Only the Whispers tab: Media, Replies and Saved are not an opening statement. */
  assert.match(profile, /const whisperRows: TabRow\[\] = \[/);
  assert.match(profile, /pinned=\{Boolean\(item\.pinned\)\}/);
});

test("the card wears the marker, and a pinned reply keeps its attribution", () => {
  assert.match(card, /pinned\?: boolean;/);
  /* Its own line above the attribution, so "Pinned" and "Reply to @" coexist. */
  const markerIndex = card.indexOf('{pinned ? (');
  const headerIndex = card.indexOf('{header ? (', markerIndex);
  assert.ok(markerIndex > 0 && headerIndex > markerIndex, "the pin line renders above the attribution");
  assert.match(card, /<Text style=\{styles\.pinnedText\} numberOfLines=\{1\}>Pinned<\/Text>/);
  /* A screen reader hears it first. */
  assert.match(card, /accessibilityLabel=\{\[pinned \? "Pinned" : null, header, body\]\.filter\(Boolean\)\.join\("\. "\)\}/);

  /* The profile gives a pinned reply back its "Reply to @" line, from the same
     `replyParents` map the Replies tab uses. */
  assert.match(profile, /header: row\.post\.parent_post_id \? \(parentName \? `Reply to @\$\{parentName\}` : "Reply"\) : row\.header \?\? null/);
  /* And the attribution lookup runs for the pinned row too. */
  assert.match(profile, /\.\.\.replyPosts, \.\.\.pinnedForAttribution/);
});

test("all three menus offer it, and only where the server would accept it", () => {
  /* Long-press on the profile, the feed's ⋯ sheet, and the thread's post
     options — the three places a post can be long-pressed. */
  for (const [name, source] of [["profile", profile], ["feed", feed], ["thread", detail]]) {
    assert.ok(source.includes('from "@/lib/pinCore"'), `${name} must use the shared rules`);
    assert.ok(source.includes("pinMenuLabel("), `${name} must label the entry from one place`);
  }

  /* Hidden when the deployment has no `profile_pins` — never a dead option. */
  assert.match(profile, /\{mode === "own" && pin\.available && canPinPost\(menuPost, viewerId\) \? \(/);
  assert.match(feed, /\.\.\.\(pin\.available && canPinPost\(menuPost, userId\)/);
  assert.match(detail, /\{menuPost\.author_id === userId && pin\.available && canPinPost\(menuPost, userId\) && \(/);

  /* And every refusal is spoken before the request, not after it. */
  for (const [name, source] of [["profile", profile], ["feed", feed], ["thread", detail]]) {
    assert.ok(source.includes("const refusal = pinRefusal(post, "), `${name} must refuse before it asks`);
    assert.ok(source.includes("pinRefusalMessage(refusal)"), `${name} must explain a refusal`);
  }
});

test("a server without the migration hides the feature instead of failing on tap", () => {
  assert.match(pins, /export async function loadProfilePin\(userId: string\): Promise<ProfilePin>/);
  assert.match(pins, /if \(isMissingSchema\(error\)\) \{\n      pinsAvailable = false;\n      return UNAVAILABLE;/);
  assert.match(pins, /let pinsAvailable: boolean \| null = null;/);
  /* The profile's state starts "available" and is corrected by the first read. */
  assert.match(profile, /const \[pin, setPin\] = useState<ProfilePin>\(\{ postId: null, available: true \}\)/);
  assert.match(feed, /void loadProfilePin\(userId\)\.then\(\(result\) => \{/);
  assert.match(detail, /void loadProfilePin\(userId\)\.then\(\(result\) => \{/);
  /* A failed write re-reads, so a table that vanished mid-session stops being
     offered rather than failing forever. */
  assert.match(profile, /void loadPin\(viewerId\);/);
  assert.match(feed, /void loadProfilePin\(userId\)\.then\(setPin\);/);
});

/* ===================================================================== *
 * 4. The server enforces the same rules                               *
 * ===================================================================== */

test("one pin per account, and a pin replaces rather than accumulates", () => {
  assert.match(migration, /create table if not exists public\.profile_pins \(\n  user_id uuid primary key references public\.profiles\(id\) on delete cascade,/);
  assert.match(migration, /post_id uuid not null references public\.public_feed_posts\(id\) on delete cascade,/);
  assert.match(pins, /\.upsert\(\{ user_id: userId, post_id: postId, pinned_at: new Date\(\)\.toISOString\(\) \}, \{ onConflict: "user_id" \}\)/);
});

test("nobody can pin a whisper that is not theirs", () => {
  /* The policy checks the post's author, not just the pin's owner: without the
     `exists` clause a client could pin anyone's post to its own profile. */
  assert.match(migration, /for insert with check \(\n    auth\.uid\(\) = user_id\n    and exists \(\n      select 1 from public\.public_feed_posts p\n      where p\.id = post_id and p\.author_id = auth\.uid\(\)\n    \)\n  \);/);
  /* The upsert path is an UPDATE, which needs its own `with check` or it would
     be the way around the insert policy. */
  assert.match(migration, /for update using \(auth\.uid\(\) = user_id\)\n  with check \(/);
  assert.match(migration, /for delete using \(auth\.uid\(\) = user_id\);/);
  /* Everyone can read a pin; that is what a pinned post is. */
  assert.match(migration, /for select using \(true\);/);
});

test("a pin cannot extend a whisper's life, and dies with it", () => {
  /* The expiry is copied by a trigger on insert *and* update, so a caller
     cannot send their own. */
  assert.match(migration, /create trigger profile_pin_expiry_trigger before insert or update on public\.profile_pins/);
  assert.match(migration, /new\.expires_at := post_expiry;/);
  assert.match(migration, /if post_expiry <= now\(\) then raise exception 'That whisper has expired\.'/);
  /* Deleting the whisper deletes the pin: the cascade above, plus the copy on
     screen (`nextPinAfterDelete`). */
  assert.match(profile, /postId: nextPinAfterDelete\(current\.postId, deleteTarget\.id\)/);
  assert.match(feed, /postId: nextPinAfterDelete\(current\.postId, menuPost\.id\)/);
  assert.match(detail, /postId: nextPinAfterDelete\(current\.postId, target\.id\)/);
});

test("the pin's read drops what has expired", () => {
  assert.match(pins, /\.gt\("expires_at", new Date\(\)\.toISOString\(\)\)/);
});

test("unpinning is about the post in front of you, not about clearing the account", () => {
  /* A menu's idea of "what is pinned" can be a moment old. Scoping the delete to
     both the account and the post means a stale "Unpin" on post X cannot remove
     a pin that has since moved to post Y. */
  assert.match(
    pins,
    /\.delete\(\)\n    \.eq\("user_id", userId\)\n    \.eq\("post_id", postId\);/
  );
  for (const [name, source] of [["profile", profile], ["feed", feed], ["thread", detail]]) {
    assert.ok(
      source.includes("await unpinPost(") && /unpinPost\(\w+, post\.id\)/.test(source),
      `${name} must scope the unpin to the post`
    );
  }
  /* And the label is reconciled against the server after a write, so a pin that
     moved elsewhere corrects itself rather than being believed forever. */
  assert.match(profile, /void loadProfilePin\(viewerId\)\.then\(setPin\);/);
  assert.match(feed, /void loadProfilePin\(userId\)\.then\(setPin\);/);
  assert.match(detail, /void loadProfilePin\(userId\)\.then\(setPin\);/);
});

/* ===================================================================== *
 * 5. No developer errors, ever                                          *
 * ===================================================================== */

test("nothing a user sees comes from the database", () => {
  /* Writes go through the error gate; the toast text is ours. */
  assert.match(pins, /reportError\("profile\.pin", error, SAFE_OFFLINE\);/);
  assert.match(pins, /reportError\("profile\.pin", error, SAFE_GENERIC\);/);
  assert.ok(!/showToast\((error|e)\.message/.test(profile + feed + detail), "no raw error text on screen");
  for (const source of [profile, feed, detail]) {
    assert.match(source, /showToast\("Couldn't change your pinned whisper\.", \{ variant: "error" \}\);/);
  }
  /* And nothing on this path can reach a `.message` that a database wrote. */
  assert.ok(!/pinPost\([^)]*\)\.catch\(\(e\) => showToast\(e\.message/.test(profile + feed + detail));
});

/* ------------------------------------------------------------------ */
/* Official posts are not a door to the creator                        */
/* ------------------------------------------------------------------ */

test("an official Whisper post never opens the account behind it", () => {
  /* The badge is the only identity an official post carries; the account
     behind it is a real person. Every native surface that could open an
     author now stays put on a creator post, and the thread's menu drops the
     "View author" row entirely instead of offering a disabled leak. */
  const feed = read("../screens/feed/PublicFeedScreen.tsx");
  const detail = read("../app/whisper-detail.tsx");
  for (const [name, source] of [["public feed", feed], ["whisper detail", detail]]) {
    assert.match(
      source,
      /const openAuthor = useCallback\(\(post: FeedPost\) => \{[\s\S]{0,400}?if \(isCreatorPost\(post\)\) return;/,
      `${name}: openAuthor must no-op on creator posts`
    );
  }
  assert.match(detail, /\{isCreatorPost\(menuPost\) \? null : \(/);
  assert.match(detail, /label="View author"/);
});

/* ------------------------------------------------------------------ */
/* Call logs: every settled row reaches the timeline                   */
/* ------------------------------------------------------------------ */

test("the chat timeline reads every call-log row and the session settles every end", () => {
  const conversation = read("../app/conversation.tsx");
  const session = read("../lib/calls/callSession.ts");
  /* No status filter: ringing, missed, declined, canceled, failed and
     completed rows all belong in the thread, and the row is the record —
     it must outlive the call and the app restart. */
  assert.match(
    conversation,
    /\.from\("call_logs"\)\s*\.select\("id,caller_id,callee_id,started_at,answered_at,ended_at,status,call_type"\)/
  );
  assert.doesNotMatch(conversation, /call_logs[\s\S]{0,200}?\.neq\("status"/);
  /* The teardown trilemma: connected → completed, answered-but-lost → failed,
     never-answered outgoing → canceled. Plus decline and answer reports. */
  assert.match(session, /if \(wasConnected\) this\.settleCall\("completed"\);/);
  assert.match(session, /else if \(this\.answered\) this\.settleCall\("failed"\);/);
  assert.match(session, /else if \(this\.state\.direction === "outgoing"\) this\.settleCall\("canceled"\);/);
  assert.match(session, /this\.reportOutcome\("declined"\);/);
});
