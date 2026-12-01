import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ABUSE_LIMITS,
  NEW_ACCOUNT_HOURS,
  abuseMessage,
  analyzeFeedDraft,
  draftFingerprint,
  draftSimilarity,
} from "../shared/feedAbusePolicy.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const codes = (verdict) => [...verdict.rejections, ...verdict.reviews].map((violation) => violation.code);

test("ordinary posts are allowed — no false positives on how people actually write", () => {
  const posts = [
    "gm",
    "This is the story of how I moved to Lagos with ₦3,000 and a borrowed laptop.",
    "I’ve been thinking about this for a while: rest is not a reward, it’s a requirement.",
    "1. Wake up\n2. Drink water\n3. Do the thing",
    "Buy bread, eggs, tomatoes, pepper — market list ✅",
    "Bàbá mi ní ìtàn tí ó dùn gan-an, ẹ jẹ́ kí n sọ fún yín.",
    "أنا سعيد بهذا اليوم الجميل مع أصدقائي",
    "Read this when you have a minute https://example.com/story — it changed how I think about work.",
    "#Lagos #Tech #Design some thoughts on building in public",
    "@tunde thanks for the intro, it helped a lot",
    "a".repeat(6),
    "HI",
  ];
  for (const body of posts) {
    const verdict = analyzeFeedDraft(body, { kind: "post" });
    assert.equal(verdict.verdict, "allow", `expected allow: ${body.slice(0, 40)}`);
  }
});

test("counts, repetition and hidden characters are refused with a fixable sentence", () => {
  const rejects = [
    ["@alice @bob @carol @dave @erin @frank hi", "mention_spam"],
    ["@alice @alice @alice hi there", "mention_repeat"],
    ["https://a.com https://b.com https://c.com https://d.com look", "link_spam"],
    ["#a #b #c #d #e #f #g #h #i thoughts", "hashtag_spam"],
    ["a".repeat(30), "flooding"],
    ["go ".repeat(12) + "now", "word_flood"],
    ["hidden\u200Bcharacters\u200Bhere to dodge matching", "control_characters"],
    ["x".repeat(120), "no_spacing"],
  ];
  for (const [body, code] of rejects) {
    const verdict = analyzeFeedDraft(body, { kind: "post" });
    assert.equal(verdict.verdict, "reject", code);
    assert.ok(codes(verdict).includes(code), `${code} in ${codes(verdict)}`);
    assert.match(abuseMessage(verdict), /[.!]$/, "the author gets a complete sentence");
  }
});

test("limits are per surface — a reply reaches someone, so it is held tighter", () => {
  const mentioned = "@alice @bob @carol @dave hi";
  assert.equal(analyzeFeedDraft(mentioned, { kind: "post" }).verdict, "allow");
  assert.equal(analyzeFeedDraft(mentioned, { kind: "reply" }).verdict, "reject");
  assert.equal(analyzeFeedDraft(mentioned, { kind: "quote" }).verdict, "reject");
  assert.equal(analyzeFeedDraft("#one #two #three #four #five", { kind: "post" }).verdict, "allow");
  assert.equal(analyzeFeedDraft("#one #two #three #four #five", { kind: "reply" }).verdict, "reject");
  assert.ok(ABUSE_LIMITS.reply.mentions < ABUSE_LIMITS.post.mentions);
});

test("new accounts may not publish links, and unknown age never locks anybody out", () => {
  const link = "https://example.com my first post ever";
  assert.equal(analyzeFeedDraft(link, { kind: "post", accountAgeHours: 2 }).verdict, "reject");
  assert.ok(codes(analyzeFeedDraft(link, { kind: "post", accountAgeHours: 2 })).includes("new_account_links"));
  assert.equal(analyzeFeedDraft(link, { kind: "post", accountAgeHours: NEW_ACCOUNT_HOURS }).verdict, "allow");
  assert.equal(analyzeFeedDraft(link, { kind: "post", accountAgeHours: 48 }).verdict, "allow");
  assert.equal(analyzeFeedDraft(link, { kind: "post", accountAgeHours: null }).verdict, "allow");
  assert.equal(analyzeFeedDraft(link, { kind: "post" }).verdict, "allow");
});

