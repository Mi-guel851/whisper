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
  assert.match(nativeChat, /playScreenEffectForMessage\(body, \{ isNew: true \}\);/);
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

test("the artwork layer is bounded, and it is an image — not a player", () => {
  for (const [name, source] of [["web", webMessage], ["native", nativeMessage]]) {
    assert.match(source, /NOTO_EMOJI_PLAY_MS/, `${name} bounds the artwork window`);
    /* Web takes the WebP, native the GIF — same clip, the container each
       pipeline is guaranteed to animate (see `notoEmojiGifUrl`). */
    assert.match(source, /notoEmoji(?:Url|GifUrl)\(glyph, 512\)/, `${name} resolves each glyph's Noto file`);
    /* No frame loop: the decode is the platform's job. */
    assert.doesNotMatch(source, /requestAnimationFrame\(/, `${name} must not step frames by hand`);
    assert.doesNotMatch(source, /setInterval\(/, `${name} must not run an interval`);
  }
  assert.match(webMessage, /className="animated-emoji-artwork"/);
  assert.match(nativeMessage, /cachePolicy="disk"/, "native artwork is disk-cached");
  assert.match(nativeMessage, /contentFit="contain"/);
});

test("the artwork owns the animation; the bespoke engine is the fallback", () => {
  for (const [name, source] of [["web", webMessage], ["native", nativeMessage]]) {
    /* The gate is "is this message emoji and nothing else" — NOT the bespoke
       controller's budget/cooldown/spec, which is why 🙂 and 🫠 used to shake
       (or not move at all) instead of performing. */
    assert.match(source, /emojiOnlyRuns\(text\)/, `${name} decides from the payload, not the spec table`);
    assert.match(source, /const artworkWanted =/, `${name} names the gate`);
    /* The preference and the payload — nothing else. */
    const gate = source.slice(source.indexOf("const artworkWanted ="), source.indexOf("const artworkUrls"));
    assert.match(gate, /nimatedEmojisEnabled\(\)/, `${name} honours the preference`);
    assert.match(gate, /runs\.length > 0/, `${name} needs an emoji-only payload`);
    assert.doesNotMatch(gate, /playable|playback|\bspec\b/, `${name} does not ask the bespoke engine for permission`);
    /* Painted artwork hides the character and stands the engine down: no wobble
       behind a clip, and no worklets for a glyph nobody can see. */
    assert.match(source, /const \[painted, setPainted\]/, `${name} tracks what has painted`);
    assert.match(source, /artworkPainted/, `${name} reacts to it`);
    /* A 404 must leave the row as it was, not blank it. */
    assert.match(source, /dropArtwork|onError=\{\(\) => setArtworkVisible/, `${name} survives a missing file`);
  }
  /* Web: the character owns the box, the artwork is absolutely inside it, so
     nothing reflows when the clip loads or unmounts. */
  assert.match(webMessage, /className="animated-emoji-artwork"/);
  assert.match(webMessage, /transition-opacity/);
});

test("one visibility observer, many subscribers — the regression that hid the clip", () => {
  /* The shared observer used to hold ONE callback per element. The artwork and
     the bespoke engine both watch the same stage, so the second `watch()`
     replaced the first: the row never became "seen", the clip never mounted,
     and the only thing left on screen was the wobble. Silent, and it is exactly
     what "still not working" looked like. */
  assert.match(webMessage, /const watches = new Map<Element, Set<\(visible: boolean, ratio: number\) => void>>\(\);/);
  assert.match(webMessage, /if \(!subscribers\) \{\s*subscribers = new Set\(\);/);
  assert.match(webMessage, /for \(const subscriber of subscribers\) subscriber\(/);
  /* And the artwork must still play when there is no observer at all. */
  assert.match(webMessage, /typeof IntersectionObserver === "undefined"\) \{\s*setSeen\(true\);/);
});

test("the clip plays for its whole window — the glyph cannot come back over it", () => {
  /* The second half of the same outage: the window used to also require
     `painted.size < glyphs.length`, so the moment the last image loaded the
     characters un-hid *on top of a clip that had just started*. With a warm disk
     cache that is one frame. */
  for (const [name, source] of [["web", webMessage], ["native", nativeMessage]]) {
    const line = source.split("\n").find((row) => row.includes("const playingArtwork ="));
    assert.ok(line, `${name} declares the window`);
    assert.doesNotMatch(line, /painted\.size/, `${name} does not close the window on the paint count`);
    assert.match(source, /painted\.has\(/, `${name} still hides only the glyphs that painted`);
  }
});

test("native asks for the GIF: animated WebP is not guaranteed by a native pipeline", () => {
  /* Missing WebP animation support does not error — it shows frame one forever,
     which reads as "no animation at all". GIF is animated by Fresco, Glide and
     SDWebImage with no extra dependency. */
  assert.match(read("shared/notoEmoji.ts"), /export function notoEmojiGifUrl\(/);
  assert.match(nativeMessage, /notoEmojiGifUrl\(glyph, 512\)/);
  assert.match(read("whisper-native/components/chat/AnimatedEmoji.tsx"), /notoEmojiGifUrl\(emoji, 256\)/);
  /* Web keeps the smaller WebP: every browser we target animates it. */
  assert.match(webMessage, /notoEmojiUrl\(glyph, 512\)/);
});

test("the reaction strips are Noto artwork on both platforms", () => {
  assert.match(nativeMenu, /<AnimatedEmoji emoji=\{emoji\} size=\{30\} autoPlay loop enableTapToReplay=\{false\} \/>/);
  assert.match(webChat, /<AnimatedEmoji emoji=\{emoji\} size=\{30\} autoPlay loop enableTapToReplay=\{false\} \/>/);
  /* The picker must not fall back to a character when the artwork exists. */
  assert.doesNotMatch(webChat, /toggleReaction\(msg\.id, emoji\)\} className="text-lg/);
});

test("reaction badges are artwork at badge scale, once — never a looping row", () => {
  for (const [name, source] of [["web", webChat], ["native", nativeChat]]) {
    const site = source.search(/<AnimatedEmoji emoji=\{(?:emoji|chip\.emoji)\} size=\{18\}/);
    assert.ok(site > 0, `${name} badges draw the artwork at 18`);
    const after = source.slice(site, site + 160);
    assert.match(after, /autoPlay/, `${name} badge plays its one pass on arrival`);
    assert.doesNotMatch(after, /\bloop\b/, `${name} badge must not loop`);
    assert.match(after, /enableTapToReplay=\{false\}/, `${name} badge is not a control`);
  }
  /* The counts survive the artwork: a grouped reaction still says how many. */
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
