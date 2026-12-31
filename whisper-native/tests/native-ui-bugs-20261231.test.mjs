import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/** Guards for the 2026-12-31 screenshot bug batch. */
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const code = (path) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

test("1: minimized call pill is not retained by MotionPresence", () => {
  const provider = code("../components/calls/CallSessionProvider.tsx");
  assert.doesNotMatch(provider, /surface\.kind === "none"\) return <MotionPresence>/);
  assert.match(provider, /showPill \? <InCallPill/);
  const modal = code("../components/SpringModal.tsx");
  assert.match(modal, /setTimeout\(complete, 450\)/, "retained overlays force-complete");
});

test("2: backdrop is a single translucent dim, never stacked black", () => {
  /* 2026-12-31: the blur plate itself was the black wall. Popups now dim
     with the one scrim token and no blur overlay at all. */
  const host = code("../components/PopupBackdropHost.tsx");
  assert.match(host, /backgroundColor: POPUP_SCRIM/);
  assert.doesNotMatch(host, /<BlurView|<NativeBlurView|blurTargetTag=/);
  assert.match(code("../lib/popupBackdrop.ts"), /POPUP_SCRIM = "rgba\(0,0,0,0\.5\)"/);
  assert.doesNotMatch(code("../components/Sheet.tsx"), /backdropOpacity=\{/);
  assert.match(code("../lib/safeBlur.tsx"), /rgba\(0,0,0,0\.32\)/);
  assert.doesNotMatch(code("../lib/safeBlur.tsx"), /rgba\(0,0,0,0\.60\)/);
});

test("3: friends tab lists are keyed so cells cannot ghost across tabs", () => {
  const friends = code("../app/friends.tsx");
  for (const key of ["requests", "active", "discover"]) assert.match(friends, new RegExp(`key="${key}"`));
  assert.doesNotMatch(friends, /rgba\(18,18,24,0\.88\)/);
});

test("4: consent modal exits through retained outro, gated on first painted frame + prompts", () => {
  const gate = code("../components/TermsGate.tsx");
  assert.match(gate, /<MotionPresence>\{show && login \? <TermsModal/);
  assert.match(gate, /firstFramePainted && onDestination/, "consent waits for the painted destination, not a splash phase");
  assert.doesNotMatch(code("../components/TermsModal.tsx"), /MotionPresence/);
  assert.match(code("../components/BackgroundPresencePrompt.tsx"), /isTermsPromptOpen\(\) \|\| isIntroPromptPending\(\)/);
});

test("5: auth fields have a single focus stroke, web and native", () => {
  const css = read("../../app/globals.css");
  assert.match(css, /\.auth-shell :is\(button, a, label\.auth-check\):focus-visible/);
  assert.doesNotMatch(css, /0 0 0 3px var\(--auth-field-ring\)/);
  const input = code("../components/ui/GlowInput.tsx");
  assert.match(input, /underlineColorAndroid="transparent"/);
  assert.doesNotMatch(input, /onAuth && chrome\.solid \? "#22d3ee"/);
});

test("6: popups exit transitioning down", () => {
  assert.match(code("../components/NativeSheet.tsx"), /translateY: travel\.value \* heightShared\.value/);
  assert.match(code("../components/MorphSheet.tsx"), /leaving\.value \? \(1 - p\) \* Math\.max\(96, t\.height \* 0\.85\)/);
  assert.match(code("../lib/popupAnim.ts"), /translateY: \(1 - progress\.value\) \* 56/);
  assert.match(code("../components/SpringModal.tsx"), /shown \? 28 : Math\.max\(72, height \* 0\.45\)/);
});

test("7: chat tap navigates before bookkeeping; prewarm is single-flight", () => {
  const dms = code("../screens/InboxScreen.tsx");
  assert.ok(dms.indexOf("open();") < dms.indexOf("scheduleUiWork(() => {\n        clearUnread"), "push precedes deferred unread writes");
  assert.match(code("../lib/messageStore.ts"), /prewarmInFlight/);
  assert.match(dms, /router\.prefetch\(\{ pathname: "\/conversation"/);
});

test("8: toast pills are opaque", () => {
  assert.match(code("../lib/toast.tsx"), /backgroundColor: COLORS\.elevated/);
  assert.doesNotMatch(code("../lib/toast.tsx"), /rgba\(28,28,32,0\.86\)/);
  assert.match(read("../../components/ToastProvider.tsx"), /var\(--theme-surface-solid\)/);
});

test("9: emoji/sticker boards stay laid out and prewarmed", () => {
  const picker = code("../components/chat/MediaPicker.tsx");
  assert.match(picker, /ActivityPane/);
  assert.doesNotMatch(picker, /display: "none"/);
  assert.match(picker, /new Set\(\["emoji", "stickers", "created"\]\)/);
  assert.match(code("../components/chat/EmojiPanel.tsx"), /drawDistance=\{250\}/);
  assert.match(code("../components/chat/StickerPanel.tsx"), /drawDistance=\{340\}/);
});
