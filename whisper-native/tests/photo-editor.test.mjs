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
import { ASPECT_PRESETS, QUALITY_PROFILES, computeCropRect, pointsToPath } from "../lib/photoEdit.ts";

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

test("every editor control is wired to a working handler — no decoration", () => {
  // Bake + manipulate + save are real native calls, not stubs.
  assert.match(editor, /captureRef\(canvasRef as React\.RefObject<View>/);
  assert.match(editor, /manipulateAsync\(baseUri, actions/);
  assert.match(editor, /requestPermissionsAsync\(true\)/);
  assert.match(editor, /Asset\.create\(composed\.uri\)/);
  assert.match(editor, /FeColorMatrix type="matrix" values=\{filterMatrixString\(filterId\)\}/);
  // Each toolbar action exists with an accessible name (the toolbarButton
  // factory receives the label; close/send declare theirs inline).
  for (const label of ["Save photo to gallery", "Crop and rotate", "Add a sticker", "Add text", "Draw on photo"]) {
    assert.ok(editor.includes(`"${label}"`), `editor exposes ${label}`);
  }
  assert.ok(editor.includes('accessibilityLabel="Close photo editor"'));
  assert.ok(editor.includes("accessibilityLabel={`Send photo, ${coinCost} coins`}"));
  // Crop panel offers geometry edits; rotation/flip go through the manipulator.
  assert.match(editor, /applyManipulation\(\[\{ rotate: 90 \}\]\)/);
  assert.match(editor, /applyManipulation\(\[\{ flip: FlipType\.Horizontal \}\]\)/);
  // Send is single-shot: a ref lock plus the busy flag stand in front of onSend.
  assert.match(editor, /if \(!photo \|\| sending \|\| busy \|\| sendLockRef\.current\) return;/);
  assert.match(editor, /onSend\(\{ \.\.\.composed, quality \}\)/);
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
  assert.match(dms, /\{ resize: \{ width: profile\.maxWidth \} \}/);
});