test("repeat publishing is refused, near-identical too, while genuinely new text is not", () => {
  const body = "The market was loud today and I bought three mangoes for a thousand naira";
  const exact = analyzeFeedDraft(body.toUpperCase() + "!!", { kind: "post", recentBodies: [body] });
  assert.equal(exact.verdict, "reject");
  assert.ok(codes(exact).includes("duplicate"));

  const near = analyzeFeedDraft(
    "The market was loud today and I bought three mangoes for a thousand naira yesterday as well",
    { kind: "post", recentBodies: [body] },
  );
  assert.equal(near.verdict, "reject");
  assert.ok(codes(near).includes("near_duplicate"));

  const fresh = analyzeFeedDraft(
    "Completely different subject: the new rail line opens next month, and the timetable is out",
    { kind: "post", recentBodies: [body] },
  );
  assert.equal(fresh.verdict, "allow");

  assert.equal(draftFingerprint("Hello,   WORLD!"), "hello world");
  assert.ok(draftSimilarity("one two three four five six seven eight nine", "one two three four five six seven eight nine ten") > 0.8);
});

test("style is recorded, never refused — capitals, emoji and personal details are reviews", () => {
  const shouting = analyzeFeedDraft("I AM VERY EXCITED ABOUT THIS AND EVERYBODY SHOULD KNOW", { kind: "post" });
  assert.equal(shouting.verdict, "review");
  assert.ok(codes(shouting).includes("shouting"));

  const emoji = analyzeFeedDraft("😂".repeat(30), { kind: "post" });
  assert.equal(emoji.verdict, "review");

  const phone = analyzeFeedDraft("Call the shop on 0803 555 1234 for the order", { kind: "post" });
  assert.equal(phone.verdict, "review");
  assert.ok(codes(phone).includes("pii_phone"));

  const email = analyzeFeedDraft("Mail me at hello@example.com about the role", { kind: "post" });
  assert.ok(codes(email).includes("pii_email"));
  assert.equal(email.verdict, "review");
});

test("a refusal is never a strike — the routes record structure without touching the three-strike table", () => {
  const guard = read("../lib/moderation/feedAbuse.ts");
  assert.match(guard, /admin\.auth\.admin\.getUserById/, "account age comes from GoTrue, not profiles.created_at");
  assert.doesNotMatch(guard, /profiles"\)\s*\n?\s*\.select\("created_at"\)/);
  assert.doesNotMatch(guard, /record_public_moderation_violation/, "structural refusals must not add a strike");
  assert.match(guard, /moderation_events/);
  assert.doesNotMatch(guard, /throw new Error/, "context failures must not break publishing");
});

test("both publishing routes run the guard before the provider and before charging", () => {
  for (const path of ["../app/api/coins/feed-post/route.ts", "../app/api/coins/reply/route.ts"]) {
    const route = read(path);
    const guardAt = route.indexOf("checkFeedAbuse(");
    assert.ok(guardAt > 0, `${path} runs the structural guard`);
    const moderationAt = route.indexOf("moderateText(") === -1 ? route.indexOf("moderatePublicContent(") : route.indexOf("moderateText(");
    assert.ok(guardAt < moderationAt, `${path} checks structure before semantics`);
    assert.match(route, /abuseMessage\(abuse\)/);
    assert.match(route, /status: 422/);
  }
});

test("web and native composers use the same policy the server enforces", () => {
  const web = read("../components/feed/FeedComposer.tsx");
  assert.match(web, /analyzeFeedDraft\(body, \{ kind: quote \? "quote" : "post" \}\)/);
  assert.match(web, /!abuseBlocked/);
  assert.match(web, /abuseMessage\(abuse\)/);

  const bar = read("../whisper-native/components/home/PublicFeedComposeBar.tsx");
  assert.match(bar, /analyzeFeedDraft\(body, \{ kind: "post" \}\)/);
  assert.match(bar, /abuseMessage\(guard\)/);

  const composer = read("../whisper-native/app/create-whisper.tsx");
  assert.match(composer, /analyzeFeedDraft\(body, \{ kind: isQuote \? "quote" : isReply \? "reply" : "post" \}\)/);
  assert.match(composer, /guardBlocked/);
});
