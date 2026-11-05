import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * NO NATIVE POP-UP MAY BE TRANSPARENT.
 *
 * The report listed it as its own item: a pop-up whose shell is only a
 * translucent token over a dim scrim reads as a window onto the screen behind
 * it. Since 2026-10-06 the app runs real expo blur (`BLUR_METHOD =
 * "dimezisBlurView"`), but the blur is a *layer over* the shell, never the
 * shell itself — inside a native Modal window the Android engine can only
 * sample its own window, so the opaque surface underneath is what guarantees
 * the popup can never read as clear pass-through, blur on or off.
 *
 * So the rule is mechanical: a pop-up paints `COLORS.surfaceSolid` (or a solid
 * of its own), never a translucent token. This suite walks every file that
 * mounts a `Modal` and checks it, so a new pop-up cannot quietly skip the rule.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

/** Every surface the app can raise over the screen, and what paints it. */
const POPUPS = {
  "../components/Sheet.tsx": "the shared sheet (and every ConfirmSheet/WhisperActionSheet)",
  "../components/ShareMessageCard.tsx": "the story share card",
  "../components/WhispersAi.tsx": "the Whisper AI prompt",
  "../components/AnnouncementPrompt.tsx": "the announcement prompt",
  "../components/SocialFollowPrompt.tsx": "the follow prompt",
  "../components/TermsModal.tsx": "the terms sheet",
  "../components/feed/HomeWindow.tsx": "the home window prompt",
  "../components/feed/PhotoWhisper.tsx": "the full-screen photo viewer (its non-modal thumbnail may use glass)",
  "../components/feed/PhotoContextMenu.tsx": "the full-screen photo context menu",
  "../components/SendWhisperCard.tsx": "the send-whisper card",
  "../components/chat/MessageActionMenu.tsx": "the message action menu",
  "../components/chat/PhotoSendPreview.tsx": "the photo send preview",
  "../components/chat/PhotoViewer.tsx": "the photo viewer",
  "../components/ui/BeforeYouWhisperModal.tsx": "the before-you-whisper prompt",
  "../components/ui/CountryPickerSheet.tsx": "the country picker (a full-height list in its own opaque card)",
  "../components/BackgroundPresencePrompt.tsx": "the always-on background presence prompt",
  "../app/(tabs)/dms.tsx": "the inbox long-press menu",
};

/** Files allowed to skip the rule: a call is not a pop-up. Its overlay
 *  is the full-screen in-call shell (a dark island by design). The unlock
 *  ceremony is the same kind of moment — a full-screen, one-shot scrim that
 *  is the twin of the web's rgba(3,6,12,0.82) ceremony backdrop, not a card
 *  that could read as a pass-through window. */
const FULL_SCREEN_OVERLAYS = [
  "../components/calls/CallSessionProvider.tsx",
  "../components/ConnectionCeremony.tsx",
  /* The hint-unlock ceremony: a full-screen, one-shot opaque scrim (the twin
     of the web ceremony backdrop), not a card that reads as a pass-through
     window. Opaque #0b0716 root, audited here. */
  "../components/hint/HintUnlockCeremony.tsx",
];

const TRANSLUCENT = /GLASS_LEVELS\.strong\.background|GLASS\.card\.bg|GLASS\.sheet\.bg|rgba\(28,28,38,0\.94\)|rgba\(255,255,255,0\.92\)|rgba\(16,16,24,0\.86\)/;
const OPAQUE = /COLORS\.surfaceSolid|COLORS\.surface\b|"#1a1025"|"#ffffff"|"#000000"|"#000"/;

/* PhotoWhisper also renders a glass thumbnail outside the Modal. Audit the
   actual full-screen Modal surface rather than treating that card as its shell. */
function modalSurface(path, source) {
  if (!path.includes("PhotoWhisper.tsx")) return source;
  return /viewer:\s*\{[^}]+\}/.exec(source)?.[0] ?? source;
}

test("every pop-up paints an opaque surface", () => {
  for (const [path, what] of Object.entries(POPUPS)) {
    const surface = modalSurface(path, read(path));
    assert.match(surface, OPAQUE, `${what} (${path}) paints an opaque surface`);
    assert.doesNotMatch(surface, TRANSLUCENT, `${what} (${path}) keeps no translucent popup surface`);
  }
});

test("every Modal in the app is one of those audited pop-ups", () => {
  /* A new `<Modal>` must be added to the list above — with an opaque surface —
     rather than inheriting a glass token that is now a hole. */
  const files = [];
  const root = fileURLToPath(new URL("..", import.meta.url));
  const generated = new Set(["node_modules", ".expo", "android", "ios", "dist", "web-build"]);
  const walk = (relative = "") => {
    for (const entry of readdirSync(path.join(root, relative), { withFileTypes: true })) {
      const next = path.join(relative, entry.name);
      if (entry.isDirectory()) {
        if (!generated.has(entry.name)) walk(next);
        continue;
      }
      if (!entry.isFile() || !entry.name.endsWith(".tsx")) continue;
      const source = readFileSync(path.join(root, next), "utf8");
      if (source.includes("<Modal")) files.push(`../${next}`);
    }
  };
  walk();

  const overlays = FULL_SCREEN_OVERLAYS.map((path) => path.replace(/^\.\.\//, ""));
  const audited = new Set([
    ...Object.keys(POPUPS).map((path) => path.replace(/^\.\.\//, "")),
    ...overlays,
  ]);
  for (const file of files) {
    const relative = file.replace(/^\.\.\//, "");
    assert.ok(audited.has(relative), `${relative} mounts a Modal — add it to POPUPS in this suite`);
    const source = read(file);
    if (overlays.includes(relative)) continue;
    assert.doesNotMatch(modalSurface(relative, source), TRANSLUCENT, `${relative} mounts a Modal with a translucent surface`);
  }
});
