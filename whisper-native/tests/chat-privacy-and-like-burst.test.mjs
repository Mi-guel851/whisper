import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("every native chat shows the gold encryption bar and the learn-more sheet", () => {
  const screen = read("../app/conversation.tsx");
  const notice = read("../components/chat/ChatPrivacyNotice.tsx");
  assert.match(screen, /<ChatPrivacyNotice recipientName=\{name\} \/>/);
  assert.match(notice, /End-to-end encrypted/);
  assert.match(notice, /Tap to learn more/);
  assert.match(notice, /#FFD700/);
  assert.match(notice, /#1a1a1a/);
  assert.match(notice, />Got it</);
  assert.match(notice, /Learn More/);
  assert.match(notice, /slug: "privacy"/);
  assert.match(notice, /recipientName\?\.trim\(\) \|\| "this person"/);
  assert.match(notice, /lock-closed-outline/);
});

test("the like fountain is measured from the icon, and a 0×0 host cannot place it", () => {
  const burst = read("../components/feed/LikeBurst.tsx");
  assert.match(burst, /anchor\.measureLayout\(/);
  assert.match(burst, /hw < 1 \|\| hh < 1/);
  assert.match(burst, /LIKE_BURST_HEARTS/);
  assert.match(burst, /sample\(t, y \* 0\.06, y \* 0\.38, y\)/);
});

test("liking does not scale the post or shuffle its count", () => {
  for (const file of ["../components/feed/FeedCard.tsx", "../components/home/AppHomePostCard.tsx"]) {
    const source = read(file);
    assert.doesNotMatch(source, /heartScale/, file);
    assert.doesNotMatch(source, /withSpring\(1, SPRINGS\.bouncy\)/, file);
    assert.match(source, /fontVariant: \["tabular-nums"\]/, file);
    assert.match(source, /<LikeBurst active=\{liked\} \/>/, file);
  }
  const profile = read("../components/profile/ProfileTabBar.tsx");
  assert.match(profile, /Actions sit outside the press scale/);
  assert.match(profile, /fontVariant: \["tabular-nums"\]/);
});
