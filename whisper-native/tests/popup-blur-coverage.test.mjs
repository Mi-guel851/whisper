import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative) => fs.readFileSync(path.join(here, relative), "utf8");

/**
 * "All the pop-ups" means all of them — and since 2026-12-31 that means
 * one scrim and no blur. The lease is taken by the shared primitive
 * rather than remembered per caller, because a dialog added tomorrow
 * would otherwise ship without the dim; the host paints exactly one
 * rgba(0,0,0,0.5) film however many leases are outstanding. Blur stays
 * inside chat (the long-press menu frosts its own conversation).
 */

test("the shared dialog primitive retains the scrim lease for every popup", () => {
  const modal = read("../components/SpringModal.tsx");
  assert.match(modal, /import \{ retainPopupBackdrop \} from "@\/lib\/popupBackdrop"/);
  assert.match(modal, /usePopupBackdropLease\(\(shown \|\| retained\) && backdrop\)/);
  const lease = modal.slice(modal.indexOf("function usePopupBackdropLease"));
  assert.match(lease.slice(0, 200), /useEffect\(\(\) => \(shown \? retainPopupBackdrop\(\) : undefined\)/);
});

test("one lease is enough: the host renders a single scrim and no blur", () => {
  const layout = read("../app/_layout.tsx");
  assert.equal((layout.match(/<PopupBackdropHost/g) ?? []).length, 1, "exactly one scrim layer, mounted once");
  const host = read("../components/PopupBackdropHost.tsx");
  assert.match(host, /hasPopupBackdrop/, "the host reads the lease count");
  assert.match(host, /backgroundColor: POPUP_SCRIM/);
  assert.doesNotMatch(host, /<BlurView|<NativeBlurView|blurTargetTag=/, "no blur overlay on popups");
  assert.match(host, /pointerEvents="none"/, "the scrim can never block touches");
  assert.match(host, /forceReleasePopupBackdrops/, "backgrounding clears a stale scrim");
});

test("the chat reaction menu keeps its in-chat blur and opaque chrome", () => {
  const menu = read("../components/chat/MessageActionMenu.tsx");
  assert.match(menu, /<BlurView\s+allowLiveBlur\s+intensity=\{CONTEXT_BLUR_INTENSITY\}/);
  assert.match(menu, /blurMethod=\{BLUR_METHOD\}\s+autoUpdate=\{false\}/);
  const pill = menu.slice(menu.indexOf("const pill ="), menu.indexOf("const card ="));
  const card = menu.slice(menu.indexOf("const card ="), menu.indexOf("if (!mounted)"));
  for (const [name, source] of [["pill", pill], ["card", card]]) {
    assert.doesNotMatch(source, /<BlurView/, `${name} adds no second blur pass`);
  }
  assert.match(menu, /emojiPill:\s*\{[\s\S]*?backgroundColor: COLORS\.surfaceSolid/);
  assert.match(menu, /card:\s*\{[\s\S]*?backgroundColor: COLORS\.surfaceSolid/);
});

test("popups keep their own lease where they present outside the primitive", () => {
  for (const file of ["../components/Sheet.tsx"]) {
    assert.match(read(file), /PopupBackdrop/, `${path.basename(file)} retains a backdrop`);
  }
});
