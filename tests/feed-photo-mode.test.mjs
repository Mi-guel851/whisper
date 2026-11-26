/**
 * GUARDS FOR THE PUBLIC FEED'S PHOTO MODE.
 *
 * The feature is small and easy to get backwards, and it was: the readers in
 * `202609280001_feed_photo_mode_and_edit.sql` negated `is_view_once`, so every
 * ordinary photo rendered as a one-look whisper and every whisper rendered as an
 * ordinary photo. Both clients agreed with each other and with the migration's own
 * documentation; only the SQL disagreed. So these guards are about the direction
 * of one flag, on every surface that reads it:
 *
 *   1. `isOrdinaryPhoto` asks for exactly `false` — a view-once row, a row from a
 *      database without the migration, and a post with no photo are all "not
 *      ordinary";
 *   2. the three readers project `is_view_once` straight through, never negated;
 *   3. `/api/coins/feed-post` hands the created row back as `photo_view_once`
 *      (the name every client and every reader uses) and never selects the raw
 *      column, which does not exist before the migration;
 *   4. the real `FeedPostCard`, rendered, draws the public photo for `false`, the
 *      locked chip for `true`, and the chip for a row that does not say;
 *   5. the composer defaults to Normal, offers the choice only when the
 *      deployment has answered that it can store it, and never sends a mode the
 *      server would discard.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const require = createRequire(import.meta.url);
const Module = require("node:module");
const root = fileURLToPath(new URL("../", import.meta.url));
const resolve = Module._resolveFilename;
Module._resolveFilename = function (id, ...args) {
  return resolve.call(this, id.startsWith("@/") ? path.join(root, id.slice(2)) : id, ...args);
};
for (const ext of [".ts", ".tsx"]) {
  Module._extensions[ext] = (module, filename) => {
    const { outputText } = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    });
    module._compile(outputText, filename);
  };
}

const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const { isOrdinaryPhoto, ordinaryPhotoUrl } = require("../lib/feedPhotoMode.ts");
const FeedPostCard = require("../components/feed/FeedPostCard.tsx").default;

const migration = read("supabase/migrations/202609280001_feed_photo_mode_and_edit.sql");
const feedPostRoute = read("app/api/coins/feed-post/route.ts");
const composer = read("components/feed/FeedComposer.tsx");
const modeModule = read("lib/feedPhotoMode.ts");
const viewer = read("components/feed/FeedPhotoViewer.tsx");
const feedPage = read("app/public-feed/FeedClient.tsx");
const savedPosts = read("app/saved-posts/page.tsx");

/* ---------------------------------------------------------------------------
 * 1. Ordinary means exactly `false`
 * ------------------------------------------------------------------------ */

const photo = (extra) => ({ has_image: true, ...extra });

assert.equal(isOrdinaryPhoto(photo({ photo_view_once: false })), true, "a normal photo is ordinary");
assert.equal(isOrdinaryPhoto(photo({ photo_view_once: true })), false, "a whisper is not ordinary");
/* The three states that must never read as ordinary. `undefined` is a database
   that has not run the migration: every photo there is still a whisper, and
   treating "the server did not say" as "public" would publish a secret. */
assert.equal(isOrdinaryPhoto(photo({ photo_view_once: null })), false);
assert.equal(isOrdinaryPhoto(photo({ photo_view_once: undefined })), false);
assert.equal(isOrdinaryPhoto(photo({})), false, "a row that does not mention the mode stays a whisper");
assert.equal(isOrdinaryPhoto({ photo_view_once: false }), false, "no photo, nothing to be ordinary about");

assert.equal(ordinaryPhotoUrl("p1"), "/api/feed/photo?post=p1");
assert.equal(ordinaryPhotoUrl("a/b c"), "/api/feed/photo?post=a%2Fb%20c", "the id is the only thing addressed");

/* ---------------------------------------------------------------------------
 * 2. The readers project the column; they never negate it
 * ------------------------------------------------------------------------ */

for (const alias of ["r", "b", "p"]) {
  assert.match(
    migration,
    new RegExp(`\\(${alias}\\.image_path is not null and ${alias}\\.is_view_once\\) as photo_view_once`),
    `${alias}: photo_view_once is is_view_once, straight through`
  );
}
assert.doesNotMatch(
  migration,
  /not [a-z]\.is_view_once\) as photo_view_once/,
  "the inverted projection that shipped once must not come back"
);
assert.equal(migration.match(/photo_view_once boolean/g)?.length, 3, "all three readers return the mode");
assert.match(migration, /add column if not exists is_view_once boolean not null default true/);
/* Re-running the file is the repair for a deployment that applied the earlier
   revision — every statement in it is idempotent, and the header says so. */
assert.match(migration, /IF AN EARLIER REVISION OF THIS FILE WAS ALREADY APPLIED: re-run this one/);

/* ---------------------------------------------------------------------------
 * 3. The route answers in the clients' language
 * ------------------------------------------------------------------------ */

