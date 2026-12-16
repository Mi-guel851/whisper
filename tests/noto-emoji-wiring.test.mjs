/**
 * The RCS emoji layer — wiring on BOTH platforms.
 *
 * The maths in `shared/notoEmoji.ts` and `shared/screenEffects.ts` is pinned by
 * `tests/screen-effects.test.mjs`. This file pins the part that is easy to lose
 * silently in a refactor: that the shared pieces are actually *used*, in the
 * right places, once each.
 *
 * What could regress without a failing test:
 *  - the overlay being mounted per message instead of once per screen, which
 *    turns a five-burst thread into five full-screen layers;
 *  - a trigger firing for old messages on open, or for my own socket echo;
 *  - the reaction strip falling back to plain `<Text>` glyphs;
 *  - the artwork layer losing its bounded window and holding decoders forever.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const count = (haystack, needle) => haystack.split(needle).length - 1;

const webChat = read("app/chat/[conversationId]/page.tsx");
const nativeChat = read("whisper-native/app/conversation.tsx");
const webMessage = read("components/chat/AnimatedEmojiMessage.tsx");
const nativeMessage = read("whisper-native/components/chat/AnimatedEmojiMessage.tsx");
const webStrip = read("components/chat/ScreenEffectOverlay.tsx");
const nativeStrip = read("whisper-native/components/chat/ScreenEffectOverlay.tsx");
const nativeMenu = read("whisper-native/components/chat/MessageActionMenu.tsx");

test("the overlay is mounted exactly once per screen, on both platforms", () => {
  assert.equal(count(webChat, "<ScreenEffectOverlay />"), 1, "web mounts the overlay once");
  assert.equal(count(nativeChat, "<ScreenEffectOverlay />"), 1, "native mounts the overlay once");
});

test("a sent message is the only 'new' message the composer can fire", () => {
  assert.match(webChat, /playScreenEffectForMessage\(content, \{ isNew: true \}\);/);
  assert.match(nativeChat, /playScreenEffectForMessage\(body,\s*\{isNew:true\}\);/);
});

test("an incoming message fires for the other side only — never my own echo", () => {
  for (const [name, source, guard] of [
    ["web", webChat, /if \(incoming\.sender_id !== session\?\.user\?\.id\) \{/],
    ["native", nativeChat, /if \(incoming\?\.id && incoming\.sender_id !== userId\) \{/],
  ]) {
    assert.match(source, guard, `${name} guards the realtime trigger by sender`);
    const guardIndex = source.search(guard);
    const after = source.slice(guardIndex, guardIndex + 400);
    assert.match(after, /playScreenEffectForMessage\(incoming\.content, \{ isNew: true \}\)/, `${name} fires inside the guard`);
  }
});

test("old messages never fire: nothing replays on hydrate", () => {
  /* The only two call sites are the send path and the realtime INSERT branch.
     A third one — a `useEffect` over the transcript, say — would celebrate a
     re-opened conversation. */
  for (const [name, source] of [["web", webChat], ["native", nativeChat]]) {
    assert.equal(count(source, "playScreenEffectForMessage("), 2, `${name} has exactly two trigger sites`);
  }
});

test("message artwork uses the same local Lottie catalogue and no glyph-wobble fallback", () => {
  for (const [name, source] of [["web", webMessage], ["native", nativeMessage]]) {
    assert.match(source, /emojiArtwork\(emoji\)/, `${name} matches exact supported artwork`);
    assert.match(source, /chatEmojiSequences\(text\)/, `${name} accepts only emoji-only messages`);
    assert.doesNotMatch(source, /requestAnimationFrame\(|setInterval\(|<EmojiPulse/, `${name} has no JS frame loop or shake fallback`);
  }
  assert.match(nativeMessage, /source=\{nativeEmojiSource\(artwork.id\)\}/);
  assert.match(nativeMessage, /loop=\{false\}/);
  assert.match(read("lib/emojiPlayback.ts"), /fetch\(`\/emoji-lottie\/\$\{id\}\.json`/);
  assert.match(read("shared/lottiePlayback.ts"), /maxActive = 2/);
});

test("the reaction strips are Noto artwork on both platforms", () => {
  /* Native gates autoplay on `reactionsReady` — the strip warms at touch-down
     (prefetchReactionEmojis) and opens its loops on the menu's own frame; the
     artwork itself is the same Noto file, looping, untappable. */
  assert.match(nativeMenu, /<AnimatedEmoji emoji=\{emoji\} size=\{30\} autoPlay=\{reactionsReady\} loop enableTapToReplay=\{false\} \/>/);
  assert.match(webChat, /<AnimatedEmoji emoji=\{emoji\} size=\{30\} autoPlay loop enableTapToReplay=\{false\} \/>/);
  /* The picker must not fall back to a character when the artwork exists. */
  assert.doesNotMatch(webChat, /toggleReaction\(msg\.id, emoji\)\} className="text-lg/);
});

test("reaction badges use bounded Lottie artwork and retain counts outside the player", () => {
  for (const [name, source] of [["web", webChat], ["native", nativeChat]]) {
    assert.match(source, /messageKey=\{`reaction:/, `${name} keeps a distinct playback identity for a reaction update`);
  }
  assert.match(webChat, /<AnimatedEmojiMessage text=\{emoji\}[^\n]*size=\{16\}/);
  assert.match(nativeChat, /<AnimatedEmojiMessage text=\{chip.emoji\}[^\n]*glyphSize=\{16\}/);
  assert.match(webChat, /tabular-nums/);
  assert.match(nativeChat, /styles\.reactionCount/);
});

test("both overlays are inert, pooled and above the thread", () => {
  for (const [name, source] of [["web", webStrip], ["native", nativeStrip]]) {
    /* Web declares it as the Tailwind class, native as the prop. Both mean the
       same thing: the layer can never eat a tap. */
    assert.match(source, /pointerEvents|pointer-events-none/, `${name} ignores touches`);
    assert.match(source, /999/, `${name} sits above every surface`);
    assert.match(source, /screenEffectParticles/, `${name} uses the shared recipe`);
    assert.match(source, /SCREEN_EFFECT_DURATION_MS/, `${name} uses the shared duration`);
  }
  assert.match(webStrip, /resetScreenEffectCooldown/, "web exposes a cooldown reset for tests");
});
