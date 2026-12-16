/**
 * TASK-30 BUBBLE-SYSTEM TEST — BEHAVIOR, WIRING, PARITY.
 *
 * The chat overhaul put every bubble decision into ONE shared geometry module
 * (whisper-native/lib/bubbleShape.ts) and mirrored its numbers in the web CSS.
 * Part 1 IMPORTS that module and checks the actual math (run with
 * `node --experimental-strip-types`). Part 2 pins the native wiring (position
 * chain, per-corner radii, meta inside the bubble, springed page sheets).
 * Part 3 pins the web parity (same 20/6/10/3 numbers in Tailwind classes,
 * quote upgrade, springed page modals).
 */
import { readFileSync } from "node:fs";
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import {
  BUBBLE_RADIUS,
  BUBBLE_GROUP_RADIUS,
  BUBBLE_PAD_H,
  BUBBLE_PAD_V,
  GROUP_GAP,
  GROUP_BREAK_GAP,
  MEDIA_RADIUS,
  QUOTE_RADIUS,
  QUOTE_STRIP,
  bubbleRadii,
  groupPositionOf,
  gapAbove,
} from "../whisper-native/lib/bubbleShape.ts";

describe("PART 1 — bubbleShape.ts BEHAVIOR (real import)", () => {
  it("constants are the WhatsApp-grade numbers", () => {
    assert.equal(BUBBLE_RADIUS, 20, "base corner radius must be 20 (WhatsApp is 18–22)");
    assert.equal(BUBBLE_GROUP_RADIUS, 6, "grouped join corner must be the subtle 6");
    assert.equal(GROUP_GAP, 3, "bubbles inside a run sit 3 apart");
    assert.equal(GROUP_BREAK_GAP, 10, "a new run starts 10 below");
    assert.equal(MEDIA_RADIUS, 16, "media inside the bubble is inset to 16");
    assert.equal(QUOTE_RADIUS, 12, "the quote panel has its own 12 radius");
    assert.equal(QUOTE_STRIP, 3, "the quote accent strip is 3 wide");
    assert.ok(BUBBLE_PAD_H >= 10 && BUBBLE_PAD_V >= 6, "text keeps breathing room");
  });

  it("groupPositionOf maps the neighbour pair to the four positions", () => {
    assert.equal(groupPositionOf(false, false), "single");
    assert.equal(groupPositionOf(false, true), "first", "no older same-sender → run opens here");
    assert.equal(groupPositionOf(true, true), "middle");
    assert.equal(groupPositionOf(true, false), "last", "no newer same-sender → run ends here");
  });

  it("a single bubble keeps all four corners at 20", () => {
    for (const mine of [true, false]) {
      assert.deepEqual(bubbleRadii("single", mine), {
        borderTopLeftRadius: 20,
        borderTopRightRadius: 20,
        borderBottomRightRadius: 20,
        borderBottomLeftRadius: 20,
      });
    }
  });

  it("keeps outgoing joins and fully rounds every incoming bubble", () => {
    // Mine (right): joins are the RIGHT corners.
    assert.equal(bubbleRadii("first", true).borderBottomRightRadius, BUBBLE_GROUP_RADIUS,
      "my first bubble joins the next one at its bottom-right");
    assert.equal(bubbleRadii("first", true).borderTopRightRadius, BUBBLE_RADIUS);
    assert.equal(bubbleRadii("first", true).borderBottomLeftRadius, BUBBLE_RADIUS);
    assert.equal(bubbleRadii("middle", true).borderTopRightRadius, BUBBLE_GROUP_RADIUS);
    assert.equal(bubbleRadii("middle", true).borderBottomRightRadius, BUBBLE_GROUP_RADIUS);
    assert.equal(bubbleRadii("middle", true).borderTopLeftRadius, BUBBLE_RADIUS);
    assert.equal(bubbleRadii("last", true).borderTopRightRadius, BUBBLE_GROUP_RADIUS,
      "my last bubble joins the one above at its top-right");
    assert.equal(bubbleRadii("last", true).borderBottomRightRadius, BUBBLE_RADIUS,
      "the FREE end of my run stays fully curved");
    // Incoming joins mirror outgoing joins on the sender's left side.
    assert.equal(bubbleRadii("first", false).borderBottomLeftRadius, BUBBLE_GROUP_RADIUS);
    assert.equal(bubbleRadii("middle", false).borderTopLeftRadius, BUBBLE_GROUP_RADIUS);
    assert.equal(bubbleRadii("middle", false).borderBottomLeftRadius, BUBBLE_GROUP_RADIUS);
    assert.equal(bubbleRadii("last", false).borderTopLeftRadius, BUBBLE_GROUP_RADIUS);
    // The opposite (non-sender) side NEVER tightens — no squared-off corners.
    for (const p of ["first", "middle", "last"]) {
      assert.equal(bubbleRadii(p, true).borderTopLeftRadius, BUBBLE_RADIUS);
      assert.equal(bubbleRadii(p, true).borderBottomLeftRadius, BUBBLE_RADIUS);
      assert.equal(bubbleRadii(p, false).borderTopRightRadius, BUBBLE_RADIUS);
      assert.equal(bubbleRadii(p, false).borderBottomRightRadius, BUBBLE_RADIUS);
    }
  });

  it("gapAbove: tight inside a run, wide at every run break", () => {
    assert.equal(gapAbove("single"), GROUP_BREAK_GAP);
    assert.equal(gapAbove("first"), GROUP_BREAK_GAP);
    assert.equal(gapAbove("middle"), GROUP_GAP);
    assert.equal(gapAbove("last"), GROUP_GAP);
  });
});

