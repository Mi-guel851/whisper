import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/**
 * THE CRASH SCREEN MAKES THE NEXT REPORT ACTIONABLE.
 *
 * The friend list still crashes with "undefined is not a function", and that
 * sentence is all anyone could get off the screen: the boundary logs the stack
 * to the console (invisible on a release phone) and paints only the message.
 * So the report that arrives names a symptom and no file — which is why the
 * cause is still open after a day of static analysis.
 *
 * The rule this pins: the stack is never painted unprompted (a crash screen
 * that opens on twenty frames is a crash screen nobody reads), and it is one
 * long-press away when someone wants to send it.
 */

const layout = readFileSync(new URL("../app/_layout.tsx", import.meta.url), "utf8");

test("the crash screen paints the message, not the stack", () => {
  const fallback = layout.slice(layout.indexOf("function ErrorFallback"), layout.indexOf("const makeErrorStyles"));
  assert.match(fallback, /\{message\}/, "the message is what the reader sees first");
  /* The frames render only behind the flag the long-press flips. */
  assert.match(fallback, /const \[showDetail, setShowDetail\] = React\.useState\(false\)/);
  assert.match(fallback, /\{developer && showDetail && frames\.length > 0 \?/);
  assert.match(fallback, /onLongPress=\{developer \? \(\) => setShowDetail\(\(open\) => !open\) : undefined\}/);
  /* Bounded: a stack is long, and the card is not a log viewer. */
  assert.match(fallback, /\.slice\(0, 10\)/);
  /* AND THE FRAMES ARE THE OPERATOR'S. A stack names files, routes and internal
     functions; that is a debugging aid for the two allowlisted accounts, not
     something the person holding a crashed phone should be able to open. See
     `lib/errors.ts` (`isDeveloperEmail`) and the suite in `error-gate.test.mjs`. */
  assert.match(fallback, /const developer = developerModeEnabled\(\);/);
  assert.match(fallback, /const frames = developer/);
  assert.match(fallback, /\{developer && report \? \(/);
});

test("the boundary hands the fallback the stack it captured", () => {
  assert.match(layout, /getDerivedStateFromError\(error: Error\)/);
  assert.match(layout, /detail=\{this\.state\.error\.stack \?\? ""\}/);
  assert.match(layout, /console\.error\("\[whisper\] RootErrorBoundary", error, info\.componentStack\)/);
});
