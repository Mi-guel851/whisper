const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

/**
 * THE WEB RENDERER, AGAINST A DOM SMALL ENOUGH TO REASON ABOUT.
 *
 * `AnimatedEmojiMessage` is where the engine meets the browser, and every
 * promise the feature makes is made here:
 *
 *  • a burst starts when the row arrives in the viewport and stops when it
 *    leaves — never on mount, because a list rerenders for reasons the reader
 *    did not cause;
 *  • only transform and opacity are animated (a `left`/`width`/`top` keyframe
 *    would relayout the transcript at 60fps);
 *  • the SVG particle nodes exist only while a burst runs;
 *  • the message payload is rendered untouched, and a row the engine declines
 *    to take over is the same row it always was;
 *  • with the preference off, none of the machinery is created at all.
 *
 * Rather than fake a browser, this loads the real module graph (the real
 * shared engine and controller, the real preference contract) and a real React
 * render, substituting only the DOM the component touches.
 */

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

function transpile(file) {
  return ts.transpileModule(read(file), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
}

const engine = loadModule("shared/animatedEmoji.ts", {}, () => {
  throw new Error("shared/animatedEmoji.ts must not import anything");
});

function loadModule(file, imports, sandboxExtras) {
  const module = { exports: {} };
  const code = transpile(file);
  const sandbox = { console, setTimeout, clearTimeout, ...sandboxExtras };
  vm.runInNewContext(`(function(require,module,exports){${code}\n})`, sandbox)(
    (id) => {
      if (Object.hasOwn(imports, id)) return imports[id];
      throw new Error(`unmocked import: ${id}`);
    },
    module,
    module.exports,
  );
  return module.exports;
}

/* --------------------------------- the DOM --------------------------------- */

function makeElement(tag) {
  const element = {
    tag,
    children: [],
    attributes: {},
    className: "",
    animations: [],
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    replaceChildren() {
      this.children.length = 0;
    },
    animate(frames, options) {
      const record = { frames, options, cancelled: 0, settled: 0 };
      let resolve;
      const settled = new Promise((done) => {
        resolve = done;
      });
      const animation = {
        record,
        finished: settled,
        cancel() {
          record.cancelled++;
          resolve();
        },
      };
      this.animations.push(animation);
      element._settle.push(() => {
        record.settled++;
        resolve();
      });
      return animation;
    },
    _settle: [],
  };
  return element;
}

function harness(options = {}) {
  const { enabled = true, reduced = false, ratio = 1 } = options;
  const created = [];
  const listeners = new Map();
  let observers = 0;
  let disconnected = 0;
  let scrolled = null;
  let currentObserver = null;

  const reducedQuery = {
    matches: reduced,
    addEventListener(name, fn) {
      if (name === "change") this.change = fn;
    },
    removeEventListener() {
      this.change = null;
    },
  };
  const document = {
    visibilityState: "visible",
    createElementNS: (_ns, tag) => {
      const element = makeElement(tag);
      created.push(element);
      return element;
    },
    addEventListener(name, fn) {
      listeners.set(fn, name);
    },
    removeEventListener(_name, fn) {
      listeners.delete(fn);
    },
  };
  const window = {
    scrollY: 0,
    matchMedia: () => reducedQuery,
    addEventListener(name, fn) {
      if (name === "scroll") scrolled = fn;
    },
    removeEventListener(name) {
      if (name === "scroll") scrolled = null;
    },
  };
  class Observer {
    constructor(callback) {
      this.callback = callback;
      this.elements = new Set();
      observers++;
      currentObserver = this;
    }
    observe(element) {
      this.elements.add(element);
    }
    unobserve(element) {
      this.elements.delete(element);
    }
    disconnect() {
      disconnected++;
    }
  }

  const jsx = (type, props) => {
    if (typeof type === "function") return type(props ?? {});
    const element = makeElement(typeof type === "string" ? type : "element");
    created.push(element);
    for (const [key, value] of Object.entries(props ?? {})) {
      if (key === "children") appendChildren(element, value);
      else if (key === "ref") {
        /* Both ref forms the component uses: the callback on each glyph span,
           and the object ref the stage and the SVG layer are held by. */
        if (typeof value === "function") value(element);
        else if (value && typeof value === "object") value.current = element;
      }
      else if (key === "className") element.className = String(value);
      else element.setAttribute(key, value);
    }
    return element;
  };
  function appendChildren(element, value) {
    if (value === null || value === undefined || value === false) return;
    if (Array.isArray(value)) {
      for (const child of value) appendChildren(element, child);
      return;
    }
    if (typeof value === "object" && value.tag) {
      element.appendChild(value);
      return;
    }
    /* Text nodes are recorded as strings: the payload must arrive verbatim. */
    element.children.push(String(value));
  }

  const effects = [];
  const react = {
    useEffect: (fn) => effects.push(fn),
    useRef: (initial) => ({ current: initial }),
    useMemo: (fn) => fn(),
    useState: (initial) => [typeof initial === "function" ? initial() : initial, () => {}],
  };
  const preference = { isAnimatedEmojisEnabled: () => enabled };
  const pulseMounts = [];
  const emojiPulse = { default: (props) => { pulseMounts.push(props); return { tag: "EmojiPulse", props, children: [], animations: [] }; } };

  const component = loadModule(
    "components/chat/AnimatedEmojiMessage.tsx",
    {
      react,
      "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: (props) => props.children },
      "@/shared/animatedEmoji": engine,
      "@/lib/animatedEmojiPreference": preference,
      /* The artwork layer (2026-11-18): Noto's animated WebP, drawn over the
         glyph for a bounded window. Pure address maths, loaded for real so this
         test keeps pinning the same module the app ships. */
      "@/shared/notoEmoji": loadModule("shared/notoEmoji.ts", {}, () => {
        throw new Error("shared/notoEmoji.ts must not import anything");
      }),
      "./EmojiPulse": emojiPulse,
    },
    { document, window, IntersectionObserver: Observer, performance: { now: () => Date.now() } },
  ).default;

  const cleanups = [];
  let lastStage;
  function mount(props) {
    lastStage = component(props);
    const cleanup = effects.pop()();
    cleanups.push(cleanup);
    return lastStage;
  }
  return {
    mount,
    enter(element = lastStage) {
      currentObserver?.callback([{ target: element, isIntersecting: true, intersectionRatio: ratio }]);
    },
    leave(element = lastStage) {
      currentObserver?.callback([{ target: element, isIntersecting: false, intersectionRatio: 0 }]);
    },
    flick() {
      window.scrollY += 4000;
      scrolled?.();
    },
    settle() {
      window.scrollY += 0;
      scrolled?.();
      return new Promise((done) => setTimeout(done, 220));
    },
    hide() {
      document.visibilityState = "hidden";
      for (const fn of listeners.keys()) fn();
    },
    cleanup() {
      for (const fn of cleanups) fn?.();
    },
    stats: () => ({ observers, disconnected, listeners: listeners.size, scrollListener: scrolled !== null, created: created.length, pulseMounts: pulseMounts.length }),
  };
}

/** All animations of the tree, including the ones on SVG particle nodes. */
function animationsOf(element) {
  const found = [];
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(walk);
    if (node.animations) found.push(...node.animations);
    if (node.children) node.children.forEach(walk);
  };
  walk(element);
  return found;
}

