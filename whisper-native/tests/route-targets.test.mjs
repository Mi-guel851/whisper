/*
 * EVERY DESTINATION MUST EXIST.
 *
 * The reported navigation defect was not only a duplicate highlight: a route
 * that is pushed but never registered opens Expo Router's not-found screen, or
 * — when the push replaces the current screen — an empty window. `"/guidelines"`
 * was exactly that: a real push, with no `app/guidelines.tsx`, from the
 * "Whisper before you speak" sheet and from Settings' rules link.
 *
 * This suite derives the route table from the filesystem (the only source of
 * truth Expo Router has) and checks every static destination in the app against
 * it. It fails on the route equivalent of a dead link, which is the class of
 * defect that one careful grep does not reliably catch.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".expo" || entry === "android" || entry === "ios") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const appFiles = walk(join(ROOT, "app")).filter((file) => file.endsWith(".tsx") && !file.endsWith(".d.ts"));
const routeFiles = appFiles.filter(
  (file) => !/[/\\](_layout|\+not-found|\+html)\.tsx$/.test(file)
);

/** `app/(tabs)/feed.tsx` → `/feed`; `app/u/[username].tsx` → `/u/[username]`. */
function routeOf(file) {
  let route = relative(join(ROOT, "app"), file).replace(/\\/g, "/").replace(/\.tsx$/, "");
  /* Groups may be the first segment, where there is no leading slash yet. */
  route = route.replace(/(^|\/)\([^)]*\)(?=\/|$)/g, "").replace(/^\//, "");
  if (route === "index") return "/";
  if (route.endsWith("/index")) route = route.slice(0, -"/index".length);
  return route.startsWith("/") ? route : `/${route}`;
}

const ROUTES = new Set(routeFiles.map(routeOf));

/** Groups are invisible to the router, so `/(tabs)/feed` and `/feed` are one route. */
function normalise(target) {
  const [pathOnly] = target.split("?");
  const [clean] = pathOnly.split("#");
  return (clean || "/").replace(/\/\([^)]*\)/g, "");
}

/**
 * A target resolves when a route has the same shape: literal segments compare
 * literally, `[param]` accepts anything, and a `${…}` hole accepts anything.
 */
function resolves(target) {
  const segments = normalise(target).split("/").filter(Boolean);
  for (const route of ROUTES) {
    const expected = route.split("/").filter(Boolean);
    if (expected.length !== segments.length) continue;
    if (expected.every((segment, index) => segment.startsWith("[") || segment === segments[index])) {
      return route;
    }
  }
  return null;
}

/** Every JS/TS source outside tests, the web app and the build output. */
const sources = walk(ROOT)
  .filter((file) => /\.(ts|tsx|js|jsx|mjs)$/.test(file))
  .filter((file) => !/[/\\](tests|scripts)[/\\]/.test(file))
  .filter((file) => !/[/\\](node_modules|android|ios|\.expo)[/\\]/.test(file));

