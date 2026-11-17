import assert from "node:assert/strict";
import { test } from "node:test";
import { chatEmojiCount } from "../shared/chatEmoji.ts";
import {
  ANIMATED_EMOJI_COOLDOWN_MS,
  ANIMATED_EMOJI_REGISTRY,
  ANIMATED_EMOJI_SCROLL_VELOCITY_PX_PER_MS,
  ANIMATED_EMOJI_SPECS,
  ANIMATED_EMOJI_VISIBILITY_RATIO,
  MAX_CONCURRENT_ANIMATED_EMOJIS,
  MAX_REPEATED_EMOJI,
  analyzeAnimatedEmoji,
  animatedEmojiController,
  createAnimatedEmojiController,
  getEmojiAnimationSpec,
  normalizeEmoji,
  particleTrajectory,
  resolveAnimatedEmojiPlayback,
} from "../shared/animatedEmoji.ts";

/**
 * THE ANIMATED EMOJI ENGINE.
 *
 * These are the invariants that make the feature safe to have in a chat
 * transcript at all — not a screenshot of the curves. Each one is a failure
 * mode a reviewer would flag immediately if it regressed:
 *
 *  1. The payload is never rewritten. What a row renders must be exactly what
 *     was sent, or selection, search, copy and screen readers diverge from the
 *     sender's message.
 *  2. The registry is bespoke, bounded and unique — one authored animation per
 *     emoji, not a shared wiggle with a colour swapped, and no spec that can
 *     mount an unbounded number of compositor layers.
 *  3. Playback is reactive and finite: it starts on arrival in the viewport,
 *     stops when the row leaves, refuses the replay that a recycled list cell or
 *     a realtime echo would otherwise cause, caps how many run at once, and
 *     never leaves a slot held.
 *  4. Reduced motion is honoured by the engine, not by each renderer
 *     re-remembering to check.
 */

const read = (emoji) => analyzeAnimatedEmoji(emoji);

/* ------------------------------- 1. identity ------------------------------ */

test("presentation selectors are normalised, skin tones and families are not", () => {
  assert.equal(normalizeEmoji("❤️"), "❤");
  assert.equal(normalizeEmoji("❤\uFE0E"), "❤");
  /* A skin tone is part of the emoji the user sent, so the engine must not
     fold it away — 👍🏽 is its own glyph and keeps its own glyph. */
  assert.equal(normalizeEmoji("👍🏽"), "👍🏽");
  assert.equal(normalizeEmoji("👍🏽").length, 4);
  assert.equal(getEmojiAnimationSpec("❤️")?.id, getEmojiAnimationSpec("❤")?.id);
  assert.equal(getEmojiAnimationSpec("❤️")?.id, "heart-beat");
});

test("a composite sequence is one emoji, never a handful of code points", () => {
  /* The counting rule the whole feature hangs on: a ZWJ family, a flag, a
     keycap, a tag flag and a modified gesture are each ONE emoji, so a run of
     them is still a run of two and not a string of six code points that the
     engine would have to refuse. */
  for (const one of ["🇳🇬", "1️⃣", "👨‍👩‍👧", "🏴󠁧󠁢󠁳󠁣󠁴󠁿", "🫶🏽", "👍🏾", "❤️‍🔥"]) {
    const analysis = read(one + one);
    assert.equal(analysis.emojis.length, 2, `${one} is two emoji, not four or six`);
    assert.equal(analysis.emojis[0], one, "and the cluster is reported whole, exactly as sent");
  }
  /* Two of them have their own animation; the lookup tolerates a skin tone, the
     rendering never rewrites it. */
  assert.equal(read("❤️‍🔥").spec?.id, "heart-fire");
  assert.equal(read("👍🏾").kind, "single");
  assert.equal(read("👍🏾").spec?.id, "thumbs-up");
  assert.equal(read("👍🏾👍🏾").kind, "repeated");
  assert.equal(read("👍🏾👍🏾").emojis[0], "👍🏾");
  assert.equal(read("👍🏾👍🏾👍🏾👍🏾").kind, "static", "four is not emphasis");
});

/* ------------------------------ 2. the registry ----------------------------- */

