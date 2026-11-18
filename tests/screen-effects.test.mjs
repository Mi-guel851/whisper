/**
 * RCS-STYLE EMOJI + SCREEN EFFECTS — the shared rules.
 *
 * Everything here is pure, so it is testable without a browser or a phone, and
 * that is the point: the two renderers (web and native) must agree about which
 * message fires which effect, what a filename is, and exactly how many glyphs a
 * burst contains. Drift between them is invisible until someone compares the two
 * apps side by side, which is precisely how the last set of parity bugs survived.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  NOTO_EMOJI_BASE,
  NOTO_EMOJI_PLAY_MS,
  emojiToNotoHex,
  isSingleEmojiMessage,
  notoEmojiLottieUrl,
  notoEmojiUrl,
  singleEmojiOf,
} from "../shared/notoEmoji.ts";
import {
  SCREEN_EFFECT_COOLDOWN_MS,
  SCREEN_EFFECT_DURATION_MS,
  SCREEN_EFFECT_MAX_PARTICLES,
  SCREEN_EFFECT_MIN_PARTICLES,
  SCREEN_EFFECT_TYPES,
  matchScreenEffect,
  normalizeEffectText,
  screenEffectParticles,
  shouldPlayScreenEffect,
} from "../shared/screenEffects.ts";

/* ── the filename rule ───────────────────────────────────────────────── */

test("a Noto filename is the code points, lowercase, selectors dropped", () => {
  assert.equal(emojiToNotoHex("😂"), "1f602");
  assert.equal(emojiToNotoHex("❤️"), "2764", "U+FE0F is a selector, not a picture");
  assert.equal(emojiToNotoHex("❤"), "2764", "and the same emoji without it names the same file");
  assert.equal(
    emojiToNotoHex("👨‍👩‍👧‍👦"),
    "1f468_200d_1f469_200d_1f467_200d_1f466",
    "a ZWJ family keeps every joiner",
  );
  assert.equal(emojiToNotoHex("👍🏽"), "1f44d_1f3fd", "a skin tone is a different picture");
  assert.equal(emojiToNotoHex("🇳🇬"), "1f1f3_1f1ec", "a flag is its two regional indicators");
  assert.equal(emojiToNotoHex("1️⃣"), "31_20e3", "a keycap keeps its combining enclosing keycap");
  assert.equal(emojiToNotoHex("   "), null);
  assert.equal(emojiToNotoHex("\uFE0F"), null, "a selector alone names nothing");
});

test("the address is Noto's own, at the size we draw", () => {
  assert.equal(notoEmojiUrl("😂"), `${NOTO_EMOJI_BASE}/1f602/512.webp`);
  assert.equal(notoEmojiUrl("😂", 256), `${NOTO_EMOJI_BASE}/1f602/256.webp`);
  assert.equal(notoEmojiUrl(""), null);
  assert.equal(notoEmojiLottieUrl("❤️"), `${NOTO_EMOJI_BASE}/2764/lottie.json`);
  assert.match(NOTO_EMOJI_BASE, /^https:\/\/fonts\.gstatic\.com\/s\/e\/notoemoji\/latest$/);
  /* A bounded window, so a transcript of a hundred emoji cannot all decode at
     once: the artwork loops forever, the app lets it play once. */
  assert.ok(NOTO_EMOJI_PLAY_MS > 1000 && NOTO_EMOJI_PLAY_MS < 4000);
});

test("one emoji means one emoji, and nothing else", () => {
  for (const single of ["😂", "❤️", "👍🏽", "👨‍👩‍👧‍👦", "🇳🇬", "1️⃣", "  🎉  "]) {
    assert.equal(isSingleEmojiMessage(single), true, `${single} is a single emoji`);
  }
  for (const notSingle of ["", "  ", "hi 😂", "😂😂", "🎉!", "LOL", "😂 🙂", "1️⃣2️⃣"]) {
    assert.equal(isSingleEmojiMessage(notSingle), false, `${JSON.stringify(notSingle)} is not`);
  }
  assert.equal(singleEmojiOf("  🎉  "), "🎉", "returned as sent, only trimmed");
  assert.equal(singleEmojiOf("hi"), null);
});

/* ── triggers ────────────────────────────────────────────────────────── */