assert.match(
  feedPostRoute,
  /\.\.\.\(imagePath \? \{ photo_view_once: wantsViewOnce \?\? true \} : \{\}\)/,
  "a created photo reports its mode as photo_view_once"
);
assert.doesNotMatch(
  feedPostRoute,
  /RETURN_COLUMNS[^\n]*is_view_once/,
  "the raw column is never selected — it does not exist before the migration"
);
assert.doesNotMatch(
  feedPostRoute,
  /select[^\n]*is_view_once/,
  "no return list names the column"
);
/* The author's own post must not flip to a locked chip after the reconcile. */
assert.match(
  feedPostRoute,
  /body\?\.isViewOnce === true \? true : body\?\.isViewOnce === false \? false : null/,
  "the three states — one look, ordinary, unstated — are told apart"
);

/* ---------------------------------------------------------------------------
 * 4. The card, rendered
 * ------------------------------------------------------------------------ */

const noop = () => {};
const controller = {
  myId: "viewer",
  replyCost: 0,
  reducedMotion: true,
  expanded: {},
  replyOpen: {},
  likeCount: {},
  liked: {},
  repostCount: {},
  reposted: {},
  savedIds: new Set(),
  quotes: {},
  translateNonce: {},
  replyText: {},
  replySending: {},
  replyAnonymous: {},
  threadLoading: {},
  pollCounts: {},
  pollChoice: {},
  pollPending: {},
  imageState: {},
  friendStates: {},
  onToggleLike: noop,
  onToggleRepost: noop,
  onOpenRepost: noop,
  onOpenAnalytics: noop,
  onQuote: noop,
  onToggleSave: noop,
  onToggleReplyBox: noop,
  onReplyTextChange: noop,
  onToggleReplyIdentity: noop,
  onRequestSend: noop,
  onToggleThread: noop,
  onRequestDelete: noop,
  onShare: noop,
  onVote: noop,
  onOpenImage: noop,
  onOpenOrdinaryPhoto: noop,
  onOpenMenu: noop,
};

const row = (extra) => ({
  id: "p1",
  author_id: "author-9",
  body: "Text",
  created_at: "2026-09-10T08:00:00Z",
  expires_at: "2026-09-11T08:00:00Z",
  whisper_link: "/u/fonzie",
  has_image: true,
  image_preview: "data:image/jpeg;base64,AAAA",
  children: [],
  ...extra,
});
const render = (node) => renderToStaticMarkup(React.createElement(FeedPostCard, { node, depth: 0, controller }));

const ordinary = render(row({ photo_view_once: false }));
/* The PUBLIC address, through the bounded `feed` rendition (2026-11-18): the
   timeline asks for a ~960×640 WebP rather than the original, and the full-size
   bytes are only requested when the viewer opens. */
assert.match(ordinary, /src="\/api\/feed\/photo\?post=p1&amp;variant=feed"/, "a normal photo is drawn from its public address, at feed size");
assert.doesNotMatch(ordinary, /View-once photo/, "and is not labelled a whisper");

const whisper = render(row({ photo_view_once: true }));
assert.match(whisper, /View-once photo/, "a whisper keeps the chip");
assert.doesNotMatch(whisper, /\/api\/feed\/photo\?post=p1/, "and is never given the public address");

const preMigration = render(row({}));
assert.match(preMigration, /View-once photo/, "a row with no mode stays a whisper, by omission too");

/* ---------------------------------------------------------------------------
 * 5. The composer: Normal by default, and the choice only when it can be stored
 * ------------------------------------------------------------------------ */

assert.match(
  composer,
  /const \[viewOncePhoto, setViewOncePhoto\] = useState\(false\)/,
  "Normal is the default"
);
/* The default is re-stated after a post: a choice belongs to the post it was made
   for, and carrying "view once" into the next photo is how a default stops being
   one. */
const resetAfterPost = composer.slice(composer.indexOf("if (posted) {"), composer.indexOf("if (posted) {") + 400);
assert.match(resetAfterPost, /setViewOncePhoto\(false\)/, "and the next photo starts normal again");

assert.match(
  composer,
  /\.\.\.\(photoModeOffered \? \{ isViewOnce: images\.length > 1 \? false : viewOncePhoto \} : \{\}\)/,
  "the request carries the choice only when the deployment said it can store it"
);
/* A gallery is ordinary by definition: with more than one photo the composer
   sends `false` whatever the radio says — the same rule /api/coins/feed-post
   applies to a body that arrives without a mode. */
