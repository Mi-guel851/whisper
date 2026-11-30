import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  EDIT_MAX_LENGTH,
  EDIT_WINDOW_MS,
  canEditPost,
  editSecondsLeft,
  isOrdinaryFeedPhoto,
} from "../lib/feedRules.ts";

const source = (relative) => readFileSync(new URL(`../${relative}`, import.meta.url), "utf8");

const post = (overrides = {}) => ({
  id: "11111111-2222-3333-4444-555555555555",
  author_id: "author",
  body: "hello",
  created_at: new Date().toISOString(),
  ...overrides,
});

test("the edit window is ten minutes and is measured from posting", () => {
  assert.equal(EDIT_WINDOW_MS, 10 * 60 * 1000);

  const now = Date.UTC(2026, 8, 28, 12, 0, 0);
  const at = (ms) => new Date(now - ms).toISOString();

  assert.equal(canEditPost(post({ created_at: at(0) }), "author", now), true);
  assert.equal(canEditPost(post({ created_at: at(9 * 60 * 1000) }), "author", now), true);
  assert.equal(canEditPost(post({ created_at: at(EDIT_WINDOW_MS) }), "author", now), true);
  assert.equal(canEditPost(post({ created_at: at(EDIT_WINDOW_MS + 1) }), "author", now), false);
  assert.equal(canEditPost(post({ created_at: at(3 * 60 * 60 * 1000) }), "author", now), false);
});

test("only the author, only a real row, only inside the window", () => {
  const now = Date.now();
  assert.equal(canEditPost(post(), "someone-else", now), false);
  assert.equal(canEditPost(post(), null, now), false);
  /* An optimistic or refused row has no server id, so there is nothing to edit. */
  assert.equal(canEditPost(post({ id: "pending-m5x2-a91" }), "author", now), false);
  assert.equal(canEditPost(post({ send_state: "failed" }), "author", now), false);
  /* A row with an unparseable timestamp must never read as editable. */
  assert.equal(canEditPost(post({ created_at: "not a date" }), "author", now), false);
});

test("the countdown never goes negative and closes exactly with the window", () => {
  const now = Date.UTC(2026, 8, 28, 12, 0, 0);
  const at = (ms) => new Date(now - ms).toISOString();

  assert.equal(editSecondsLeft(post({ created_at: at(0) }), now), 600);
  assert.equal(editSecondsLeft(post({ created_at: at(30 * 1000) }), now), 570);
  assert.equal(editSecondsLeft(post({ created_at: at(EDIT_WINDOW_MS) }), now), 0);
  assert.equal(editSecondsLeft(post({ created_at: at(60 * 60 * 1000) }), now), 0);
});

test("a photo is ordinary only when the server says so — never by omission", () => {
  /* The three states that must NOT read as ordinary: a view-once photo, a row
     from a deployment without the migration, and a post with no photo. */
  assert.equal(isOrdinaryFeedPhoto(post({ has_image: true, photo_view_once: true })), false);
  assert.equal(isOrdinaryFeedPhoto(post({ has_image: true })), false);
  assert.equal(isOrdinaryFeedPhoto(post({ has_image: true, photo_view_once: null })), false);
  assert.equal(isOrdinaryFeedPhoto(post({ photo_view_once: false })), false);
  assert.equal(isOrdinaryFeedPhoto(post({})), false);

  assert.equal(isOrdinaryFeedPhoto(post({ has_image: true, photo_view_once: false })), true);
});

