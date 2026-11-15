// Photo editor pins: real filters, real geometry, wired controls.
//
// The WhatsApp-style editor (components/chat/PhotoSendPreview.tsx) must not
// regress into decoration: every toolbar control has a working handler,
// filters are real colour matrices shared by preview and baked output, the
// HD toggle changes the upload pipeline's actual bytes, and camera captures
// land in the same editor as gallery picks.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { PHOTO_FILTERS, composeMatrices, filterMatrixString, grayscaleMatrix, photoFilterById, saturateMatrix } from "../lib/photoFilters.ts";
import { ASPECT_PRESETS, QUALITY_PROFILES, clampFreeCropPan, computeCropRect, computeFreeCropRect, pointsToPath } from "../lib/photoEdit.ts";

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
const editor = read("components/chat/PhotoSendPreview.tsx");
const conversation = read("app/conversation.tsx");
const dms = read("lib/dms.ts");

test("filters are real 4x5 colour matrices with an honest Original", () => {
  for (const filter of PHOTO_FILTERS) {
    assert.equal(filter.values.length, 20, `${filter.id} is a 4x5 matrix`);
    assert.deepEqual([...filter.values.slice(15)], [0, 0, 0, 1, 0], `${filter.id} keeps alpha untouched`);
  }
  // "Original" must be the identity — selecting it changes no pixel.
  assert.deepEqual([...photoFilterById("none").values], [
    1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0,
  ]);
  // Mono is a true luminance grayscale: identical rows, Rec.601 weights.
  const mono = grayscaleMatrix();
  assert.deepEqual(mono.slice(0, 5), [0.299, 0.587, 0.114, 0, 0]);
  assert.deepEqual(mono.slice(0, 5), mono.slice(5, 10));
  // Saturation at 1 is identity; Noir (contrast over mono) stays grayscale.
  assert.deepEqual(saturateMatrix(1).slice(0, 5), [1, 0, 0, 0, 0]);
  const noir = photoFilterById("noir").values;
  assert.deepEqual([...noir.slice(0, 3)], [...noir.slice(5, 8)]);
  // Composition order matters and is honoured (sepia after identity = sepia).
  assert.deepEqual(composeMatrices(photoFilterById("sepia").values, photoFilterById("none").values).slice(0, 5), [...photoFilterById("sepia").values.slice(0, 5)]);
  assert.equal(filterMatrixString("mono").split(" ").length, 20);
  assert.equal(photoFilterById("does-not-exist").id, "none");
});

test("aspect crops are the largest centred rect, and quality tiers are real", () => {
  assert.deepEqual(computeCropRect(4000, 3000, 1), { originX: 500, originY: 0, width: 3000, height: 3000 });
  assert.deepEqual(computeCropRect(3000, 4000, 16 / 9), { originX: 0, originY: 1156, width: 3000, height: 1688 });
  assert.equal(computeCropRect(1600, 900, 16 / 9), null, "already at ratio: no crop");
  assert.equal(computeCropRect(1600, 900, null), null, "Original: no crop");
  assert.equal(computeCropRect(0, 900, 1), null);
  assert.ok(ASPECT_PRESETS.some((preset) => preset.ratio === null), "an Original preset exists");

  // The HD toggle must change bytes: wider cap, gentler compression.
  assert.ok(QUALITY_PROFILES.hd.maxWidth > QUALITY_PROFILES.standard.maxWidth);
  assert.ok(QUALITY_PROFILES.hd.compress > QUALITY_PROFILES.standard.compress);
  assert.ok(QUALITY_PROFILES.standard.compress > 0 && QUALITY_PROFILES.hd.compress <= 1);
  assert.equal(pointsToPath([]), "");
  assert.equal(pointsToPath([{ x: 1, y: 2 }, { x: 3.04, y: 4 }]), "M 1.0 2.0 L 3.0 4.0");
});

test("free crop maps exactly the visible window back to source pixels", () => {
  // 1000x1000 photo in a 400x200 canvas: contain fit is 200x200, centred.
  const atRest = { canvasW: 400, canvasH: 200, imageW: 1000, imageH: 1000 };
  assert.equal(computeFreeCropRect({ ...atRest, scale: 1, tx: 0, ty: 0 }), null, "Apply at rest is a no-op, never a surprise");
  // 2x zoom crops the centred horizontal band: 1000 wide, 500 tall.
  assert.deepEqual(
    computeFreeCropRect({ ...atRest, scale: 2, tx: 0, ty: 0 }),
    { originX: 0, originY: 250, width: 1000, height: 500 }
  );
  // Panned right by 100pt at 2x: the window shows the left 750 source px.
  assert.deepEqual(
    computeFreeCropRect({ ...atRest, scale: 2, tx: 100, ty: 0 }),
    { originX: 0, originY: 250, width: 750, height: 500 }
  );
  // Degenerate inputs refuse rather than crash.
  assert.equal(computeFreeCropRect({ ...atRest, scale: NaN, tx: 0, ty: 0 }), null, "a broken scale falls back to 1 — the window shows everything");
  assert.equal(computeFreeCropRect({ canvasW: 0, canvasH: 200, imageW: 1000, imageH: 1000, scale: 1, tx: 0, ty: 0 }), null);
  // The pan clamp keeps at least a thumb-width of photo in the window.
  assert.equal(clampFreeCropPan(10_000, 200, 400), 260);
  assert.equal(clampFreeCropPan(-10_000, 200, 400), -260);
  assert.equal(clampFreeCropPan(50, 200, 400), 50, "inside the limits the pan is untouched");
});