assert.match(
  composer,
  /isViewOnce: images\.length > 1 \? false : viewOncePhoto/,
  "a multi-photo post is never sent as a view-once whisper"
);
assert.match(
  composer,
  /\{photoModeOffered && images\.length === 1 && \(/,
  "and the two-kind control is offered on that condition, for a single photo"
);

/* The two named kinds, ordinary first and pre-selected. */
const radioGroup = composer.slice(composer.indexOf("feed-composer-photomode\""), composer.indexOf("</div>", composer.indexOf("View once")));
assert.match(radioGroup, /aria-checked=\{!viewOncePhoto\}/, "Normal is the checked option");
assert.ok(radioGroup.indexOf("Normal") < radioGroup.indexOf("View once"), "and is listed first");
assert.match(composer, /Everyone can see it, like any other photo\./, "the ordinary choice says what a reader gets");

/* The capability question — asked of the server, memoised, and failed closed. */
assert.match(modeModule, /feedPhotoModeSupported\(\): Promise<boolean>/);
assert.match(modeModule, /\.rpc\("public_feed_page", \{[^}]*p_limit: 1/, "the probe is the reader itself");
assert.match(modeModule, /\.select\("photo_view_once"\)/, "asking for the column only the migration returns");
assert.match(modeModule, /cachedSupport = !error;/, "an answered probe is remembered");
assert.match(modeModule, /catch \{\n\s*cachedSupport = false;/, "and a failure means no choice, never a guess");
assert.match(modeModule, /NEXT_PUBLIC_FEED_PHOTO_MODE === "1"/, "the force-on override");
assert.match(modeModule, /NEXT_PUBLIC_FEED_PHOTO_MODE === "0"/, "the force-off override");
assert.match(composer, /feedPhotoModeSupported\(\)\.then/, "the composer asks on mount");
assert.match(composer, /Checking how this photo will be shared/, "and says so while it waits");

/* ---------------------------------------------------------------------------
 * 6. The viewer's sentence is about the photo it is showing
 * ------------------------------------------------------------------------ */

assert.match(viewer, /viewOnce = true/, "the whisper sentence is the default");
assert.match(
  viewer,
  /\{viewOnce && \(\s*<p className="feed-photo-spent-note">/,
  "and is only said when a look was actually spent"
);
/* The address now carries the gallery index — `index` is 0 for a single photo,
   which is the same URL this guard has always pinned. */
assert.match(feedPage, /setPhotoViewOnce\(false\);\s*setPhotoUrl\(ordinaryPhotoUrl\(postId, index\)\)/, "the feed marks an ordinary photo");
/* The gallery props sit between the two, so the pair is matched across
   whitespace rather than as one line. */
assert.match(feedPage, /<FeedPhotoViewer\s+src=\{photoUrl\}\s+viewOnce=\{photoViewOnce\}/, "and passes the mode through");
assert.match(savedPosts, /setPhotoViewOnce\(false\)/, "saved posts do the same");

/* Whatever the photo is, the storage key itself never reaches a client. */
assert.match(feedPage, /delete copy\.image_path/, "the feed strips image_path before keeping a row");

/* ---------------------------------------------------------------------------
 * 7. The native app answers the same question the same way
 *
 * Both clients have to agree about which photos are ordinary and about whether
 * this server can store the choice at all: a native build that asked a different
 * question, or read the answer differently, would show the choice on a server
 * that discards it — or hide it on one that honours it.
 * ------------------------------------------------------------------------ */

const nativeCapabilities = read("whisper-native/lib/feedCapabilities.ts");
const nativeRules = read("whisper-native/lib/feedRules.ts");
const nativeComposer = read("whisper-native/app/create-whisper.tsx");

for (const [name, side] of [
  ["web", modeModule],
  /* The native rule itself lives in feedRules.ts and the probe in
     feedCapabilities.ts; between them they are the native answer to the same
     question. */
  ["native", nativeRules + nativeCapabilities],
]) {
  assert.match(side, /\.rpc\("public_feed_page", \{[\s\S]*?p_sort: "new"/, `${name}: the probe is the reader`);
  assert.match(side, /\.select\("photo_view_once"\)/, `${name}: asking for the migration's column`);
  assert.match(
    side,
    new RegExp(`has_image === true && [a-z]+\\.photo_view_once === false`),
    `${name}: ordinary means exactly the server's false`
  );
  assert.match(side, /catch[\s\S]{0,400}?[Ss]upport = false;/, `${name}: a failed probe means no choice`);
}

/* The native flag is an override too — it no longer has to be set at build time
   for a deployment that has applied the migration. */
assert.match(nativeRules, /EXPO_PUBLIC_FEED_PHOTO_MODE === "1"/);
assert.match(nativeRules, /EXPO_PUBLIC_FEED_PHOTO_MODE === "0"/);
assert.match(nativeComposer, /photoModeKnown\(\) !== null/, "and the answer is not re-asked");
assert.match(
  nativeComposer,
  /isViewOnce: photoModeOffered \? \(additionalImages\.length > 0 \? false : viewOncePhoto\) : undefined/,
  "native omits the mode until the server has answered, exactly as the web does"
);
/* The same gallery rule on the native side: extra photos force ordinary, so a
   multi-photo post cannot be published as a look-once whisper. */
assert.match(
  nativeComposer,
  /additionalImages\.length > 0 \? false : viewOncePhoto/,
  "a native multi-photo post is never sent as a view-once whisper"
);
assert.match(nativeComposer, /const \[viewOncePhoto, setViewOncePhoto\] = useState\(false\)/, "native defaults to Normal");
assert.ok(
  nativeComposer.indexOf('label: "Normal"') < nativeComposer.indexOf('label: "View once"'),
  "native lists Normal first, as the web does"
);

console.log(
  "PASS feed photo mode: ordinary only on the server's false, readers un-inverted, the created row answering in photo_view_once, and Normal the offered default"
);