test("every supported emoji has its own unique, bounded animation", () => {
  assert.ok(ANIMATED_EMOJI_SPECS.length >= 50, "a real library, not a token gesture");
  const ids = new Set();
  const emojis = new Set();
  for (const spec of ANIMATED_EMOJI_SPECS) {
    assert.ok(!ids.has(spec.id), `duplicate animation id ${spec.id}`);
    ids.add(spec.id);
    assert.ok(!emojis.has(spec.emoji), `two animations for ${spec.emoji}`);
    emojis.add(spec.emoji);
    assert.equal(ANIMATED_EMOJI_REGISTRY.get(spec.emoji), spec, `${spec.emoji} resolves to its own spec`);
    /* Bespoke means bespoke: at least four keyframes and a real effect layer. */
    assert.ok(spec.keyframes.length >= 4, `${spec.id} has ${spec.keyframes.length} keyframes`);
    assert.ok(spec.effects.length >= 1, `${spec.id} has no particle layer`);
    assert.ok(spec.durationMs >= 900 && spec.durationMs <= 1600, `${spec.id} duration ${spec.durationMs}`);
    assert.ok(spec.maxLayers >= 1 && spec.maxLayers <= 6, `${spec.id} maxLayers ${spec.maxLayers}`);
    /* Bounded work, always: the number of mounted particles is capped even
       though several specs want a burst, because a chat can hold many rows. */
    const particles = spec.effects.reduce((total, effect) => total + effect.count, 0);
    assert.ok(particles <= 12, `${spec.id} mounts ${particles} particles`);
    for (const effect of spec.effects) {
      assert.ok(effect.count >= 1 && effect.count <= 8, `${spec.id} effect count ${effect.count}`);
      assert.match(effect.color, /^#[0-9a-f]{6}$/i, `${spec.id} colour must be a flat hex`);
      assert.ok(effect.delayMs >= 0 && effect.delayMs <= 800, `${spec.id} delay ${effect.delayMs}`);
      assert.ok(effect.durationMs >= 200 && effect.durationMs <= 1600, `${spec.id} layer duration`);
      assert.ok(effect.spread >= 0 && effect.spread <= 60, `${spec.id} spread ${effect.spread}`);
      assert.ok(effect.size >= 3 && effect.size <= 60, `${spec.id} size ${effect.size}`);
    }
  }
});

test("keyframes are a well-formed curve that returns to rest", () => {
  for (const spec of ANIMATED_EMOJI_SPECS) {
    const frames = spec.keyframes;
    assert.equal(frames[0].offset, 0, `${spec.id} starts at zero`);
    assert.equal(frames[frames.length - 1].offset, 1, `${spec.id} ends at one`);
    for (let i = 1; i < frames.length; i++) {
      assert.ok(frames[i].offset > frames[i - 1].offset, `${spec.id} offsets must ascend`);
    }
    /* Rest at both ends: an interrupted or unmounted frame can never leave the
       glyph displaced, rotated or stretched. */
    for (const edge of [frames[0], frames[frames.length - 1]]) {
      assert.deepEqual([edge.x, edge.y, edge.rotate, edge.scaleX, edge.scaleY], [0, 0, 0, 1, 1], `${spec.id} must rest at the identity`);
    }
    for (const frame of frames) {
      assert.ok(Math.abs(frame.x) <= 12 && Math.abs(frame.y) <= 12, `${spec.id} travel too far`);
      assert.ok(Math.abs(frame.rotate) <= 22, `${spec.id} rotation too large`);
      assert.ok(frame.scaleX >= 0.8 && frame.scaleX <= 1.25, `${spec.id} stretch X out of range`);
      assert.ok(frame.scaleY >= 0.8 && frame.scaleY <= 1.25, `${spec.id} stretch Y out of range`);
    }
  }
});

test("the faces that read badly in motion are the ones that stay still", () => {
  const staticIds = ANIMATED_EMOJI_SPECS.filter((spec) => spec.reducedMotion === "static").map((spec) => spec.id);
  for (const id of ["sob", "cry", "scream", "angry", "swearing"]) {
    assert.ok(staticIds.includes(id), `${id} must be static under reduced motion`);
  }
  assert.ok(ANIMATED_EMOJI_SPECS.some((spec) => spec.reducedMotion === "gentle"));
  for (const spec of ANIMATED_EMOJI_SPECS) {
    assert.ok(["static", "gentle"].includes(spec.reducedMotion), `${spec.id} must declare its reduced-motion behaviour`);
  }
});

test("heart colours are each their own animation", () => {
  const colours = ["❤️", "🩷", "🧡", "💛", "💚", "💙", "🩵", "💜", "🖤", "🩶", "🤍"];
  const ids = colours.map((emoji) => getEmojiAnimationSpec(emoji)?.id);
  for (const [index, emoji] of colours.entries()) {
    assert.ok(ids[index], `${emoji} must have a spec`);
  }
  assert.equal(new Set(ids).size, colours.length, "no two heart colours share one animation");
});

test("the animation decision cannot drift from the row policy", () => {
  /* `shared/chatEmoji.ts` decides which messages are emoji-only — that is what
     gives a row its `chat-single-emoji` bubble and its static composer layout.
     This engine decides which of those rows animate. The two ask the same
     question with two copies of the same rule, so the copies are checked against
     each other here on exactly the strings a reviewer would worry about:
     whitespace between emoji, a trailing mark, a caption, a fifth emoji. */
  const cases = [
    "😂",
    "😂 😂",
    "😂\n😂",
    "  😂  ",
    "😂!",
    "a 😂 b",
    "🎉🎉🎉",
    "🎉 🎉 🎉",
    "🎉🎉🎉🎉",
    "❤️",
    "👍🏽👍🏽",
    "👍🏽 is coming",
    "🤷",
    "🇳🇬🇳🇬",
  ];
  for (const text of cases) {
    const counted = chatEmojiCount(text);
    const analysis = read(text);
    if (counted === 0) {
      assert.equal(analysis.kind, "static", `${JSON.stringify(text)}: not an emoji-only message, so no animation`);
    } else {
      assert.equal(analysis.emojis.length, counted, `${JSON.stringify(text)}: the engine sees the emoji the policy counts`);
    }
  }
  /* "😂 😂" is the case the two rules had to be written to agree about: a space
     between emoji does not make it a sentence. */
  assert.equal(chatEmojiCount("🎉 🎉"), 2);
  assert.equal(read("🎉 🎉").kind, "repeated");
});

test("every registered emoji survives the analyzer's fast rejects", () => {
  /* The analyzer shortcuts ordinary text — a length cap and one character-class
     test — before it ever splits the message. Both are cheap enough to be worth
     it, and both are a chance to silently drop an emoji, so the whole registry is
     run through them: a spec nobody can reach is a spec that does not exist. */
  for (const spec of ANIMATED_EMOJI_SPECS) {
    const analysis = read(spec.emoji);
    assert.equal(analysis.kind, "single", `${spec.emoji} (${spec.id}) never reaches its animation`);
    assert.equal(analysis.spec?.id, spec.id);
    assert.equal(analysis.emojis.length, 1, `${spec.emoji} is one emoji, however it is spelled`);
  }
});

/* ------------------------------ 3. the decision ----------------------------- */

test("a message animates only when it is nothing but the emoji", () => {
  assert.equal(read("😂").kind, "single");
  assert.equal(read("😂").spec?.id, "laugh-tears");
  assert.equal(read("  😍  ").kind, "single", "surrounding whitespace is the message, not extra content");
  /* Repetition is emphasis, so it is animated — with a stagger that makes the
     row read as one gesture rather than three timers. */
  const repeated = read("😂😂");
  assert.equal(repeated.kind, "repeated");
  assert.deepEqual(repeated.staggerMs, [0, 140]);
  assert.deepEqual(read("🎉🎉🎉").staggerMs, [0, 140, 280]);
  assert.equal(MAX_REPEATED_EMOJI, 3);
  assert.equal(read("🎉🎉🎉🎉").kind, "static", "four is a wall of confetti, not an emphasis");
});

test("anything else stays exactly as it was", () => {
  for (const text of [
    "", "   ", "lol 😂", "😂 on the way", "😂❤️", "🙂", "🫠", "1️⃣2️⃣", "👍🏽 👍🏽 👍🏽 👍🏽",
    "a".repeat(300), null, undefined,
  ]) {
    const analysis = read(text);
    assert.equal(analysis.kind, "static", `${JSON.stringify(text?.slice(0, 12))} must not animate`);
    assert.equal(analysis.spec, null);
  }
});

test("analysis reads the payload and never rewrites it", () => {
  const sent = "👍🏽";
  const analysis = read(sent);
  assert.equal(analysis.kind, "single");
  assert.equal(analysis.emojis.join(""), sent, "what the row renders is what was sent");
  assert.equal(sent, "👍🏽");
  /* A message of text plus an emoji keeps its text as one untouched string. */
  const mixed = read("hello 😂");
  assert.equal(mixed.kind, "static");
  assert.equal(mixed.emoji, null);
});

/* ---------------------------- 4. reduced motion ----------------------------- */

test("the OS request drops motion for soft-intolerant faces and softens the rest", () => {
  const sob = getEmojiAnimationSpec("😭");
  assert.equal(sob.reducedMotion, "static");
  const still = resolveAnimatedEmojiPlayback(sob, true);
  assert.equal(still.plays, false);
  assert.deepEqual(still.keyframes, []);
  assert.deepEqual(still.effects, []);

  const laugh = getEmojiAnimationSpec("😂");
  assert.equal(laugh.reducedMotion, "gentle");
  const gentle = resolveAnimatedEmojiPlayback(laugh, true);
  assert.equal(gentle.plays, true);
  assert.ok(gentle.durationMs > laugh.durationMs, "softer means slower");
  assert.equal(gentle.keyframes.length, 3);
  assert.ok(gentle.keyframes.every((frame) => Math.abs(frame.x) <= 2 && Math.abs(frame.rotate) === 0));
  assert.equal(gentle.effects.length, 1);
  assert.equal(gentle.effects[0].count, 1, "one particle, not a burst");

  /* And with the request off, the full authored curve and layer count returns. */
  const full = resolveAnimatedEmojiPlayback(laugh, false);
  assert.equal(full.durationMs, laugh.durationMs);
  assert.deepEqual(full.keyframes, laugh.keyframes);
  assert.ok(full.effects.length <= laugh.maxLayers, "the layer budget is respected");
});

test("particles fan out from the glyph on a deterministic trajectory", () => {
  const effect = { kind: "confetti", count: 4, color: "#ffd166", delayMs: 0, durationMs: 600, spread: 30, size: 8 };
  const first = particleTrajectory(effect, 0, 4);
  const second = particleTrajectory(effect, 1, 4);
  assert.ok(first.endX !== second.endX || first.endY !== second.endY, "particles must not stack");
  /* The fan is fanned, not stacked, and the direction is part of the reading
     of the emoji: confetti keeps falling past its midpoint and tumbles, the
     sleep "Z" curves upward instead of dropping back. */
  assert.ok(first.endX !== 0 || first.endY !== 0, "a particle must travel");
  const falling = particleTrajectory(effect, 2, 4);
  assert.ok(falling.endY > falling.midY, "confetti tumbles downward");
  assert.equal(falling.spinDeg, 240);
  const z = particleTrajectory({ ...effect, kind: "z" }, 0, 4);
  assert.ok(z.endY < z.midY, "Z rises");
  assert.equal(particleTrajectory({ ...effect, kind: "spark" }, 0, 4).spinDeg, 90);
});

/* --------------------------- 5. the playback gate --------------------------- */

const NOW = 1_000_000;
const visible = (controller, key, ratio = 1, now = NOW) => controller.setVisible(key, true, ratio, now);

test("a burst starts when the row arrives and frees its slot when it settles", () => {
  const controller = createAnimatedEmojiController();
  assert.equal(controller.entryCount(), 0);
  assert.equal(visible(controller, "m1"), true, "arrival in the viewport plays");
  assert.equal(controller.isPlaying("m1"), true);
  assert.equal(controller.activeCount(), 1);
  assert.equal(visible(controller, "m1"), false, "a rerender of the same row does not replay it");
  controller.finish("m1");
  assert.equal(controller.isPlaying("m1"), false);
  assert.equal(controller.activeCount(), 0);
  assert.equal(visible(controller, "m1"), false, "and neither does the realtime echo that swaps the id underneath it");
});

test("leaving the viewport stops it, coming back on purpose replays it", () => {
  const controller = createAnimatedEmojiController();
  visible(controller, "m1");
  assert.equal(controller.isPlaying("m1"), true);
  assert.equal(controller.setVisible("m1", false), false, "offscreen stops");
  assert.equal(controller.isPlaying("m1"), false);
  assert.equal(visible(controller, "m1", 1, NOW + 40), true, "scrolling back is an intentional revisit, inside the cooldown");
});

test("time alone never replays a row — only coming back to it does", () => {
  const controller = createAnimatedEmojiController();
  visible(controller, "m1", 1, NOW);
  controller.finish("m1");
  /* The row sat still and was simply re-rendered long after its burst ended. It
     has not been looked away from and back at, so it stays as it was. */
  assert.equal(
    visible(controller, "m1", 1, NOW + ANIMATED_EMOJI_COOLDOWN_MS * 4),
    false,
    "the cooldown expiring is not a revisit",
  );
  /* A real revisit plays once, however soon. */
  controller.setVisible("m1", false, 0, NOW);
  assert.equal(visible(controller, "m1", 1, NOW + 40), true, "scrolling back is an intentional revisit");
  controller.setVisible("m1", false, 0, NOW + 100);
  assert.equal(
    visible(controller, "m1", 1, NOW + 140),
    false,
    "but flicking up and down over the same row does not keep re-triggering it",
  );
  controller.setVisible("m1", false, 0, NOW + 200);
  assert.equal(
    visible(controller, "m1", 1, NOW + ANIMATED_EMOJI_COOLDOWN_MS + 201),
    true,
    "and the next visit after the cooldown plays again",
  );
});

test("a row that is only partly on screen does not play", () => {
  const controller = createAnimatedEmojiController();
  assert.equal(ANIMATED_EMOJI_VISIBILITY_RATIO, 0.5);
  assert.equal(controller.setVisible("m1", true, 0.4, NOW), false);
  assert.equal(controller.isPlaying("m1"), false);
  assert.equal(controller.setVisible("m1", true, ANIMATED_EMOJI_VISIBILITY_RATIO, NOW), true, "exactly half counts");
});

test("at most three bursts run at once and the rest wait for a slot", () => {
  const controller = createAnimatedEmojiController();
  assert.equal(MAX_CONCURRENT_ANIMATED_EMOJIS, 3);
  for (const key of ["a", "b", "c", "d"]) visible(controller, key);
  assert.equal(controller.activeCount(), 3);
  assert.equal(controller.isPlaying("d"), false, "the fourth message waits");
  controller.finish("a");
  assert.equal(controller.isPlaying("d"), true, "and starts the moment a slot frees");
  assert.equal(controller.isPlaying("a"), false);
});

test("fast scrolling holds everything back until the list settles", () => {
  const controller = createAnimatedEmojiController();
  assert.equal(ANIMATED_EMOJI_SCROLL_VELOCITY_PX_PER_MS, 1.2);
  controller.setScrollVelocity(6);
  assert.equal(visible(controller, "m1"), false, "a flick must not start a burst");
  controller.notifySettled(NOW + 1);
  assert.equal(controller.isPlaying("m1"), true, "settling releases what the reader stopped on");
});

test("the preference stops the engine rather than hiding it", () => {
  const controller = createAnimatedEmojiController();
  visible(controller, "m1");
  controller.setEnabled(false);
  assert.equal(controller.isPlaying("m1"), false);
  assert.equal(controller.activeCount(), 0);
  assert.equal(visible(controller, "m2"), false, "nothing may start while it is off");
  controller.setEnabled(true);
  assert.equal(visible(controller, "m2"), true, "and normal behaviour resumes without a reload");
});

test("unmounting a row hands its registration back", () => {
  const controller = createAnimatedEmojiController();
  visible(controller, "m1");
  controller.release("m1");
  assert.equal(controller.entryCount(), 0);
  assert.equal(controller.isPlaying("m1"), false);
  controller.release("m1");
  assert.equal(controller.entryCount(), 0, "idempotent — an unmount can run twice in Strict Mode");
});

test("history is bounded and the engine creates no timers", () => {
  const controller = createAnimatedEmojiController({ historyLimit: 512 });
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  let timerCalls = 0;
  globalThis.setTimeout = (...args) => { timerCalls++; return originalSetTimeout(...args); };
  globalThis.clearTimeout = (...args) => { timerCalls++; return originalClearTimeout(...args); };
  try {
    for (let i = 0; i < 4_000; i++) {
      const key = `m${i}`;
      visible(controller, key, 1, NOW + i * 1_000);
      controller.finish(key);
      if (i % 7 === 0) controller.release(key);
    }
  } finally {
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
  }
  assert.equal(timerCalls, 0, "the shared engine must not own a single timer — every timeout belongs to a renderer and is cleared on unmount");
  assert.ok(controller.entryCount() <= 512, `tracked rows bounded, saw ${controller.entryCount()}`);
  assert.equal(controller.activeCount(), 0, "no slot is ever stranded");
});

test("a shared instance is what the renderers use, and it starts idle", () => {
  /* The default controller is a module singleton so every row competes for the
     same three slots; a per-file instance would let a thread run 3 bursts per
     mounted component instead of per screen. */
  assert.equal(animatedEmojiController.activeCount(), 0);
  assert.equal(animatedEmojiController.entryCount(), 0);
});