function settleAll(element) {
  const found = animationsOf(element);
  for (const animation of found) animation.record && animation.finished.then(() => {});
  /* Resolve every pending `finished` promise so the burst can release its
     slot, then let the microtask queue run. */
  const pending = [];
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(walk);
    for (const settle of node._settle ?? []) pending.push(settle);
    if (node.children) node.children.forEach(walk);
  };
  walk(element);
  pending.forEach((settle) => settle());
  return new Promise((done) => setImmediate(done));
}

/* -------------------------------- the tests -------------------------------- */

test("a single emoji animates its own bespoke curve, transform and opacity only", async (t) => {
  const h = harness();
  t.after(() => h.cleanup());
  const stage = h.mount({ text: "😂", messageKey: "web-curve", className: "text-[52px]" });
  assert.equal(stage.attributes["data-animated-emoji"], "laugh-tears");
  assert.equal(stage.children.some((child) => typeof child === "object"), true);
  assert.deepEqual(animationsOf(stage).length, 0, "nothing runs before the row is on screen");

  h.enter();
  const animations = animationsOf(stage);
  assert.ok(animations.length >= 1, "the glyph animates");
  const glyph = animations[0];
  const spec = engine.getEmojiAnimationSpec("😂");
  assert.equal(glyph.record.options.duration, spec.durationMs);
  assert.equal(glyph.record.options.iterations, 1, "finite: an emoji is not a loop");
  assert.equal(glyph.record.frames.length, spec.keyframes.length, "the authored keyframes, not a generic wiggle");
  for (const frame of glyph.record.frames) {
    assert.deepEqual(
      Object.keys(frame).filter((key) => key !== "offset").sort(),
      ["transform"],
      "compositor-only: never animate a property that relayouts the transcript",
    );
  }
  /* The particle layer is mounted only for the length of the burst. */
  const layer = stage.children.find((child) => child && child.tag === "svg");
  assert.ok(layer, "the burst has an SVG layer");
  assert.equal(layer.children.length, spec.effects.reduce((total, effect) => total + effect.count, 0));
  for (const particle of layer.children) {
    for (const animation of particle.animations) {
      assert.deepEqual(Object.keys(animation.record.frames[0]).sort(), ["opacity", "transform"]);
    }
  }
  await settleAll(stage);
  assert.equal(engine.animatedEmojiController.isPlaying("web-curve"), false, "a settled burst gives its slot back");
  assert.equal(layer.children.length, 0, "and unmounts its particles");
  h.cleanup();
});

