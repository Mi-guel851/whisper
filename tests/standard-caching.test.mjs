import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const swr = await import("../lib/swrCache.ts");

test("TTL classes: volatile < list < page < slow < static", () => {
  const t = swr.SWR_TTL;
  assert.ok(t.volatile < t.list && t.list < t.page && t.page < t.slow && t.slow < t.static);
  assert.equal(t.page, 30_000);
});

test("fresh entry skips network entirely; stale revalidates deduped", async () => {
  swr.clearSwrCache();
  swr.bindSwrAccount("u1");
  let loads = 0;
  const load = async () => { loads += 1; return loads; };
  const key = swr.swrKey("u1", "surface");
  assert.equal((await swr.swrLoad(key, "page", load)).value, 1);
  assert.equal((await swr.swrLoad(key, "page", load)).fromCache, true);
  assert.equal(loads, 1, "fresh revisit = zero DB queries");
  // Concurrent stale revalidations share one load.
  const [a, b] = await Promise.all([
    swr.revalidateSwr(key, load),
    swr.revalidateSwr(key, load),
  ]);
  assert.equal(a, b);
  assert.equal(loads, 2, "single-flight");
});

test("failed revalidation keeps painted data; invalidation drops it", async () => {
  const key = swr.swrKey("u1", "keep");
  swr.writeSwr(key, "painted");
  await assert.rejects(swr.revalidateSwr(key, async () => { throw new Error("offline"); }));
  assert.equal(swr.peekSwr(key)?.value, "painted");
  swr.invalidateSwr(key);
  assert.equal(swr.peekSwr(key), null);
});

test("account switch drops every private entry", () => {
  swr.writeSwr(swr.swrKey("u1", "private"), 1);
  swr.bindSwrAccount("u2");
  assert.equal(swr.peekSwr(swr.swrKey("u1", "private")), null);
  swr.bindSwrAccount(null);
});

test("bounded LRU", () => {
  swr.clearSwrCache();
  for (let i = 0; i < 260; i += 1) swr.writeSwr(`k${i}`, i);
  assert.equal(swr.peekSwr("k0"), null, "oldest evicted");
  assert.equal(swr.peekSwr("k259")?.value, 259);
  swr.clearSwrCache();
});

test("session binds account into cache; profile adapter delegates", () => {
  assert.match(read("lib/supabase/session.ts"), /bindSwrAccount\(session\?\.user\?\.id \?\? null\)/);
  const adapter = read("lib/profilePageCache.ts");
  assert.match(adapter, /from ".\/swrCache"/);
  assert.match(adapter, /PROFILE_REVALIDATE_MS = SWR_TTL\.page/);
});

test("dashboard seeds from SWR and fresh revisit skips queries", () => {
  const page = read("app/dashboard/page.tsx");
  assert.match(page, /peekSwr<DashboardProfile>\(swrKey\(uid, "dashboard-profile"\)\)/);
  assert.match(page, /if \(swrFresh\(cached, "page"\)\) return;/);
});

test("badge focus refetch throttled to volatile TTL, loaders single-flight", () => {
  const badges = read("lib/nav/navBadges.ts");
  assert.match(badges, /now - lastRefetchAt < 10_000/);
  assert.match(badges, /singleFlight\("chats"/);
  assert.match(badges, /active\.rerun = true/, "recount coalesced, never dropped");
});

test("native TTL classes mirror web", () => {
  const native = read("whisper-native/lib/freshness.ts");
  for (const [k, v] of Object.entries(swr.SWR_TTL)) {
    assert.match(native, new RegExp(`${k}: ${v === 300000 ? "5 \\* 60_000" : String(v).replace(/\B(?=(\d{3})+(?!\d))/g, "_")}`), k);
  }
});

test("web surfaces seed + fresh-skip (no DB replay on revisit)", () => {
  const cases = [
    ["app/notifications/page.tsx", /swrFresh\(cached, "list"\)/, "whispers"],
    ["components/NotificationActivityList.tsx", /swrFresh\(cached, "list"\)/, "alerts"],
    ["app/discover/page.tsx", /swrFresh\(cached, "page"\)/, "discover"],
    ["app/friends/page.tsx", /swrFresh\(cachedHub, "list"\)/, "friends"],
    ["app/coins/page.tsx", /swrFresh\(cached, "list"\)/, "wallet display"],
    ["components/dashboard/HomePeopleRail.tsx", /swrFresh\(cached, "page"\)/, "rail"],
    ["components/dashboard/HomeStatsRow.tsx", /swrFresh\(cached, "list"\)/, "stats"],
    ["components/dashboard/useDashboardFeed.ts", /swrFresh\(cached, "page"\)/, "home feed"],
    ["app/public-feed/FeedClient.tsx", /swrFresh\(snap, "page"\)/, "feed"],
    ["components/wallet/CoinPill.tsx", /swrFresh\(cached, "list"\)/, "coin balance"],
    ["components/RecentMessages.tsx", /swrFresh\(cached, "list"\)/, "recent whispers"],
    ["components/ActivityChart.tsx", /swrFresh\(cached, "slow"\)/, "activity chart"],
  ];
  for (const [path, pattern, label] of cases) assert.match(read(path), pattern, label);
  assert.match(read("components/inbox/InboxScreen.tsx"), /Date\.now\(\) - inboxSnapshot\.at < 20_000/, "inbox TTL");
  assert.match(read("app/friends/page.tsx"), /receiver_id=eq\.\$\{session\.user\.id\}/, "friend_requests channel filtered");
  for (const row of ["FindAMatchSettingRow", "ChatAutoDeleteSettingRow", "VerifiedOnlyDMsSettingRow", "NotificationSettingsCard"]) {
    assert.match(read(`components/${row}.tsx`), /peekSetting/, row);
  }
});

test("HTTP policy: api private by default, public exceptions, static art, sw.js", () => {
  const cfg = read("next.config.ts");
  assert.match(cfg, /source: "\/api\/:path\*"/);
  assert.match(cfg, /private, no-store/);
  assert.match(cfg, /\/api\/currency\/rates[\s\S]*?s-maxage=3600/);
  assert.match(cfg, /\/api\/og\/u\/:path\*[\s\S]*?s-maxage=2592000/);
  assert.match(cfg, /\/api\/og\/post\/:path\*[\s\S]*?private, no-store/, "post OG never shared-cached");
  assert.match(cfg, /\/stickers\/:path\*/);
  assert.match(cfg, /\/sw\.js[\s\S]*?must-revalidate/);
  assert.match(read("app/people/[profileId]/page.tsx"), /export const revalidate = 3600/);
  assert.match(read("app/api/admin/stats/route.ts"), /private, no-store/);
});

test("native focus throttles use shared TTL classes", () => {
  for (const path of [
    "whisper-native/app/(tabs)/notifications.tsx",
    "whisper-native/app/(tabs)/discover.tsx",
    "whisper-native/screens/InboxScreen.tsx",
    "whisper-native/app/friends.tsx",
  ]) assert.match(read(path), /SWR_TTL\./, path);
});
