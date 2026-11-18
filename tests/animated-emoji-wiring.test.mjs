import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { test } from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, "..");
const read = (file) => readFileSync(path.join(root, file), "utf8");
const ts = require("typescript");

/**
 * WIRING AND PREFERENCES (WEB)
 *
 * The engine is only worth having if the chat actually uses it, if the switch
 * actually removes the work, and if the optimistic swap does not restart a
 * burst. Those three are what this file pins, plus the boundaries the feature
 * was explicitly not allowed to cross: no new dependencies, no Supabase
 * migration, no payload mutation, and no animation in the inbox preview.
 */

/* Run a compiled TS module in a sandbox that only has the globals it reaches
   for: `window` here is the entire browser surface the preference touches. */
function loadModule(file, globals = {}) {
  const code = ts.transpileModule(read(file), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const compiled = { exports: {} };
  const sandbox = { console, setTimeout, clearTimeout, ...globals };
  vm.runInNewContext(`(function(require,module,exports){${code}\n})`, sandbox)(
    (id) => {
      throw new Error(`unmocked import: ${id}`);
    },
    compiled,
    compiled.exports,
  );
  return compiled.exports;
}

function fakeWindow({ reduced = false, initial = {} } = {}) {
  const store = new Map(Object.entries(initial));
  const window = {
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
    },
    matchMedia: () => ({ matches: reduced }),
  };
  return { window, store };
}

/* ------------------------------- the switch -------------------------------- */

test("the preference defaults to on, reduced motion or not", () => {
  const on = fakeWindow();
  assert.equal(loadModule("lib/animatedEmojiPreference.ts", { window: on.window }).isAnimatedEmojisEnabled(), true);

  /* It used to default to off under a reduced-motion request, which meant the
     common case — a phone with "remove animations" on, often not by choice —
     never saw a single animated emoji and reasonably called the feature broken.
     The animation now honours reduced motion in its own shape (one pass, three
     seconds, no loop, no travel) and the Settings switch turns it off. */
  const reduced = fakeWindow({ reduced: true });
  assert.equal(
    loadModule("lib/animatedEmojiPreference.ts", { window: reduced.window }).isAnimatedEmojisEnabled(),
    true,
    "an emoji performing once is not the motion that setting is about",
  );
});

test("an explicit choice is persisted, cached, and wins over the OS default", () => {
  const env = fakeWindow({ reduced: true, initial: { "whisper-animated-emojis": "on" } });
  const mod = loadModule("lib/animatedEmojiPreference.ts", { window: env.window });
  assert.equal(mod.isAnimatedEmojisEnabled(), true, "a deliberate opt-in survives a reduced-motion OS");

  const other = fakeWindow();
  loadModule("lib/animatedEmojiPreference.ts", { window: other.window }).setAnimatedEmojisEnabled(false);
  assert.equal(other.store.get("whisper-animated-emojis"), "off", "the choice is written down");
  const reread = fakeWindow({ initial: { "whisper-animated-emojis": "off" } });
  assert.equal(loadModule("lib/animatedEmojiPreference.ts", { window: reread.window }).isAnimatedEmojisEnabled(), false, "and read back");
});

test("a denied write still keeps the choice for this session", () => {
  const window = {
    localStorage: {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    },
    matchMedia: () => ({ matches: false }),
  };
  const mod = loadModule("lib/animatedEmojiPreference.ts", { window });
  assert.doesNotThrow(() => mod.setAnimatedEmojisEnabled(false));
  assert.equal(mod.isAnimatedEmojisEnabled(), false);
});

/* ------------------------- the optimistic row's key ------------------------- */

test("a reconciled optimistic row keeps the animation identity it already had", () => {
  const keys = loadModule("lib/animatedEmojiKeys.ts");
  const pending = "temp-1234";
  const server = "0f6c6b2e-1c0f-4f2a-9b6f-5f0f4a1c2d3e";
  assert.equal(keys.animationKeyFor(server), server, "a row nobody swapped keeps its own id");
  keys.rememberAnimationKey(server, pending);
  assert.equal(keys.animationKeyFor(server), pending, "the swap keeps the burst from restarting");
  keys.forgetAnimationKey(server);
  assert.equal(keys.animationKeyFor(server), server, "and deleting the message forgets the alias");
});

