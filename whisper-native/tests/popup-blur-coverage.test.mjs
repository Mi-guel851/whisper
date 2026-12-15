import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative) => fs.readFileSync(path.join(here, relative), "utf8");

/**
 * "All the pop-ups" means all of them. The blur is leased by the shared
 * primitive rather than remembered per caller, because a dialog added tomorrow
 * would otherwise ship without it — which is exactly how the reported popup
 * ended up as a film over a sharp page.
 */

test("the shared dialog primitive retains the backdrop blur for every popup", () => {
  const modal = read("../components/SpringModal.tsx");
  assert.match(
    modal,
    /import \{ retainPopupBackdrop \} from "@\/lib\/popupBackdrop"/,
    "SpringModal owns the lease"
  );
  assert.match(
    modal,
    /usePopupBackdropLease\(shown && backdrop\)/,
    "the lease follows the dialog's presented state, not its mount"
  );
  /* Released when the dialog closes: a lease that outlives the popup blurs the
     whole app forever, which is worse than no blur. */
  const lease = modal.slice(modal.indexOf("function usePopupBackdropLease"));
  assert.match(lease.slice(0, 200), /useEffect\(\(\) => \(shown \? retainPopupBackdrop\(\) : undefined\)/);
});

test("one lease is enough: the host renders a single blur for the whole app", () => {
  const layout = read("../app/_layout.tsx");
  const hosts = layout.match(/<PopupBackdropHost/g) ?? [];
  assert.equal(hosts.length, 1, "exactly one native blur layer, mounted once");

  const host = read("../components/PopupBackdropHost.tsx");
  assert.match(host, /hasPopupBackdrop/, "the host reads the lease count");
  assert.match(read("../lib/safeBlur.tsx"), /supportsNativeBlur\(Platform.OS, Platform.Version\)/, "old Android falls back rather than crashing");
  /* And the layer is a real frost, not a colour: the intensity is capped by the
     native view, so this stays subtle however many popups are open. */
  assert.match(host, /popupScrim|BlurView/);
  /* A dialog is static underneath: one native capture, not one per frame. */
  assert.match(host, /autoUpdate=\{false\}/);
});

test("the chat reaction menu keeps one native backdrop and opaque chrome", () => {
  const menu = read("../components/chat/MessageActionMenu.tsx");
  assert.match(menu, /<BlurView\s+allowLiveBlur\s+intensity=\{CONTEXT_BLUR_INTENSITY\}/);
  assert.match(menu, /blurMethod=\{BLUR_METHOD\}\s+autoUpdate=\{false\}/);
  const pill = menu.slice(menu.indexOf("const pill ="), menu.indexOf("const card ="));
  const card = menu.slice(menu.indexOf("const card ="), menu.indexOf("if (!mounted)"));
  for (const [name, source] of [["pill", pill], ["card", card]]) {
    assert.match(source, /blurMethod="none"/, `${name} adds no second blur pass`);
  }
  assert.match(menu, /emojiPill:\s*\{[\s\S]*?backgroundColor: COLORS\.surfaceSolid/);
  assert.match(menu, /card:\s*\{[\s\S]*?backgroundColor: COLORS\.surfaceSolid/);
});

test("popups keep their own lease where they present outside the primitive", () => {
  /* Sheets and prompts that do not go through SpringModal still retain one, so
     the two paths do not disagree about whether a popup is open. */
  for (const file of ["../components/Sheet.tsx", "../components/TermsModal.tsx"]) {
    const source = read(file);
    assert.match(source, /PopupBackdrop/, `${path.basename(file)} retains a backdrop`);
  }
});