test("the payload is rendered exactly as sent, glyph for glyph", () => {
  const h = harness();
  const sent = "👍🏽";
  const stage = h.mount({ text: sent, messageKey: "web-payload" });
  const texts = [];
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(walk);
    for (const child of node.children ?? []) {
      if (typeof child === "string") texts.push(child);
      else walk(child);
    }
  };
  walk(stage);
  assert.equal(texts.filter((value) => value === sent).length, 1, "the emoji is the string that was sent, modifiers included");
  assert.equal(texts.filter((value) => value === "👍").length, 0, "not normalised for the reader's sake");
  h.cleanup();
});

test("a repeated emoji runs one coordinated gesture with a stagger", () => {
  const h = harness();
  const stage = h.mount({ text: "🎉🎉", messageKey: "web-repeat" });
  h.enter();
  const animations = animationsOf(stage).filter((a) => a.record.options.delay !== undefined && a.record.frames.length === engine.getEmojiAnimationSpec("🎉").keyframes.length);
  assert.equal(animations.length, 2, "one burst per glyph");
  assert.deepEqual(animations.map((a) => a.record.options.delay), [0, 140]);
  h.cleanup();
});

test("at most three bursts run in a thread, and the fourth waits for a slot", async () => {
  const rows = ["web-a", "web-b", "web-c", "web-d"].map((key) => {
    const h = harness();
    const stage = h.mount({ text: "😂", messageKey: key });
    h.enter(stage);
    return { h, key, stage };
  });
  try {
    const playing = rows.filter(({ key }) => engine.animatedEmojiController.isPlaying(key));
    assert.equal(playing.length, 3, "three at once, whatever the thread holds");
    assert.equal(animationsOf(rows[3].stage).length, 0, "the fourth has not started anything");
    /* A freed slot is handed to the row that was waiting, rather than the
       queue being a list of messages that will never animate. */
    await settleAll(rows[0].stage);
    assert.equal(engine.animatedEmojiController.isPlaying("web-d"), true, "and it plays rather than being lost");
  } finally {
    for (const { h } of rows) h.cleanup();
  }
});

test("a flick holds the burst back; settling the list releases the one it stopped on", async () => {
  const h = harness();
  const stage = h.mount({ text: "😂", messageKey: "web-scroll" });
  h.flick();
  h.enter();
  assert.equal(engine.animatedEmojiController.isPlaying("web-scroll"), false, "no motion while the transcript is moving under the finger");
  await h.settle();
  assert.equal(engine.animatedEmojiController.isPlaying("web-scroll"), true, "and it starts once the reader has stopped");
  h.cleanup();
});

test("scrolling away stops what is running, and coming back replays it", () => {
  const h = harness();
  const stage = h.mount({ text: "🥳", messageKey: "web-offscreen" });
  h.enter();
  assert.equal(animationsOf(stage).length > 0, true);
  h.leave();
  const cancelled = animationsOf(stage).reduce((total, animation) => total + animation.record.cancelled, 0);
  assert.ok(cancelled > 0, "offscreen rows do not keep burning frames");
  assert.equal(engine.animatedEmojiController.isPlaying("web-offscreen"), false);
  h.enter();
  assert.equal(engine.animatedEmojiController.isPlaying("web-offscreen"), true, "a deliberate scroll-back is an intentional revisit");
  h.cleanup();
});

test("a hidden tab stops the engine instead of animating in the background", () => {
  const h = harness();
  const stage = h.mount({ text: "😂", messageKey: "web-hidden" });
  h.enter();
  h.hide();
  const cancelled = animationsOf(stage).reduce((total, animation) => total + animation.record.cancelled, 0);
  assert.ok(cancelled > 0, "a burst never runs where nobody can see it");
  assert.equal(h.stats().scrollListener, true);
  h.cleanup();
  assert.equal(h.stats().scrollListener, false, "and its scroll listener leaves with it");
});

