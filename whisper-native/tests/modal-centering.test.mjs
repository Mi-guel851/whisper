import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const terms = read("../components/TermsModal.tsx");
const intro = read("../components/ui/BeforeYouWhisperModal.tsx");

test("the terms prompt stays centered and scrolls within short phone screens", () => {
  assert.match(terms, /<ScrollView[\s\S]*?contentContainerStyle=\{\[[\s\S]*?styles\.centerContent/);
  assert.match(terms, /centerContent: \{[\s\S]*?flexGrow: 1,[\s\S]*?alignItems: "center",[\s\S]*?justifyContent: "center"/);
  assert.match(terms, /paddingTop: Math\.max\(insets\.top, 20\), paddingBottom: Math\.max\(insets\.bottom, 20\)/);
  assert.match(terms, /entering=\{FadeIn\.duration\(110\)\}/);
  assert.doesNotMatch(terms, /SlideInDown|SlideOutDown/);
});

test("the Before You Whisper intro is also viewport-centered with a bounded scroll surface", () => {
  assert.match(intro, /maxHeight: Math\.max\(200, height \* 0\.8\)/);
  assert.match(intro, /alignItems: "center", justifyContent: "center"/);
});
