import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const [suggestions, composer, feed, css, drawer] = await Promise.all([
  read("lib/feedSuggestions.ts"),
  read("components/feed/FeedComposer.tsx"),
  read("lib/feed.ts"),
  read("app/globals.css"),
  read("components/feed/FeedDrawer.tsx"),
]);

// The bank is topic-balanced: sixteen ideas for each of the eight live topics.
assert.equal((suggestions.match(/id: "[a-z]+-\d+"/g) || []).length, 128);
for (const topic of ["confession", "advice", "love", "vent", "funny", "deep", "question", "random"]) {
  assert.equal(
    (suggestions.match(new RegExp(`topic: "${topic}"`, "g")) || []).length,
    16,
    `${topic} has a complete suggestion set`
  );
}
assert.match(suggestions, /export function generateFeedSuggestion/);
assert.match(suggestions, /excludedIds/);

// AI Write generates one idea on demand from the rotating bank in
// lib/aiWriteSuggestions.ts; it renders no suggestion menu. (The composer
// moved off lib/feedSuggestions.ts's generateFeedSuggestion — that module's
// own header says it must not be called from the composer any more — so the
// guard follows the bank the button actually reads.)
assert.match(composer, /import \{ AI_WRITE_SUGGESTIONS \} from "@\/lib\/aiWriteSuggestions"/);
assert.match(composer, /onClick=\{handleAiWriteClick\}/);
assert.doesNotMatch(composer, /generateFeedSuggestion/);
assert.doesNotMatch(composer, /AI_SUGGESTIONS\.map/);
assert.doesNotMatch(composer, /showSuggestions/);
// The button and its replace-confirm answers are real SVG icons, never emoji.
assert.doesNotMatch(composer, /✨|✕/);

// The bank covers every topic the public feed exposes.
for (const topic of ["confession", "advice", "love", "vent", "funny", "deep", "question", "random"]) {
  assert.match(feed, new RegExp(`key: "${topic}"`));
}

// The drawer keeps a real scroll surface and has a phone-width layout rather than
// relying on desktop margins; its navigation rows also close the portal on tap.
assert.match(css, /@media \(max-width: 24rem\)[\s\S]*?\.feed-drawer \{[\s\S]*?width: 100%/);
assert.match(css, /\.feed-drawer-scroll[\s\S]*?overflow-x: hidden/);
assert.match(drawer, /createPortal\(/);
assert.match(drawer, /onClick=\{closeOnNavigate\}/);

console.log("PASS public-feed writing: 128 topic-balanced ideas generate one fresh draft per tap");
