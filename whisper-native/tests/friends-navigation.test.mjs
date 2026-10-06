import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const friends = read("../app/friends.tsx");
const discover = read("../app/(tabs)/discover.tsx");

test("Discover reuses the Friends route and passes the requested tab", () => {
  assert.match(discover, /if \(pathname === "\/friends"\) router\.navigate\(\{ pathname: pathname as never, params \} as never\)/);
  assert.match(discover, /onPress=\{\(\) => openHref\("\/friends\?tab=discover"\)\}/);
  assert.match(friends, /useLayoutEffect\(\(\) => \{\s*const requested = typeof params\.tab === "string" \? params\.tab : undefined/);
});

test("the Friends shell paints immediately while first-load sections show inline progress", () => {
  assert.doesNotMatch(friends, /if \(loading\) return <LoadingScreen/);
  assert.match(friends, /loading \? \(\s*<View style=\{styles\.discoverLoading\}>\s*<Spinner color=\{COLORS\.cyan\} \/>/);
  assert.match(friends, /loading \|\| discoverLoading \?/);
});