test("every trigger fires, in any case, with punctuation around it", () => {
  const cases = [
    ["i love you", "hearts"],
    ["I LOVE YOU", "hearts"],
    ["Love you!", "hearts"],
    ["❤️", "hearts"],
    ["💕", "hearts"],
    ["❤️❤️❤️", "hearts"],
    ["congrats", "confetti"],
    ["Congratulations!!!", "confetti"],
    ["happy birthday", "confetti"],
    ["🎉", "confetti"],
    ["🥳", "confetti"],
    ["happy new year", "fireworks"],
    ["🎆", "fireworks"],
    ["let it snow", "snow"],
    ["merry christmas", "snow"],
    ["❄️", "snow"],
    ["⛄", "snow"],
    ["hahaha", "laughs"],
    ["hahahahaha", "laughs"],
    ["lmao", "laughs"],
    ["😂", "laughs"],
    ["🤣", "laughs"],
  ];
  for (const [text, expected] of cases) {
    assert.equal(matchScreenEffect(text), expected, `${JSON.stringify(text)} → ${expected}`);
  }
});

test("a sentence that merely contains a phrase is not a gesture", () => {
  for (const text of [
    "congrats on the new job, by the way",
    "I love you but we need to talk about the rent",
    "that hahaha gif you sent",
    "❤️🎉",
    "",
    "   ",
    "ok",
  ]) {
    assert.equal(matchScreenEffect(text), null, `${JSON.stringify(text)} must not fire`);
  }
});

test("normalization is what makes the phrases matchable", () => {
  assert.equal(normalizeEffectText("  Happy   Birthday!!! "), "happy birthday");
  assert.equal(normalizeEffectText("I\u2019m not"), "i'm not");
});

/* ── the gate ────────────────────────────────────────────────────────── */

test("history never replays an effect", () => {
  assert.equal(shouldPlayScreenEffect("congrats", { isNew: false, enabled: true }), null);
  assert.equal(shouldPlayScreenEffect("congrats", { isNew: true, enabled: true }), "confetti");
  assert.equal(
    shouldPlayScreenEffect("congrats", { isNew: true, enabled: false }),
    null,
    "the preference removes the work, it does not hide it",
  );
  assert.equal(
    shouldPlayScreenEffect("congrats", { isNew: true, enabled: true, reducedMotion: true }),
    null,
    "reduced motion is honoured everywhere, not just on the web",
  );
});

/* ── the burst ───────────────────────────────────────────────────────── */

test("every effect draws 18–24 glyphs, deterministically", () => {
  for (const type of SCREEN_EFFECT_TYPES) {
    const particles = screenEffectParticles(type);
    assert.ok(
      particles.length >= SCREEN_EFFECT_MIN_PARTICLES && particles.length <= SCREEN_EFFECT_MAX_PARTICLES,
      `${type}: ${particles.length} particles`,
    );
    assert.equal(new Set(particles.map((p) => p.key)).size, particles.length, `${type}: unique keys`);
    assert.deepEqual(screenEffectParticles(type), particles, `${type}: same seed, same burst`);
    for (const particle of particles) {
      assert.ok(particle.glyph.length > 0, `${type}: every particle has a glyph`);
      assert.ok(particle.scale > 0, `${type}: a particle with no size is invisible`);
      assert.ok(particle.life > 0 && particle.life <= 1, `${type}: life is a share of the effect`);
      assert.ok(particle.delay >= 0 && particle.delay < 1, `${type}: delay is a share too`);
    }
  }
});

test("the families move like their own gesture, not one shared sprinkle", () => {
  const hearts = screenEffectParticles("hearts");
  assert.ok(hearts.every((p) => p.driftY < 0), "hearts rise");
  assert.ok(hearts.every((p) => p.y > 0.9), "from below the fold");

  const confetti = screenEffectParticles("confetti");
  assert.ok(confetti.every((p) => p.driftY > 0), "confetti falls");
  assert.ok(confetti.every((p) => p.y < 0.1), "from above it");

  const fireworks = screenEffectParticles("fireworks");
  assert.ok(fireworks.every((p) => Math.abs(p.x - 0.5) < 0.1), "a burst, from one point");
  assert.ok(new Set(fireworks.map((p) => Math.sign(p.driftX))).size >= 1);
  assert.ok(fireworks.some((p) => p.driftX > 0) && fireworks.some((p) => p.driftX < 0), "outward both ways");

  const snow = screenEffectParticles("snow");
  assert.ok(snow.every((p) => p.driftY > 0 && Math.abs(p.rotate) <= 20), "snow falls slowly, no spinning");

  const laughs = screenEffectParticles("laughs");
  assert.ok(laughs.every((p) => p.driftY < 0), "laughs spray upward");
});

test("the timing constants are the ones both renderers obey", () => {
  assert.equal(SCREEN_EFFECT_DURATION_MS, 2200);
  assert.equal(SCREEN_EFFECT_COOLDOWN_MS, 1500);
  assert.ok(SCREEN_EFFECT_COOLDOWN_MS < SCREEN_EFFECT_DURATION_MS, "a cooldown shorter than the show");
  assert.deepEqual([...SCREEN_EFFECT_TYPES], ["hearts", "confetti", "fireworks", "snow", "laughs"]);
});

console.log("screen-effects: ok");
