import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const map = require("../shared/fluentEmojiMap.json");
const BASE = "https://cdn.jsdelivr.net/gh/microsoft/fluentui-emoji@main/assets";

function key(emoji) {
  let out = "";
  for (const character of emoji) {
    const codePoint = character.codePointAt(0);
    if (codePoint === 0xfe0f || codePoint === 0xfe0e) continue;
    out += codePoint.toString(16);
  }
  return out;
}

function url(emoji) {
  const path = map[key(emoji)];
  return path ? `${BASE}/${path}` : null;
}

test("glossy artwork is keyed without variation selectors", () => {
  assert.equal(key("❤️"), "2764");
  assert.equal(url("❤️"), url("❤"));
  assert.match(url("😂"), /face_with_tears_of_joy_3d\.png$/);
  assert.match(url("👍🏻"), /thumbs_up_3d_light\.png$/);
  assert.match(url("😊"), /smiling_face_with_smiling_eyes_3d\.png$/);
});

test("glyphs the glossy set does not draw fall back to the font", () => {
  assert.equal(url("🇳🇬"), null);
  assert.equal(url("1️⃣"), null);
  assert.equal(url("👨‍👩‍👧‍👦"), null);
  assert.equal(url(""), null);
});
