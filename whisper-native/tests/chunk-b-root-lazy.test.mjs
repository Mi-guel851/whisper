import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

/* Chunk B — root import graph. Drawer/prompts/AI/call already load
 * behind eligibility (LazyRootOverlays/GlobalWhispersAi); these are the
 * remaining graphs a logged-out or first-frame launch must not evaluate:
 * Google sign-in, login activity, background prefetch, the feed-like
 * intent executor and the tab-swipe navigator. */
test("root layout does not statically import deferrable graphs", () => {
  const layout = read("../app/_layout.tsx");
  for (const mod of [
    "@/lib/googleAuth",
    "@/lib/loginActivity",
    "@/lib/prefetch",
    "@/lib/feedIntents",
    "@/components/TabSwipeNavigator",
  ]) {
    assert.doesNotMatch(
      layout,
      new RegExp(`^import (?!type)[^;]*from "${mod.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`, "m"),
      `${mod} must load lazily, not with the root module`,
    );
    assert.doesNotMatch(layout, new RegExp(`^import "${mod.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}";`, "m"));
  }
  assert.match(layout, /require\("@\/lib\/googleAuth"\)/);
  assert.match(layout, /require\("@\/lib\/prefetch"\)/);
  assert.match(layout, /registerLazyIntentKind\("feed\.like"/);
});

test("intent queue loads a lazy executor on record and on flush", () => {
  const queue = read("../lib/intentQueue.ts");
  assert.match(queue, /export function registerLazyIntentKind/);
  assert.match(queue, /ensureExecutor\(kind\);/, "record path loads before the no-executor guard");
  assert.match(queue, /for \(const intent of queue\) ensureExecutor\(intent\.kind\);/, "flush path loads persisted kinds");
});
