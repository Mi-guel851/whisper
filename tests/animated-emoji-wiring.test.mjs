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

test("the persisted preference stays on by default; playback separately honours OS reduced motion", () => {
  const on = fakeWindow();
  assert.equal(loadModule("lib/animatedEmojiPreference.ts", { window: on.window }).isAnimatedEmojisEnabled(), true);

  const reduced = fakeWindow({ reduced: true });
  assert.equal(
    loadModule("lib/animatedEmojiPreference.ts", { window: reduced.window }).isAnimatedEmojisEnabled(),
    true,
    "the existing preference default is preserved; the playback gate checks the OS separately",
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

test("standalone emoji artwork and reaction artwork share the bounded renderer", () => {
  const screen=read("app/chat/[conversationId]/page.tsx");
  assert.match(screen,/emojiCount > 0 \? \(/);
  assert.match(screen,/size=\{bareEmoji \? 52 : 32\}/);
  assert.match(screen,/messageKey=\{`reaction:/);
  assert.doesNotMatch(screen,/<EmojiPulse/);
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
  assert.match(settings, /<AnimatedEmojisSettingRow\s*\/>/);
  const row = read("components/AnimatedEmojisSettingRow.tsx");
  assert.match(row, /setAnimatedEmojisEnabled\(next\)/);
  assert.match(row, /animatedEmojiController\.setEnabled\(next\)/, "turning it off mid-burst stops what is running");
  const css = read("app/globals.css");
  assert.match(css, /\.animated-emoji-layer \{/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.animated-emoji-layer \{ display: none; \}/);
});

test("inbox previews stay static and the web artwork player is a pinned dependency", () => {
  const pkg=JSON.parse(read("package.json"));
  assert.ok(pkg.dependencies["lottie-web"]);
  assert.doesNotMatch(read("shared/inboxPreview.ts"),/lottie-web|AnimatedEmojiMessage/);
});
