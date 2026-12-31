/**
 * Emoji must stay whole at every font scale and density.
 *
 * A box a couple of dp larger than the font size is what shaved the face on a
 * Redmi: the system font scale grows Text, not the view around it, and a
 * high-density bitmap already rounds past that box at the default size.
 * Android then clips the Text to its own advance width. The frame is the
 * square the glyph is actually drawn into.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { emojiFrame, emojiMaxBox, emojiSafeLineHeight } from "../lib/emojiFit.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("the frame grows with the font, shrinks with it, and always has slack", () => {
  const base = emojiFrame(52, 1);
  const large = emojiFrame(52, 1.6);
  const small = emojiFrame(52, 0.85);
  assert.ok(base.box > base.fontSize + 4, "default face has room on every side");
  assert.equal(base.lineHeight, base.box);
  assert.ok(large.box > base.box, "a larger system font grows the square");
  assert.ok(large.fontSize > base.fontSize);
  assert.ok(small.box < base.box, "a smaller system font shrinks the square");
  assert.ok(small.box > small.fontSize);
  for (const frame of [base, large, small, emojiFrame(16, 2), emojiFrame(32, 0.8)]) {
    assert.ok(frame.box >= frame.fontSize + 2, `slack at ${frame.fontSize}/${frame.box}`);
    assert.equal(frame.lineHeight, frame.box);
  }
});

test("a narrow screen caps the square without giving the slack back", () => {
  const fitted = emojiFrame(52, 3, 96);
  assert.equal(fitted.box, 96);
  assert.ok(fitted.fontSize <= 96 - 2);
  assert.equal(emojiFrame(52, 1, 0).box, emojiFrame(52, 1).box, "a non-positive cap is no cap");
  assert.equal(emojiMaxBox(0), undefined);
  const cap = emojiMaxBox(320);
  assert.ok(cap < 320);
  assert.ok(emojiFrame(52, 4, cap).box <= cap);
});

test("mixed text keeps a line box tall enough for a color emoji", () => {
  assert.equal(emojiSafeLineHeight(16), 24);
  assert.ok(emojiSafeLineHeight(14) / 14 >= 1.5);
});

test("chat draws the glyph into the fitted square, not a size+2 box", () => {
  const message = read("../components/chat/AnimatedEmojiMessage.tsx");
  assert.match(message, /emojiFrame/);
  assert.match(message, /allowFontScaling=\{false\}/);
  assert.match(message, /width: frame\.box, height: frame\.box/);
  assert.match(message, /flexWrap: "wrap"/);
  assert.doesNotMatch(message, /width: size \+ 2/);
  const screen = read("../app/conversation.tsx");
  assert.match(screen, /emojiSafeLineHeight\(TYPE\.titleMedium\.fontSize\)/);
  assert.match(screen, /headerWho: \{ flex: 1, minWidth: 0/);
  assert.match(screen, /flexWrap: "wrap", gap: 3, maxWidth: bubbleCap/);
  const panel = read("../components/chat/EmojiPanel.tsx");
  assert.match(panel, /emojiFrame\(GLYPH, fontScale, TILE_CAP\)/);
  assert.match(panel, /width: frame\.box, height: frame\.box/);
});