test("editing writes through the server's function, never a client UPDATE", () => {
  const capabilities = source("lib/feedCapabilities.ts");
  assert.match(capabilities, /\/api\/feed\/edit/);
  const route = source("../app/api/feed/edit/route.ts");
  assert.match(route, /asUser\.rpc\("edit_own_feed_post"/);
  assert.ok(route.indexOf("await moderatePublicContent(") < route.indexOf('asUser.rpc("edit_own_feed_post"'));
  assert.doesNotMatch(capabilities, /\.update\(/);
  assert.doesNotMatch(capabilities, /from\("public_feed_posts"\)/);

  /* The migration that must exist for it to answer — the real one, in the
     repository's migrations directory, not a copy in a document. */
  const migration = source("../supabase/migrations/202609280001_feed_photo_mode_and_edit.sql");
  assert.match(migration, /create or replace function public\.edit_own_feed_post/);
  assert.match(migration, /interval '10 minutes'/);
  assert.match(migration, /v_post\.author_id <> v_uid/);
  /* THE UPDATE IS QUALIFIED. The function's `returns table (id, body,
     edited_at)` declares OUT parameters that shadow the table's own columns, so
     an unqualified `where id = p_post_id` raises "column reference id is
     ambiguous" — and every edit fails at runtime, which is what happened until
     `tests/sql/feed-photo-mode.check.mjs` ran the file against a real database. */
  assert.match(migration, /update public\.public_feed_posts as target[\s\S]*?where target\.id = p_post_id/);
  assert.doesNotMatch(migration, /\n\s*where id = p_post_id/);
  assert.match(migration, /add column if not exists is_view_once boolean not null default true/);
  assert.match(migration, /add column if not exists edited_at timestamptz/);
  /* Every reader hands back the mode, and none of them hands back a path. */
  assert.equal(migration.match(/photo_view_once boolean/g)?.length, 3);
  /* THE FLAG'S DIRECTION. `photo_view_once` is `is_view_once` projected straight
     through — true is one look, false is an ordinary photo, the same reading
     `isOrdinaryFeedPhoto` above applies. It was negated once, which turned every
     author's choice into its opposite on both clients; this pins the expression
     that the readers and the clients now agree on. */
  assert.match(migration, /\(r\.image_path is not null and r\.is_view_once\) as photo_view_once/);
  assert.doesNotMatch(migration, /not r\.is_view_once\) as photo_view_once/);
  assert.doesNotMatch(migration, /as photo_url/);
});

test("the feed menu offers Edit only to the author, inside the window", () => {
  const feed = source("screens/feed/PublicFeedScreen.tsx");
  assert.match(feed, /canEditPost\(menuPost, userId\)/);
  assert.match(feed, /key: "edit"/);
  /* The label carries the time left, so a dead window is never offered. */
  assert.match(feed, /Edit · \$\{formatEditWindow\(editSecondsLeft\(menuPost\)\)\} left/);
  assert.match(feed, /const result = await editFeedPost\(editPost, editDraft\)/);
});

test("the composer defaults to an ordinary photo, and only offers the choice when the server can store it", () => {
  const composer = source("app/create-whisper.tsx");
  /* Default is normal, not view-once. */
  assert.match(composer, /const \[viewOncePhoto, setViewOncePhoto\] = useState\(false\)/);
  /* Both kinds named, in that order, with ordinary pre-selected. */
  assert.match(composer, /label: "Normal"/);
  assert.match(composer, /label: "View once"/);
  assert.ok(composer.indexOf('label: "Normal"') < composer.indexOf('label: "View once"'));
  /* The chips exist only once the deployment has answered that it can store the
     choice — asked of the server, not of the build — and they sit inside the
     attachment block, under the sentence that says what the reader will get. */
  assert.match(composer, /\{image \? \(/);
  /* The mode chips show only for a single photo: a multi-photo post is always
     an ordinary gallery, so the choice is hidden once extras are attached. */
  assert.match(composer, /\{photoModeAnswered && photoModeOffered && additionalImages\.length === 0 \? \(/);
  assert.ok(
    composer.indexOf('"Everyone can see it, like any other photo."') <
      composer.indexOf("photoModeAnswered && photoModeOffered"),
    "the note comes before the choice it describes"
  );
  /* A reply can carry a photo too, and the choice goes with it: hiding it there
     would not spare the author a decision, only hide that one was made. */
  assert.doesNotMatch(composer, /\{image && !isReply \? \(/);
  /* And the request omits the field entirely until it has. */
  assert.match(
    composer,
    /isViewOnce: photoModeOffered \? \(additionalImages\.length > 0 \? false : viewOncePhoto\) : undefined/
  );
  assert.match(
    composer,
    /photo_view_once: imagePaths\.length > 1 \? false : photoModeOffered \? payload\.isViewOnce === true : undefined/
  );
  /* While it is still answering, the composer says so rather than showing a
     control whose value might be thrown away. */
  assert.match(composer, /Checking how this photo will be shared/);
  /* No storage path is ever put on a row. */
  assert.doesNotMatch(composer, /photo_url/);
});

test("the photo-mode capability is asked of the server, memoised, and failed closed", () => {
  const capabilities = source("lib/feedCapabilities.ts");

  /* The probe is the reader itself, asking for the one column only the
     migration makes it return — so one answer covers storing AND rendering. */
  assert.match(capabilities, /export async function photoModeSupported\(\): Promise<boolean> \{/);
  assert.match(capabilities, /\.rpc\("public_feed_page", \{[\s\S]*?p_limit: 1/);
  assert.match(capabilities, /\.select\("photo_view_once"\)/);
  /* One answer per process, and concurrent callers share one request. */
  assert.match(capabilities, /if \(photoModeInFlight\) return photoModeInFlight;/);
  assert.match(capabilities, /photoModeSupport = !error;/);
  /* A failure means "no choice", never a guess: offering the control on a server
     that would discard the value is how an author posts a private photo
     believing it is public. */
  assert.match(capabilities, /catch \(error\) \{[\s\S]*?photoModeSupport = false;/);

  /* The build-time flag survives only as an override. */
  const rules = source("lib/feedRules.ts");
  assert.match(rules, /EXPO_PUBLIC_FEED_PHOTO_MODE === "1"/);
  assert.match(rules, /EXPO_PUBLIC_FEED_PHOTO_MODE === "0"/);
  assert.match(capabilities, /PHOTO_MODE_FORCED_ON\s*\n?\s*\? true/);
});

test("the composer shows the two kinds of photo as two named choices, not a switch", () => {
  const composer = source("app/create-whisper.tsx");
  /* The options are named constants rather than inline JSX, so the order and the
     labels are stated once. `label: "Normal"` first, `false` — the default. */
  const options = composer.slice(composer.indexOf("const PHOTO_MODE_OPTIONS"), composer.indexOf("] as const;", composer.indexOf("const PHOTO_MODE_OPTIONS")));
  assert.match(options, /\{ key: "normal", label: "Normal", hint: "Everyone can see it", value: false \}/);
  assert.match(options, /\{ key: "once", label: "View once", hint: "One look each, then gone", value: true \}/);
  /* Announced as a radio, and as the selected one when it is. */
  assert.match(composer, /accessibilityRole="radio"/);
  assert.match(composer, /accessibilityState=\{\{ selected: active \}\}/);
});

test("an ordinary photo is rendered plainly; a view-once photo keeps its lock", () => {
  const card = source("components/feed/FeedCard.tsx");
  /* The address is derived from the post id, never carried on the row: a client
     that waited for a returned path would draw a normal photo as a locked plate
     the moment the row is reconciled. */
  /* A row still in its own send inherits the local file it is uploading and
     only falls back to the derived public address once it is settled. */
  assert.match(card, /ordinaryUri=\{isOrdinaryFeedPhoto\(post\) \? \(post\.send_state && post\.image_url \? post\.image_url : publicFeedPhotoUrl\(post\.id\)\) : null\}/);
  assert.match(source("lib/feed.ts"), /export function publicFeedPhotoUrl\(postId: string, photoIndex = 0, variant\?: "feed" \| "grid"\): string \{/);

  const whisper = source("components/feed/PhotoWhisper.tsx");
  /* The ordinary branch returns before the lock overlay and the claim state. */
  const ordinary = whisper.indexOf("if (isOrdinary)");
  assert.ok(ordinary > -1);
  assert.ok(ordinary < whisper.indexOf("accessibilityRole={(state === \"locked\" || authorCanOpen) && onOpen ? \"button\" : \"image\"}"));
  assert.match(whisper, /const isOrdinary = Boolean\(ordinaryUri\)/);

  /* The share sheet now hands out only text and the post permalink; neither
     ordinary photos nor restricted view-once bytes leave through sharing. */
  const feed = source("screens/feed/PublicFeedScreen.tsx");
  const share = source("components/feed/FeedShareSheet.tsx");
  assert.match(feed, /<FeedShareSheet/);
  assert.match(share, /apiBase\(\)\}\/post\/\$\{encodeURIComponent\(shown\.id\)\}/);
  assert.doesNotMatch(share, /image_path|photo_url|publicFeedPhotoUrl/);
});

test("a reply is published optimistically into its thread, never onto the timeline", () => {
  const feed = source("screens/feed/PublicFeedScreen.tsx");
  const reply = feed.slice(feed.indexOf("const publishReply = useCallback("), feed.indexOf("const retryThreadPost = useCallback("));

  /* The composer closes on the tap: no await in front of the reset. */
  const send = feed.slice(feed.indexOf("const sendReply = useCallback("), feed.indexOf("const retryThreadPost = useCallback("));
  assert.match(send, /setReplyDraft\(""\)/);
  assert.match(send, /setReplyTo\(null\)/);
  assert.doesNotMatch(send, /await /);

  /* The temporary row lands in the thread, marked sending. */
  assert.match(reply + send, /send_state: "sending"/);
  /* A refusal keeps the words, marked, with a Retry registered. */
  assert.match(reply, /send_state: "failed"/);
  assert.match(send, /registerPostRetry\(tempId, \(\) => \{/);
  /* The post bus can carry reply state, but its timeline subscriber must
     reject every row with a parent so replies stay in their thread. */
  assert.match(send, /emitOwnPostEvent\(\{ kind: "optimistic", post: row \}\)/);
  assert.match(feed, /if \(event\.post\.parent_post_id\) return;/);
  assert.match(reply, /kind: "confirmed", tempId, post: confirmed/);
});

test("the offline caches follow an edit and the timeline, not just the first load", () => {
  const feed = source("screens/feed/PublicFeedScreen.tsx");

  /* A save rewrites the row on screen *and* the thread copy already on disk, so
     an offline reopen of that thread shows the corrected text. */
  assert.match(feed, /writeCache\(cacheKey\("thread", editPost\.id\), \{/);
  assert.match(feed, /root: \{ \.\.\.saved\.data\.root, body: result\.body \}/);

  /* And the feed's own page is written through after any change, debounced, and
     never from an empty timeline. */
  const persist = feed.slice(feed.indexOf("THE CACHE FOLLOWS THE TIMELINE"));
  assert.match(persist, /if \(postsQueryKey !== feedCacheKey \|\| historyRows\.length === 0\) return;/);
  assert.match(persist, /writeFeedHistory\(feedCacheKey, historyOwner, historyRows, historyAt\)/);
  assert.match(persist, /clearTimeout\(timer\)/);
});

test("the edit window is documented where a deployer will look for it", () => {
  const env = source(".env.example");
  assert.match(env, /EXPO_PUBLIC_FEED_PHOTO_MODE=/);
  /* The migration's home is named from where the code decides the capability. */
  const rules = source("lib/feedRules.ts") + source("lib/feedCapabilities.ts");
  assert.match(rules, /FEED-PHOTO-MODE-AND-EDIT\.md/);
  assert.equal(/\.update\(/.test(source("lib/feedCapabilities.ts")), false);
});

test("the editor caps the body at the server's own limit", () => {
  assert.equal(EDIT_MAX_LENGTH, 600);
  const feed = source("screens/feed/PublicFeedScreen.tsx");
  assert.match(feed, /maxLength=\{EDIT_MAX_LENGTH\}/);
});
