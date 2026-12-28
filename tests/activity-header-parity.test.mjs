/**
 * THE ACTIVITY HEADER IS ONE HEADER, ON TWO SURFACES.
 *
 * Report (2026-11-18): "the activity text header in the native app is still not
 * behaving aligned like web and in placement". It wasn't — the phone centred
 * "Activity" in a single row between a back chevron and an overflow button,
 * above a subtitle that never changed ("Press & hold to select multiple") and
 * said something the web page does not say at all.
 *
 * `app/notifications/page.tsx` arranges it differently, and that arrangement is
 * the design:
 *
 *   row 1   back chip                     (its own line)
 *   row 2   ghost medallion · Activity    (LEFT aligned, beside the medallion)
 *           "Press and hold a whisper to select several, then delete them
 *            together."                  (only on the whispers half, only when
 *                                         there is something to select)
 *   row 3   Whispers | Alerts              (under both, and aligned to the same
 *                                         16px left edge)
 *
 * These pins hold the app to that: the same sentence, the same condition, the
 * same medallion, the same left edge, and the back affordance above the title
 * rather than beside it. Cosmetic drift is cheap to introduce and hard to
 * notice — which is why this file exists rather than a comment.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

const web = read("app/notifications/page.tsx");
const native = read("whisper-native/app/(tabs)/notifications.tsx");

const HINT = "Press and hold a whisper to select several, then delete them together.";

/* ── the sentence ────────────────────────────────────────────────────── */

assert.ok(web.includes(HINT), "the web page still carries the selection hint");
assert.ok(
  native.includes(HINT),
  "the app carries the same sentence, word for word — not a paraphrase"
);
assert.doesNotMatch(
  native,
  /Press & hold to select multiple/,
  "the old app-only wording is gone (it described a gesture the web never names that way)"
);

/* ── the condition ───────────────────────────────────────────────────── */

/* Web: `{notifications.length > 0 && tab === "whispers" ? ...}` */
assert.match(web, /notifications\.length > 0 && tab === "whispers" \? \(/);
/* Native: the same two facts, in the app's own state names. */
assert.match(
  native,
  /\{tab === "whispers" && whispers\.length > 0 \? \(\s*<Text style=\{styles\.subtitle\}>\{ACTIVITY_SELECT_HINT\}<\/Text>/,
  "the hint shows on the whispers half, and only when there is something to select"
);

/* ── the arrangement ─────────────────────────────────────────────────── */

/* The title is left-aligned beside a medallion, never centred in the row. */
assert.doesNotMatch(native, /headingCenter/, "the centred heading column is gone");
assert.doesNotMatch(
  native.slice(native.indexOf("title: {"), native.indexOf("title: {") + 160),
  /textAlign: "center"|alignSelf: "center"/,
  "the title is not centred"
);
assert.match(native, /headingLead: \{ flexDirection: "row", alignItems: "center", gap: 12 \}/);
assert.match(native, /headingText: \{ flex: 1, minWidth: 0, gap: 2 \}/);

/* The medallion is the web's: a 44pt pink-tinted tile with the ghost in it. */
assert.match(native, /headingMedallion: \{[\s\S]{0,180}width: 44,[\s\S]{0,60}height: 44,/);
assert.match(native, /withAlpha\(COLORS\.pink, 0\.13\)/);
assert.match(native, /withAlpha\(COLORS\.pink, 0\.24\)/);
/* 2026-12-28: the tinted medallion glyph is the vector ghost now — the brand mark
   is a gradient bitmap and cannot inherit the pink ink this tile is built on. */
assert.match(native, /<NotificationGhost size=\{20\} color=\{COLORS\.pink\} \/>/);
assert.match(web, /<Ghost size=\{20\} strokeWidth=\{2\.1\} \/>/, "the web medallion draws the same ghost at the same size");

/* Back affordance ABOVE the title row, as the web has it — not squeezed into
   the same line as the title, which is what pushed the title off-centre and
   made the whole header read as misaligned. */
const bar = native.indexOf("styles.headingBar");
const lead = native.indexOf("styles.headingLead");
assert.ok(bar > 0 && lead > bar, "the back/actions bar is its own row above the heading");
assert.ok(
  native.indexOf("<BackButton") > bar && native.indexOf("<BackButton") < lead,
  "the back button lives in that bar, above the title"
);

/* One left edge for the header and the segmented control underneath it. */
assert.match(native, /heading: \{ paddingHorizontal: 16, paddingBottom: 12, gap: 10 \}/);
assert.match(native, /segmented: \{\s*flexDirection: "row",\s*marginHorizontal: 16,/);

console.log("activity-header-parity: ok");