test("every editor control is wired to a working handler — no decoration", () => {
  // Bake + manipulate + save are real native calls, not stubs.
  assert.match(editor, /captureRef\(canvasRef as React\.RefObject<View>/);
  assert.match(editor, /manipulateAsync\(baseUri, safeActions/);
  /* every crop is clamped to the bitmap right before the native call */
  assert.match(editor, /const clamped = clampCropRect\(action\.crop, dims\.w, dims\.h\);/);
  assert.match(editor, /requestPermissionsAsync\(true\)/);
  assert.match(editor, /Asset\.create\(composed\.uri\)/);
  assert.match(editor, /FeColorMatrix type="matrix" values=\{filterMatrixString\(filterId\)\}/);
  // Each toolbar action exists with an accessible name (the toolbarButton
  // factory receives the label; close/send declare theirs inline).
  for (const label of ["Save photo to gallery", "Crop and rotate", "Add a sticker", "Add text", "Draw on photo"]) {
    assert.ok(editor.includes(`"${label}"`), `editor exposes ${label}`);
  }
  assert.ok(editor.includes('accessibilityLabel="Close photo editor"'));
  /* The coin charge is NOT surfaced in the preview (owner decision
     2026-10-24): the balance is checked before the editor opens. */
  assert.ok(editor.includes('accessibilityLabel="Send photo"'));
  assert.doesNotMatch(editor, /coinCost/, "no coin charge anywhere in the editor");
  /* The WhatsApp gesture set works because the Modal carries its own RNGH
     root — gestures are dead inside a bare Modal, which is why the pencil
     drew nothing and nothing could be dragged. */
  assert.match(editor, /<GestureHandlerRootView/);
  assert.match(editor, /Gesture\.Pinch\(\)/);
  assert.match(editor, /Gesture\.Rotation\(\)/);
  assert.match(editor, /stickerSource\(/, "sticker art resolves through the bundled-asset map, never a bare web path");
  assert.match(editor, /computeFreeCropRect\(/, "free crop: pinch + pan, Apply bakes the visible window");
  assert.match(editor, /clampFreeCropPan\(/);
  assert.match(editor, /EMOJI_CHOICES/);
  /* The caption rides the keyboard on both platforms. */
  assert.match(editor, /keyboardHeight > 0 \? keyboardHeight : Math\.max\(insets\.bottom, 12\)/);
  // Crop panel offers geometry edits; rotation/flip go through the manipulator.
  assert.match(editor, /applyManipulation\(\[\{ rotate: 90 \}\]\)/);
  assert.match(editor, /applyManipulation\(\[\{ flip: FlipType\.Horizontal \}\]\)/);
  // Send is single-shot: a ref lock plus the busy flag stand in front of onSend.
  assert.match(editor, /if \(!photo \|\| sending \|\| busy \|\| preparing \|\| !editorReady \|\| !canvasReady \|\| sendLockRef\.current\) return;/);
  assert.match(editor, /onSend\(\{ \.\.\.composed, quality: canUseHD\(dims\?\.w, dims\?\.h\) \? quality : "standard" \}\)/);
});

test("the editor is themed, not a forced-black clone", () => {
  assert.match(editor, /backgroundColor: COLORS\.surfaceSolid/);
  assert.match(editor, /const styles = useStyles\(makeStyles\)/);
  assert.doesNotMatch(editor, /backgroundColor: "rgba\(0,0,0,0\.96\)"/);
  assert.doesNotMatch(editor, /color: "#FFFFFF", fontSize: 14, fontWeight: "900"/);
});

test("conversation routes gallery AND camera into the same editor + send path", () => {
  assert.match(conversation, /const openPhotoEditor = useCallback/);
  assert.match(conversation, /launchImageLibraryAsync/);
  assert.match(conversation, /requestCameraPermissionsAsync/);
  assert.match(conversation, /launchCameraAsync/);
  assert.match(conversation, /onLongPress=\{onCapturePhoto\}/);
  assert.match(conversation, /onSend=\{\(edited\) => void confirmSendPhoto\(edited\)\}/);
  assert.match(conversation, /quality: edited\?\.quality \?\? "standard"/);
  assert.match(conversation, /recipientLabel=\{name \?\? null\}/);
  assert.match(dms, /const profile = QUALITY_PROFILES\[input\.quality \?\? "standard"\];/);
  assert.match(dms, /prepareImage\(input\.image, \{ maxDim: profile\.maxWidth, quality: profile\.compress \}\)/);
  assert.match(dms, /prepared: true/);
});
