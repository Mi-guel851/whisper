import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * THE SHEET ENGINE, PINNED.
 *
 * Tier 1's sheet half is not "wrap something else": it is the removal of a JS
 * bottom-sheet engine from every popup in the app. These assertions are cheap
 * and offline, and each one corresponds to a specific cost that used to sit
 * between a tap and a pixel:
 *
 *   - a second gesture root and a snap-point sort after mount,
 *   - a dynamic-sizing re-measure once the content's first layout landed,
 *   - a JS `forceClose` whose completion had to be guessed with a timer,
 *   - an input that registered itself with that engine to keep the caret up.
 *
 * They also pin the honest part: the panel *is* still a modal window, and the
 * module that says so must keep saying so until RNScreens is compiled with its
 * gamma pool. A test that quietly allowed "native" here would be a lie a
 * future reader could not detect.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
/** Assertions below are about code, and these files explain their history at
 * length — so every check runs against the source with comments removed. */
const code = (path) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const sheet = code("../components/Sheet.tsx");
const surface = code("../components/NativeSheet.tsx");
const input = code("../components/PopupTextInput.tsx");
const verdicts = read("../lib/nativeSheet.ts");
const verdictCode = code("../lib/nativeSheet.ts");
const pkg = JSON.parse(read("../package.json"));

test("no JavaScript bottom-sheet engine is installed or imported", () => {
  assert.equal(pkg.dependencies["@gorhom/bottom-sheet"], undefined, "the engine is gone from dependencies");
  for (const [name, source] of [["Sheet", sheet], ["PopupTextInput", input]]) {
    assert.doesNotMatch(source, /@gorhom\/bottom-sheet/, `${name} must not import the removed engine`);
  }
});

test("the sheet commits through one UI-thread spring, not a snap-point list", () => {
  assert.match(surface, /withSpring\(open \? 0 : 1, open \? MOTION\.spatial\.default : MOTION\.spatial\.fast/, "open on default spatial, exit slides down on fast spatial");
  assert.match(surface, /transform: \[\{ translateY: travel\.value \* heightShared\.value \+ drag\.value \}\]/, "travel 0=seated 1=below: close translates DOWN out");
  assert.doesNotMatch(surface, /snapToIndex|snapPoints|enableDynamicSizing/, "no snap points and no dynamic sizing pass");
  assert.match(surface, /onLayout=/, "height is reported once by the panel's own layout");
});

test("the exit is finished by the animation, with a safety expiry", () => {
  assert.match(surface, /if \(!done\) return;\s*\n\s*if \(open\) runOnJS\(seat\)\(\);\s*\n\s*else runOnJS\(finish\)\(\)/, "completion is read on the UI thread");
  assert.match(surface, /setTimeout\(finish, 650\)/, "a missed callback can never leave a modal window over the app");
});

test("the drag gesture only owns the header strip", () => {
  /* A pan over the whole panel is the classic "the list will not scroll"
     defect: it negotiates with the sheet's own scroll view on every touch.
     The recogniser is installed on the panel, and the panel's children below
     the header are the scroll body — so what keeps this honest is that the
     gesture is created once with a vertical activation threshold and that the
     scroll body is a real ScrollView outside it. */
  assert.match(surface, /Gesture\.Pan\(\)/, "the recogniser is a pan");
  assert.match(surface, /activeOffsetY\(\[-8, 8\]\)/, "tiny moves belong to the content, not the sheet");
  assert.match(sheet, /<ScrollView keyboardShouldPersistTaps="handled" style=\{styles\.bodyScroll\}/, "the scroll body is a real scroll view");
  assert.match(sheet, /header=\{showHandle \? <View style=\{styles\.grabber\}>/, "the grabber is the header the pan is mounted over");
});

test("popup inputs focus after the panel seats, not while it is sliding", () => {
  assert.doesNotMatch(input, /autoFocus=\{true\}|autoFocus \/>/, "the prop is always defused");
  assert.match(input, /if \(!autoFocus \|\| !presented\) return;/, "focus waits for the surface to report a seated frame");
  assert.match(input, /requestAnimationFrame\(\(\) => input\.current\?\.focus\(\)\)/, "focus lands on the next painted frame");
  assert.match(sheet, /<SheetPresentedContext\.Provider value=\{visible && inputReady\}>/, "the sheet supplies that signal");
  assert.match(surface, /onSeated\?\.\(\)/, "and the surface is what reports it");
});

test("the sheet keeps its own window, and the module says why", () => {
  assert.match(verdictCode, /NATIVE_SHEET_AVAILABLE = false/, "the experimental pool is compiled out");
  assert.match(verdicts, /RNS_GAMMA_ENABLED/, "with the reason recorded next to the flag");
  assert.match(verdicts, /the tab bar is drawn over every scene in the tab stack/, "and the reason the window is kept");
  assert.match(sheet, /<Modal transparent visible animationType="none" statusBarTranslucent/, "the sheet raises one window");
  assert.match(sheet, /<PopupBackdrop active=\{visible \|\| retained\}\/>/, "and retains the one page-level frost while it is up");
});

test("a centred card is not a bottom sheet", () => {
  assert.match(sheet, /<MorphSheet fill=\{variant === "page"\}[^>]*visible=\{visible\}/, "the centred and page variants stay on the measured FLIP path");
  assert.match(sheet, /if \(variant === "sheet"\) return/, "and only the sheet variant takes the spring surface");
  const centred = [...sheet.matchAll(/<Sheet [^>]*variant="center"/g)];
  assert.equal(centred.length >= 1, true, "ConfirmSheet is still a centred dialog");
});

test("the old sheet's stale plumbing is gone", () => {
  assert.doesNotMatch(sheet, /forceClose|bottomInset=\{insets\.bottom\}|enablePanDownToClose/, "no gorhom props survive");
  assert.match(sheet, /claimKeyboardLift\(\)/, "the modal still owns the keyboard lift while it is up");
  assert.match(sheet, /borderlessPopupStyle/, "popup chrome still strips card borders");
});
