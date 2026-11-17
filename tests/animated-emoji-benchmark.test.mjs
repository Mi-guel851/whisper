import assert from "node:assert/strict";
import { test } from "node:test";
import {
  analyzeAnimatedEmoji,
  createAnimatedEmojiController,
  getEmojiAnimationSpec,
  particleTrajectory,
  resolveAnimatedEmojiPlayback,
} from "../shared/animatedEmoji.ts";

/**
 * THE COST OF THE DECISION, MEASURED.
 *
 * An animated emoji runs in the render path of a chat transcript, on phones
 * that are also decoding voice notes and reconciling realtime inserts. "It is
 * only a small animation" is not an argument; these numbers are. The bounds are
 * deliberately generous — several times the measured cost on a laptop — because
 * their job is to catch a 10× regression (a regex recompiled per call, a
 * `Segmenter` constructed per message, an unbounded queue), not to win a beauty
 * contest. The measured figures are printed so a reviewer sees the real cost,
 * not just a green tick.
 */

const measure = (label, iterations, work, budgetMs, t) => {
  work(); // warm up the JIT, and the module-level patterns the first call builds.
  const started = process.hrtime.bigint();
  for (let i = 0; i < iterations; i++) work(i);
  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
  t.diagnostic(`${label}: ${elapsedMs.toFixed(1)}ms for ${iterations.toLocaleString("en-US")} calls (${((elapsedMs * 1e6) / iterations).toFixed(0)}ns each)`);
  assert.ok(elapsedMs < budgetMs, `${label} took ${elapsedMs.toFixed(1)}ms, over the ${budgetMs}ms budget`);
  return elapsedMs;
};

const MESSAGES = [
  "😂",
  "❤️",
  "🎉🎉",
  "hello there",
  "on the way 😭",
  "👍🏽",
  "🇳🇬",
  "🙂🙂🙂🙂",
  "https://whisper.example/threads/0f6c6b2e",
  "🥳🥳🥳",
];

test("deciding whether a message animates is nanoseconds per message", (t) => {
  measure(
    "analyzeAnimatedEmoji over a mixed transcript",
    200_000,
    (i) => analyzeAnimatedEmoji(MESSAGES[i % MESSAGES.length]),
    400,
    t,
  );
  /* The composite cases are the expensive ones: a ZWJ family, a tag flag and a
     keycap are three different clusters per message, and each has to be matched
     and then looked up. This is what an `Intl.Segmenter` used to cost here, so
     it is worth re-reading if that ever comes back. */
  measure("analyzeAnimatedEmoji on composite sequences", 100_000, (i) => analyzeAnimatedEmoji(i % 2 ? "👨‍👩‍👧‍👦🏴󠁧󠁢󠁳󠁣󠁴󠁿1️⃣" : "🎉🎉🎉"), 150, t);
  measure("getEmojiAnimationSpec", 1_000_000, () => getEmojiAnimationSpec("😂"), 200, t);
});

test("the playback a renderer mounts costs less than the layout it sits in", (t) => {
  const spec = getEmojiAnimationSpec("🎉");
  measure("resolveAnimatedEmojiPlayback", 500_000, () => resolveAnimatedEmojiPlayback(spec, false), 250, t);
  measure("particleTrajectory", 1_000_000, (i) => particleTrajectory(spec.effects[0], i % 8, 8), 400, t);
});

test("the gate is a map lookup, and it never grows", (t) => {
  const controller = createAnimatedEmojiController();
  const elapsed = measure(
    "setVisible + finish per message (a full burst lifecycle)",
    200_000,
    (i) => {
      const key = `m${i % 512}`;
      controller.setVisible(key, true, 1, 1_000_000 + i * 20_000);
      controller.finish(key);
    },
    400,
    t,
  );
  assert.equal(controller.activeCount(), 0, "no slot is held after the churn");
  assert.ok(controller.entryCount() <= 512, `tracked rows stayed bounded at ${controller.entryCount()}`);
  /* A row's own work per render is one visibility lookup; if the gate were ever
     the expensive part, the animation would belong in an effect keyed on data
     rather than in the transcript at all. */
  t.diagnostic(`per lifecycle: ${((elapsed * 1e6) / 200_000).toFixed(0)}ns`);
});

test("a thread of animated rows costs a bounded number of compositor nodes", (t) => {
  /* The renderer creates `count` particles per effect, and nothing at all for a
     row that is not playing: an idle thread of a hundred single-emoji messages
     holds zero particle nodes, because the layer is mounted for the length of a
     burst and removed when it settles. What is bounded, then, is the worst
     moment — the concurrent bursts — and that is the number worth pinning. */
  const specs = ["😂", "🎉", "❤️", "😡", "🥳", "👏", "🙏", "💀", "😴", "✨"].map((emoji) => getEmojiAnimationSpec(emoji));
  const perBurst = specs.map((spec) =>
    resolveAnimatedEmojiPlayback(spec, false).effects.reduce((total, effect) => total + effect.count, 0),
  );
  const worst = Math.max(...perBurst);
  const concurrent = 3;
  t.diagnostic(`worst single burst: ${worst} SVG nodes; concurrent bursts: ${concurrent}; worst moment: ${worst * concurrent} nodes`);
  assert.ok(worst <= 12, `a burst is authored within its budget (worst: ${worst})`);
  assert.ok(worst * concurrent <= 40, "the worst moment stays well inside what a compositor handles");
  /* And the softened variant is strictly cheaper, which is the point of it. */
  const gentle = specs.map((spec) =>
    resolveAnimatedEmojiPlayback(spec, true).effects.reduce((total, effect) => total + effect.count, 0),
  );
  assert.ok(gentle.every((count) => count <= 1), "reduced motion means at most one particle");
});
