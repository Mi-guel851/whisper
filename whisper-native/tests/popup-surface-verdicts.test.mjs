import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { sep } from "node:path";

/**
 * EVERY POP-UP HAS A VERDICT — enforced, not narrated.
 *
 * Tier 1's other half is "replace `Modal` with a better surface". Some of those
 * `Modal`s *should* stay, and a migration that treats "still a Modal" as an
 * unfinished item is how a working centred dialog gets turned into a bottom
 * sheet by someone being tidy. So each remaining `Modal` here is classified,
 * with the reason, and a *new* `Modal` anywhere in the app fails this test
 * until someone writes down which class it belongs to.
 *
 * The classes:
 *
 *   sheet      a bottom-anchored panel — belongs on `Sheet` (measured FLIP or,
 *              once the gamma pool is compiled in, the native `FormSheet`).
 *   fullscreen a viewer or an immersive moment: photo, video, call, ceremony.
 *              A sheet would be the wrong control.
 *   card       a centred dialog. The web draws these as scaled-in cards; a
 *              bottom sheet is a different control, not an upgrade.
 *   banner     a full-width card on the bottom edge that is not draggable.
 *   primitive  a wrapper other surfaces are built from; it cannot paint its
 *              own backdrop because its caller decides when it exists.
 *   side       a panel that slides in from a horizontal edge.
 *   system     belongs to a third party (Paystack) or to the OTA prompt.
 */

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const source = (path) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const VERDICTS = {
  // The shared surfaces themselves.
  "components/Sheet.tsx": "sheet",
  "components/SpringModal.tsx": "primitive",
  // Centred dialogs — the web's scaled-in cards.
  "components/ui/CountryPickerSheet.tsx": "card",
  "components/ui/BeforeYouWhisperModal.tsx": "card",
  "components/WhispersAi.tsx": "card",
  "components/TermsModal.tsx": "card",
  "components/chat/ChatPrivacyNotice.tsx": "card",
  "components/AnnouncementPrompt.tsx": "card",
  "components/SocialFollowPrompt.tsx": "card",
  /* A full-width card pinned to the bottom edge: a banner, not a panel you
     grab and drag. It appears once, over whatever the user was doing, so it
     must not take the drag gesture or a grabber. */
  "components/BackgroundPresencePrompt.tsx": "banner",
  // Item-anchored or edge-anchored surfaces that are not bottom sheets.
  "screens/InboxScreen.tsx": "anchored",
  "components/feed/PhotoContextMenu.tsx": "anchored",
  "components/feed/HomeWindow.tsx": "side",
  // Viewers: an opaque, immersive moment. A sheet would be the wrong control.
  "components/feed/PhotoWhisper.tsx": "fullscreen",
  "components/chat/PhotoViewer.tsx": "fullscreen",
  "components/chat/PhotoSendPreview.tsx": "fullscreen",
  "components/calls/CallSessionProvider.tsx": "fullscreen",
  "components/ConnectionCeremony.tsx": "fullscreen",
  "components/hint/HintUnlockCeremony.tsx": "fullscreen",
  "components/ShareMessageCard.tsx": "fullscreen",
};

test("no component renders a bare Modal without a classified surface", () => {
  const files = new Set();
  for (const entry of ["app", "components", "lib"]) {
    /* Recursive readdir yields paths relative to the entry, separators included. */
    for (const name of readdirSync(new URL(`${entry}/`, root), { recursive: true })) {
      if (!/\.tsx$/.test(name)) continue;
      const path = `${entry}/${String(name).split(sep).join("/")}`;
      if (/<Modal[\s>]/.test(source(path))) files.add(path);
    }
  }
  const unclassified = [...files].filter((path) => !VERDICTS[path]);
  assert.deepEqual(unclassified, [], "classify the surface in this test before merging");
});

test("a card raised over the page opts into the shared backdrop", () => {
  /* The page is frosted once, in the main window. A full-screen viewer is the
     exception and it is not a loophole: an opaque viewer IS its own surface
     (audited by popup-opacity.test.mjs), so frosting the page behind it would
     be invisible work. `SpringModal` is a primitive — its caller owns that. */
  const BACKDROP_FREE = new Set(["fullscreen", "primitive", "system"]);
  const missing = Object.keys(VERDICTS)
    .filter((path) => !BACKDROP_FREE.has(VERDICTS[path]))
    .filter((path) => !/<PopupBackdrop/.test(source(path)) && !/PopupBackdropHost/.test(source(path)) && !/SpringModal as Modal/.test(source(path))); // SpringModal primitive takes the lease
  assert.deepEqual(missing, [], "a card must not dim the page on its own");
});

test("the bottom sheet is the only place a panel travels from the bottom edge", () => {
  /* `justifyContent: "flex-end"` inside a modal is how a bottom sheet gets
     faked by hand. A *card* that does that has drifted into being a sheet and
     should use one; a declared banner may, because it is pinned, not dragged. */
  const offenders = Object.keys(VERDICTS)
    .filter((path) => VERDICTS[path] === "card")
    .filter((path) => /justifyContent:\s*"flex-end"/.test(source(path)));
  assert.deepEqual(offenders, [], "a bottom-anchored card should be a <Sheet> or a declared banner");
  assert.equal(VERDICTS["components/BackgroundPresencePrompt.tsx"], "banner", "and the one banner says so");
});

test("an immersive viewer is never silently converted into a sheet", () => {
  for (const path of Object.keys(VERDICTS).filter((key) => VERDICTS[key] === "fullscreen")) {
    assert.doesNotMatch(source(path), /<Sheet\b/, `${path} is a viewer, not a panel`);
  }
});