test("unmount releases the observer, the listeners and the registration", () => {
  const h = harness();
  h.mount({ text: "😂", messageKey: "web-unmount" });
  assert.equal(h.stats().observers, 1, "one observer serves the whole thread");
  h.cleanup();
  assert.equal(h.stats().disconnected, 1, "and it is gone when the last row is");
  assert.equal(h.stats().listeners, 0, "no document listener is stranded");
  assert.equal(engine.animatedEmojiController.entryCount(), 0, "no controller entry is stranded either");
});

test("with the preference off, nothing moves and none of the machinery exists", () => {
  const before = engine.animatedEmojiController.entryCount();
  const h = harness({ enabled: false });
  const rendered = h.mount({ text: "😂", messageKey: "web-off" });
  /* OFF MEANS STILL. The row used to be handed to `EmojiPulse`, whose pop is a
     scale-and-rotate wiggle — so "animations off" produced a shake and nothing
     else, which is precisely the report this work started from. */
  assert.equal(rendered.tag, "span");
  assert.equal(rendered.attributes["data-animated-emoji"], "still", "a still row, labelled as one");
  assert.equal(rendered.children[0].children[0], "😂", "and the payload is untouched");
  assert.equal(animationsOf(rendered).length, 0, "no animation of any kind");
  assert.equal(h.stats().observers, 0, "no observer");
  assert.equal(h.stats().scrollListener, false, "no scroll listener");
  assert.equal(engine.animatedEmojiController.entryCount(), before, "no registration");
  h.cleanup();
});

test("a message that is not emoji-only stays exactly as it was", () => {
  /* A caption with an emoji in it is a caption. (A lone 🙂 used to be in this
     list because the bespoke engine had no kinematics for it; the Noto layer
     animates every emoji it knows, so 🙂 is now a row that plays — see the next
     test — and only text-with-emoji and punctuation stay still.) */
  for (const text of ["hello 😂", "😂!", "call me 😭"]) {
    const h = harness();
    const rendered = h.mount({ text, messageKey: `web-static-${text.length}${text}` });
    assert.equal(rendered.tag, "span", `${text} is a still row`);
    assert.equal(rendered.attributes["data-animated-emoji"], "still");
    /* The payload is parsed out of the rendered text, so selection, search and
       screen readers still see exactly what was sent. */
    assert.ok(JSON.stringify(rendered.children).includes(text.slice(0, 5)));
    assert.equal(h.stats().observers, 0);
    h.cleanup();
  }
});

test("an emoji with no bespoke spec still animates: the artwork is the animation", () => {
  /* The whole point of the Noto layer: 🙂, 🫠 and 🥹 animate because Google
     drew them, not because we authored kinematics. This row renders a stage
     rather than falling straight through to the pulse. */
  for (const text of ["🙂", "🫠"]) {
    const h = harness();
    const rendered = h.mount({ text, messageKey: `web-noto-${text}` });
    assert.equal(rendered.tag, "span", `${text} is an animated stage`);
    assert.match(String(rendered.className), /animated-emoji-stage/);
    h.cleanup();
  }
});

test("reduced motion softens the engine; the animation switch is what decides playback", async () => {
  /* The engine's half of the contract is unchanged: under a reduced-motion
     request it plays one slow pulse instead of the authored curve, and the
     faces that read badly when moved are held still (`plays: false`). */
  const sob = engine.resolveAnimatedEmojiPlayback(engine.getEmojiAnimationSpec("😭"), true);
  assert.equal(sob.plays, false, "a sob is not a thing to move when motion is unwanted");

  /* The row's half changed deliberately. `artworkWanted` used to re-check the
     media query, so a person who turned Animated Emojis ON — the switch that
     exists for exactly this — still got no clip and only the softened pulse.
     The switch is the only gate now, and it already defaults to off under
     reduced motion. */
  const sobbing = harness({ reduced: true, enabled: false });
  const still = sobbing.mount({ text: "😭", messageKey: "web-reduced-static" });
  assert.equal(still.attributes["data-animated-emoji"], "still", "switch off: a still sob");
  assert.equal(sobbing.stats().observers, 0);

  const laughing = harness({ reduced: true });
  const stage = laughing.mount({ text: "😂", messageKey: "web-reduced-gentle" });
  assert.equal(stage.attributes["data-animated-emoji"], "laugh-tears");
  laughing.enter();
  const animations = animationsOf(stage);
  const spec = engine.getEmojiAnimationSpec("😂");
  assert.ok(animations[0].record.options.duration > spec.durationMs, "softer means slower than the full curve");
  assert.equal(animations[0].record.frames.length, 3, "one pulse, not the authored seven-key jiggle");
  const layer = stage.children.find((child) => child && child.tag === "svg");
  assert.equal(layer.children.length, 1, "one particle");
  await settleAll(stage);
  sobbing.cleanup();
  laughing.cleanup();
});
