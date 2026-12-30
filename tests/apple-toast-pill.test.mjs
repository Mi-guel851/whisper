import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const script = (source, from, to) => {
  const start = source.indexOf(from);
  const end = to ? source.indexOf(to, start) : source.length;
  assert.ok(start >= 0 && end > start, `missing ${from}`);
  return source.slice(start, end);
};

test("web toasts render one Apple-style short opaque capsule", () => {
  const src = read("components/ToastProvider.tsx");
  assert.match(src, /const MAX_VISIBLE = 1;/);
  assert.match(src, /for \(const timer of timers\.current\.values\(\)\) clearTimeout\(timer\);/);
  assert.match(src, /fixed inset-x-0 bottom-0 z-\[9999\] flex justify-center/);
  assert.doesNotMatch(src, /sm:items-start/);

  const card = script(src, "function ToastCard({");
  assert.match(card, /inline-flex max-w-\[min\(22rem,calc\(100vw-2rem\)\)\]/);
  assert.match(card, /rounded-full/);
  assert.match(card, /truncate text-\[13px\]/);
  assert.match(card, /background: "var\(--theme-surface-solid\)"/); // opaque, no frosted blur
  assert.doesNotMatch(card, /backdropFilter/);
  assert.match(card, /aria-description=\{toast\.description\}/);
  // One capsule means no rail, no second line and no auto-dismiss progress bar.
  assert.doesNotMatch(card, /inset-y-0 left-0 w-\[3px\]/);
  assert.doesNotMatch(card, /toast\.description &&/);
  assert.doesNotMatch(card, /scaleX: 0/);
  assert.match(card, /size=\{15\}/);
});

test("native toasts render the same single short capsule", () => {
  const src = read("whisper-native/lib/toast.tsx");
  assert.match(src, /const MAX_PILL_WIDTH = 352;/);
  assert.match(src, /const MAX_VISIBLE = 1;/);
  assert.match(src, /placement: options\?\.placement \?\? "bottom"/);
  assert.match(src, /for \(const timer of timers\.current\.values\(\)\) clearTimeout\(timer\);/);
  assert.match(src, /borderRadius: 999/);
  assert.match(src, /minHeight: 38/);
  assert.match(src, /fontSize: 13/);
  assert.match(src, /numberOfLines=\{1\}/);
  assert.match(src, /backgroundColor: COLORS\.elevated/); // opaque pill, no frosted alpha
  assert.doesNotMatch(src, /rgba\(28,28,32,0\.86\)/);
  assert.doesNotMatch(src, /styles\.card/);
  assert.doesNotMatch(src, /styles\.subtlePill/);
  assert.doesNotMatch(src, /styles\.description/);
  assert.doesNotMatch(src, /progress.*scaleX/);
});

test("the share card's local inline notice is also a short hugging pill", () => {
  const src = read("components/ShareMessageCard.tsx");
  assert.match(src, /w-fit max-w-full items-center justify-center truncate rounded-full/);
});