test("the alias map is bounded FIFO, because a long chat must not grow it", () => {
  const keys = loadModule("lib/animatedEmojiKeys.ts");
  for (let i = 0; i < 2_000; i++) keys.rememberAnimationKey(`server-${i}`, `client-${i}`);
  assert.ok(keys.__test.size() <= 512, `bounded, saw ${keys.__test.size()}`);
  assert.equal(keys.animationKeyFor("server-0"), "server-0", "the oldest alias is the first to go");
  assert.equal(keys.animationKeyFor("server-1999"), "client-1999", "the newest one is kept");
});

/* -------------------------------- the page ---------------------------------- */

const page = read("app/chat/[conversationId]/page.tsx");

test("a single-emoji message is handed to the animated renderer, and nothing else is", () => {
  assert.match(page, /import AnimatedEmojiMessage from "@\/components\/chat\/AnimatedEmojiMessage";/);
  assert.match(page, /emojiCount > 0 \? bareEmoji \? \(/, "only a message that is nothing but one emoji");
  assert.match(page, /<AnimatedEmojiMessage\n\s*text=\{msg\.content \?\? ""\}/, "the payload, read not rewritten");
  assert.match(page, /messageKey=\{animationKeyFor\(msg\.id\)\}/);
  /* Everything else keeps the row it always had — including the pulse and the
     reactions, receipts and reply affordances around it. */
  assert.match(page, /<EmojiPulse id=\{msg\.id\} className="text-\[32px\] leading-\[44px\]">\{msg\.content\}<\/EmojiPulse>/);
  assert.match(page, /bareEmoji \? "chat-single-emoji"/);
  assert.match(page, /aria-label="Message reactions"/);
  assert.match(
    page.slice(page.indexOf('aria-label="Message reactions"') - 1_600, page.indexOf('aria-label="Message reactions"')),
    /EmojiPulse/,
    "reaction motion is retained alongside the new row",
  );
});

test("both reconciliation paths carry the client key across the id swap", () => {
  const realtime = page.slice(page.indexOf("const pendingIndex = prev.findIndex("), page.indexOf("const pendingIndex = prev.findIndex(") + 900);
  assert.match(realtime, /rememberAnimationKey\(incoming\.id, prev\[pendingIndex\]!\.id\)/);
  const insert = page.slice(page.indexOf("const withoutPending = prev.filter((m) => m.id !== pending.id)"), page.indexOf("const withoutPending = prev.filter((m) => m.id !== pending.id)") + 400);
  assert.match(insert, /rememberAnimationKey\(real\.id, pending\.id\)/);
  assert.doesNotMatch(page, /animation_key|animated_emoji/i, "no column, no payload field, no migration");
});

test("the settings screen offers the switch, and the stylesheet keeps it off-screen cheap", () => {
  const settings = read("app/settings/page.tsx");
  assert.match(settings, /import AnimatedEmojisSettingRow from "@\/components\/AnimatedEmojisSettingRow";/);
  assert.match(settings, /<AnimatedEmojisSettingRow \/>/);
  const row = read("components/AnimatedEmojisSettingRow.tsx");
  assert.match(row, /setAnimatedEmojisEnabled\(next\)/);
  assert.match(row, /animatedEmojiController\.setEnabled\(next\)/, "turning it off mid-burst stops what is running");
  const css = read("app/globals.css");
  assert.match(css, /\.animated-emoji-layer \{/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.animated-emoji-layer \{ display: none; \}/);
});

test("the inbox preview stays static, and no animation dependency was added", () => {
  /* The preview pane is a list of rows, not a conversation: motion there is the
     thing users complain about, not the thing they ask for. */
  assert.doesNotMatch(read("components/inbox/InboxPreviewPane.tsx"), /AnimatedEmoji/);
  const pkg = JSON.parse(read("package.json"));
  const all = { ...pkg.dependencies, ...pkg.devDependencies };
  for (const banned of ["lottie", "rive", "bodymovin", "animejs", "gsap", "motion-one", "framer-motion-svg"]) {
    assert.ok(
      !Object.keys(all).some((name) => name.toLowerCase().includes(banned)),
      `${banned}: the engine ships in the bundle, nothing is installed for it`,
    );
  }
  assert.ok(read("components/chat/AnimatedEmojiMessage.tsx").includes("createElementNS"), "the particle layer is drawn, not downloaded");
});
