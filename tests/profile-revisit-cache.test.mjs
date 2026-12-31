import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

/* Regression: "the profile page keeps refreshing/reloading when I leave
   profile but stay on site then open it again". Root cause was empty
   initial state on every mount (Next unmounts on navigate-away, no
   keep-alive) with no cache between mounts: skeleton + session + profile
   + display-name + stats + tab + engagement queries replayed in full.
   The fix is the inbox instant-open pattern: session snapshot seeded
   synchronously, TTL, deduped silent revalidation, account-keyed. */

test("cache lib: TTL, dedupe, account-keyed entries", () => {
  const lib = read("lib/profilePageCache.ts");
  assert.match(lib, /PROFILE_REVALIDATE_MS = SWR_TTL\.page/, "30s page TTL via shared SWR cache");
  const swr = read("lib/swrCache.ts");
  assert.match(swr, /page: 30_000/);
  assert.match(swr, /const inflight = new Map/);
  assert.match(swr, /if \(pending\) return pending;/, "in-flight dedupe");
  assert.match(lib, /profileCacheFresh/);
});

test("own profile seeds instantly and never skeletons on revisit", () => {
  const page = read("app/profile/page.tsx");
  assert.match(page, /peekProfileCache<OwnProfileSnapshot>\(`own-profile:\$\{uid\}`\)/);
  assert.match(page, /useState\(!seeded\)/, "skeleton only when cold");
  assert.match(page, /profileCacheFresh\(cached\)/, "fresh snapshot skips refetch");
  assert.match(page, /revalidateProfileCache<OwnProfileSnapshot \| null>/, "stale revalidates silently, deduped");
  assert.match(page, /getCachedSession\(\)/, "no serial session round trip");
  assert.match(page, /initial=\{reduced \|\| seeded \? false : "hidden"\}/, "no stagger replay on revisit");
  assert.match(page, /savedScroll/, "scroll preserved across leaving/returning");
  assert.doesNotMatch(page, /supabase\.auth\.getSession\(\)/);
});

test("stats, content tabs and people profile seed from the same cache", () => {
  const shared = read("components/profile/ProfileShared.tsx");
  assert.match(shared, /peekProfileCache<ProfileStats>\(`profile-stats:\$\{profileId\}`\)/);
  assert.match(shared, /if \(profileCacheFresh\(cached\)\) return;/);

  const content = read("components/profile/ProfileContent.tsx");
  assert.match(content, /profile-content-tab:\$\{profileId\}/, "last tab preserved");
  assert.match(content, /contentKey\(profileId, lastTab\)/, "rows seeded on revisit");
  assert.match(content, /contentKey\(profileId, next\)/, "tab switch seeds synchronously");
  assert.doesNotMatch(content, /setRows\(\[\]\);\n    setTab\(next\);/, "tab switch never blanks to skeleton when cached");

  const people = read("app/people/[profileId]/ClientPage.tsx");
  assert.match(people, /people-profile:\$\{viewer\}:\$\{subjectId\}/, "viewer+subject keyed");
  assert.match(people, /useState\(!seed\?\.value\)/, "no skeleton on seeded revisit");
  assert.match(people, /if \(seededHere && profileCacheFresh\(seed\)\) return;/);
});

test("native profile already cache-first with throttled focus revalidation", () => {
  const native = read("whisper-native/screens/profile/ProfileScreen.tsx");
  assert.match(native, /peekProfileCache/);
  assert.match(native, /shouldRevalidate\(focusLoadedAt\.current, 15_000\)/);
});