describe("PART 2 — NATIVE WIRING (app/conversation.tsx + sheets)", () => {
  let conversation, sheet, accountSheet, verificationSheet, morphSheet;
  before(() => {
    conversation = readFileSync("whisper-native/app/conversation.tsx", "utf8");
    sheet = readFileSync("whisper-native/components/Sheet.tsx", "utf8");
    accountSheet = readFileSync("whisper-native/screens/profile/AccountOptionsSheet.tsx", "utf8");
    verificationSheet = readFileSync("whisper-native/screens/profile/VerificationSheet.tsx", "utf8");
    morphSheet = readFileSync("whisper-native/components/MorphSheet.tsx", "utf8");
  });

  it("computes the position from both neighbours in render order", () => {
    assert.match(conversation, /groupPositionOf\(same\(older\), same\(newer\)\)/);
    assert.match(conversation, /const older = newestFirstRows\[index \+ 1\];/,
      "newest-first rows: the older neighbour is index+1");
    assert.match(conversation, /const newer = newestFirstRows\[index - 1\];/,
      "the newer neighbour is index-1");
    assert.match(conversation, /item\.kind === "message" &&\s*\n\s*other\?\.kind === "message" &&\s*\n\s*other\.message\.sender_id === item\.message\.sender_id/,
      "day dividers and call rows break grouping runs (kind check on both sides)");
    assert.match(conversation, /keyExtractor=\{transcriptKeyExtractor\}/, "stable ids remain the keys");
  });

  it("drives every corner from bubbleRadii and every gap from gapAbove", () => {
    assert.match(conversation, /bubbleRadii\(position, true\)/, "my bubbles");
    assert.match(conversation, /bubbleRadii\(position, false\)/, "their bubbles");
    assert.doesNotMatch(conversation, /borderTopLeftRadius: RADIUS\.xl,\s*\n\s*borderBottomRightRadius/,
      "the static two-corner look is gone");
    assert.match(conversation, /marginBottom: presentational \? 0 : gapAbove\(position\)/);
    assert.doesNotMatch(conversation, /marginBottom: tight \? 3 : 10/, "the old tight-gap prop is gone");
  });

  it("keeps timestamps INSIDE the bubble with a scrim chip on media", () => {
    assert.match(conversation, /const metaPlacement: "overlay" \| "chip" \| "inside" =\s*\n\s*photoVisible && !message\.content && !hasVoice\s*\n\s*\? "overlay"\s*\n\s*: bareEmoji \|\| \(isSticker && !message\.content\)\s*\n\s*\? "chip"\s*\n\s*: "inside";/);
    assert.match(conversation, /const metaInside =\s*\n\s*metaPlacement === "inside" && !inlineTextMeta \? \(/);
    assert.match(conversation, /const metaOverlay =\s*\n\s*metaPlacement === "overlay" \? \(/);
    assert.match(conversation, /styles\.metaChip\b/);
    assert.match(conversation, /rgba\(0,0,0,0\.45\)/, "the media chip rides its own scrim");
    assert.match(conversation, /metaOverlay=\{metaOverlay\}/, "BubbleBody receives the overlay chip");
    assert.doesNotMatch(conversation, /styles\.metaRow\b/,
      "no meta row left outside the bubble where it could land on the wallpaper");
  });

  it("upgrades the quoted-reply panel to a contained WhatsApp-style quote", () => {
    assert.match(conversation, /borderLeftWidth: QUOTE_STRIP/);
    assert.match(conversation, /borderRadius: QUOTE_RADIUS/);
    assert.match(conversation, /maxWidth: "100%",\s*\n\s*alignSelf: "stretch"/,
      "the quote is contained by the bubble, never overflowing it");
  });

  it("account options use a center sheet; verification pages use an interruptible spring", () => {
    assert.match(sheet, /variant\?: "center" \| "sheet" \| "page"/);
    assert.match(sheet, /<MorphSheet fill=\{variant === "page"\}/);
    /* b009d92a unified every dialog onto the one iOS popup spring — morph,
       sheet, modal and this page transform share SPRINGS.popup, so a retarget
       mid-flight stays interruptible on the same physics. */
    assert.match(morphSheet, /withSpring\(visible \? 1 : 0, SPRINGS\.popup, done\)/,
      "the page transform uses the shared spring and can be retargeted");
    assert.match(morphSheet, /const reduced = useReducedMotion\(\)/);
    assert.match(accountSheet, /variant="center"/);
    assert.match(verificationSheet, /variant="page"/);
  });
});

describe("PART 3 — WEB PARITY (chat page + modals)", () => {
  let page, globals, modal, motion, optionsSheet, verification;
  before(() => {
    page = readFileSync("app/chat/[conversationId]/page.tsx", "utf8");
    globals = readFileSync("app/globals.css", "utf8");
    modal = readFileSync("components/Modal.tsx", "utf8");
    motion = readFileSync("lib/motion.ts", "utf8");
    optionsSheet = readFileSync("components/profile/ProfileOptionsSheet.tsx", "utf8");
    verification = readFileSync("components/verification/VerificationModal.tsx", "utf8");
  });

  it("mirrors the shared geometry: 20px corners, 6px sender-side joins", () => {
    assert.match(page, /groupPosition =/);
    assert.match(page, /isGroupStart && isGroupEnd \? "single" : isGroupStart \? "first" : isGroupEnd \? "last" : "middle"/);
    assert.match(page, /"rounded-\[20px\] rounded-br-\[6px\]"/, "my first joins bottom-right");
    assert.match(page, /"rounded-\[20px\] rounded-tr-\[6px\] rounded-br-\[6px\]"/, "my middle joins both right corners");
    assert.match(page, /\? "rounded-\[20px\] rounded-tr-\[6px\]"/, "my last joins top-right only");
    assert.match(page, /"rounded-\[20px\] rounded-bl-\[6px\]"/, "their first joins bottom-left");
    assert.match(page, /"rounded-\[20px\] rounded-tl-\[6px\] rounded-bl-\[6px\]"/, "their middle joins both left corners");
    assert.match(page, /\? "rounded-\[20px\] rounded-tl-\[6px\]"/, "their last joins top-left only");
    assert.doesNotMatch(page, /tailCorner/, "the wrong-end tail rule is deleted");
    assert.equal(page.match(/\$\{bubbleCorners\}/g)?.length, 2, "sticker and message bubbles both use it");
  });

  it("mirrors the shared spacing: 10px at every run break, 3px inside a run", () => {
    assert.match(page, /isGroupStart \? "mt-2\.5" : "mt-\[3px\]"/);
    assert.doesNotMatch(page, /isGroupStart \? "mt-3" : "mt-0\.5"/);
  });

  it("quotes are contained, rounded panels with a clamped preview", () => {
    assert.match(page, /chat-quote mb-2 block w-full line-clamp-2 rounded-xl py-1\.5 pl-2\.5 pr-2/);
    assert.doesNotMatch(page, /chat-quote mb-2 block w-full truncate rounded-sm/,
      "the single-line truncated flat quote is gone");
    assert.match(globals, /\.chat-quote \{[\s\S]*?border-radius: 12px/, "QUOTE_RADIUS mirrored in CSS");
    assert.match(globals, /border-left: 3px solid var\(--theme-accent-purple\)/, "accent strip kept");
  });

  it("timestamps stay inside bubbles (text) and on scrims (stickers/media)", () => {
    assert.match(page, /chat-meta float-right ml-2 mt-1\.5/, "text meta floats inside the bubble");
    assert.match(page, /chat-meta flex items-center justify-end gap-1 px-2 py-1/,
      "gif/media meta sits inside the media bubble");
    assert.match(page, /chat-meta mt-1 flex items-center justify-end gap-1 text-\[10px\] leading-none/,
      "media receipts stay inside the media bubble");
    assert.doesNotMatch(page, /chat-meta mt-1 text-left\b/, "no bare left meta under bubbles");
  });

  it("verification pages spring; account options remain a centered modal", () => {
    assert.match(motion, /export const pageSpringUp = sheetUp;/);
    assert.match(motion, /visible: \{ y: 0, opacity: 1, transition: SPRING_VARIANTS\.sheet \}/);
    assert.match(motion, /exit: \{ y: "100%", opacity: 0, transition: SPRING_VARIANTS\.sheet \}/);
    assert.match(modal, /variant\?: "center" \| "sheet" \| "fullscreen" \| "page"/);
    assert.match(modal, /variant === "page" \? pageSpringUp/);
    assert.match(modal, /variant === "fullscreen" \|\| variant === "page"/);
    assert.match(globals, /\.modal-page-body \{[\s\S]*?overflow-y: auto/, "page bodies scroll");
    assert.match(optionsSheet, /variant=\{mode === "own" \? "center" : "sheet"\}/);
    assert.match(optionsSheet, /modal-page-body/);
    assert.match(verification, /variant="page"/);
    assert.match(verification, /verification-panel modal-page-body/);
  });
});
