import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("the privacy highlight shows once at the start of a chat, not pinned over the thread", () => {
  const screen = read("../app/conversation.tsx");
  const notice = read("../components/chat/ChatPrivacyNotice.tsx");
  const listAt = screen.indexOf("<FlatList");
  assert.ok(listAt > 0);
  assert.doesNotMatch(screen.slice(0, listAt), /fixed above the thread/);
  assert.match(screen, /const brandNewChat = atThreadStart && newestFirstRows\.length === 0/);
  assert.match(screen, /\{brandNewChat \? \([\s\S]*?<ChatPrivacyNotice recipientName=\{name\} \/>/);
  const footer = screen.slice(screen.indexOf("ListFooterComponent={"));
  assert.match(footer, /atThreadStart && !brandNewChat \? \([\s\S]*?<ChatPrivacyNotice recipientName=\{name\} \/>/);
  assert.match(notice, /Private conversation/);
  /* The sheet says what is true and stays positive: chats live on our servers
     under access control. It must never disclaim E2EE ("does not currently
     provide...") and must never claim it either. Comments explain the history;
     only the rendered copy is asserted on. */
  const copy = notice.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");
  assert.match(copy, /stored securely on Whisper&apos;s servers and on this device/);
  assert.doesNotMatch(copy, /does not currently provide/);
  assert.doesNotMatch(copy, /end-to-end/i);
  assert.doesNotMatch(copy, /Not even Whisper/);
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
  assert.match(burst, /anchor\.measureInWindow\(/);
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