function destinations() {
  const found = [];
  const patterns = [
    /* router.push("/x"), router.replace(`/x/${id}`), router.dismissTo("/x") */
    /router\.(?:push|replace|navigate|dismissTo)\(\s*["'`](\/[^"'`]*)/g,
    /* router.push({ pathname: "/x", … }) and <Link href="/x"> */
    /pathname:\s*["'`](\/[^"'`]*)/g,
    /href=\{?["'`](\/[^"'`]*)/g,
    /* redirect("/x") from the route guards */
    /\bredirect\(\s*["'`](\/[^"'`]*)/g,
  ];
  for (const file of sources) {
    const text = readFileSync(file, "utf8");
    for (const pattern of patterns) {
      pattern.lastIndex = 0;
      let match;
      while ((match = pattern.exec(text))) {
        const target = match[1];
        if (target.startsWith("/_")) continue;
        if (target.includes("…")) continue;
        found.push({ file: relative(ROOT, file), target });
      }
    }
  }
  return found;
}

test("the route table comes from the filesystem and is not empty", () => {
  assert.ok(ROUTES.size > 50, `expected the app's route files, found ${ROUTES.size}`);
  for (const expected of ["/feed", "/notifications", "/conversation", "/settings", "/u/[username]", "/topic/[topic]"]) {
    assert.ok(ROUTES.has(expected), `${expected} should be a route`);
  }
});

test("every static destination in the app resolves to a route file", () => {
  const all = destinations();
  assert.ok(all.length > 40, `expected to find navigation call sites, found ${all.length}`);
  const broken = all.filter(({ target }) => !resolves(target));
  assert.deepEqual(
    [...new Set(broken.map(({ file, target }) => `${file} → ${target}`))],
    [],
    "these pushes land on no screen"
  );
});

test("template destinations resolve up to their dynamic segment", () => {
  const all = destinations().filter(({ target }) => target.includes("${"));
  for (const { file, target } of all) {
    const prefix = target.slice(0, target.indexOf("${"));
    /* `/conversation/` or `/u/` — the parent route must exist. */
    assert.ok(
      resolves(prefix.replace(/\/$/, "")) || resolves(`${prefix}[x]`),
      `${file} → ${target} has no matching route`
    );
  }
});

test("the ROUTES table only names screens that exist", () => {
  const source = readFileSync(join(ROOT, "constants/routes.ts"), "utf8");
  const table = source.slice(source.indexOf("export const ROUTES"), source.indexOf("} as const;"));
  const values = [...table.matchAll(/:\s*['"](\/[^'"]*)['"]/g)].map((match) => match[1]);
  assert.ok(values.length > 20, `expected the constants table, found ${values.length} entries`);
  for (const value of values) {
    assert.ok(resolves(value), `ROUTES points at ${value}, which is not a screen`);
  }
});

test("/guidelines is not a route, and nothing pushes it any more", () => {
  /* The guidelines live at app/community-guidelines.tsx. Pinning the negative
     stops a future copy of the old path from silently reopening the bug. */
  assert.equal(resolves("/guidelines"), null);
  const hits = sources.filter((file) => readFileSync(file, "utf8").includes('"/guidelines"'));
  assert.deepEqual(hits.map((file) => relative(ROOT, file)), []);
  /* The guidelines now live at /legal?slug=guidelines; app/community-guidelines
     stays as a redirect for old links. Nothing hand-writes the old path. */
  const settings = readFileSync(join(ROOT, "app/settings.tsx"), "utf8");
  assert.match(settings, /router\.push\(\{ pathname: "\/legal", params: \{ slug: "guidelines" \} \}\)/);
  const redirect = readFileSync(join(ROOT, "app/community-guidelines.tsx"), "utf8");
  assert.match(redirect, /<Redirect href=\{\{ pathname: "\/legal", params: \{ slug: "guidelines" \} \}\} \/>/,
    "the legacy path only redirects");
});

test("a cold /call has an exit instead of a blank window", () => {
  /* `app/call.tsx` renders null and exists only to drain an old deep link. With
     nothing on the stack, `router.back()` is a no-op — the reader was left
     staring at an empty window. It must fall back to the dock. */
  const call = readFileSync(join(ROOT, "app/call.tsx"), "utf8");
  assert.match(call, /router\.canGoBack\(\)/);
  assert.match(call, /returnToTab\("feed"\)/);
  assert.match(call, /status !== "idle" && !call\.minimized/);
});

test("back gestures leave a call rather than ending it", () => {
  /* Navigation is not a hang-up: the screen is a view of the session, and the
     session is above the navigator. A screen-level pop must not call hangUp. */
  const call = readFileSync(join(ROOT, "app/call.tsx"), "utf8");
  assert.doesNotMatch(call, /hangUp\(/);
  const provider = readFileSync(join(ROOT, "components/calls/CallSessionProvider.tsx"), "utf8");
  assert.doesNotMatch(provider, /router\.(?:push|replace)\("\/call"\)/);
});
