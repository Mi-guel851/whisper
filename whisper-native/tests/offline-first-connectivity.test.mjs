import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  deriveConnectivityDetail,
  featureAvailability,
  isFeatureAvailable,
} from "../lib/connectivityCore.ts";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("local features stay available offline; live features ask for a connection", () => {
  for (const feature of [
    "startup", "inbox", "chat", "chatHistory", "profiles", "profilePictures",
    "settings", "voiceNotes", "downloads", "search", "outbox", "notifications",
  ]) {
    assert.equal(isFeatureAvailable(feature, "offline"), true, `${feature} must work offline`);
    assert.equal(featureAvailability(feature, "offline").requiresConnection, false);
  }
  for (const feature of ["discover", "publicFeed", "games", "uncachedContent", "accountChanges", "verification"]) {
    const availability = featureAvailability(feature, "offline");
    assert.equal(availability.available, false, `${feature} needs the wire`);
    assert.equal(availability.requiresConnection, true);
    assert.match(availability.message, /internet/i);
  }
  assert.equal(
    featureAvailability("discover", "offline").message,
    "Connect to the internet to explore Discover."
  );
  for (const feature of ["discover", "games", "chat"]) {
    assert.equal(isFeatureAvailable(feature, "online"), true);
    assert.equal(isFeatureAvailable(feature, "syncing"), true);
    assert.equal(isFeatureAvailable(feature, "reconnecting"), true);
  }
});

test("connectivity detail distinguishes radio, internet and backend", () => {
  assert.deepEqual(
    deriveConnectivityDetail({ state: "offline", nativeConnected: false, nativeValidated: false, backendReachable: null }),
    { transport: "offline", internet: "offline", backend: "unknown" }
  );
  const captive = deriveConnectivityDetail({ state: "online", nativeConnected: true, nativeValidated: false, backendReachable: false });
  assert.equal(captive.transport, "connected");
  assert.equal(captive.internet, "unknown", "unvalidated transport plus a dead backend proves neither internet nor its absence — backend carries the failure");
  assert.equal(captive.backend, "unreachable");
  const healthy = deriveConnectivityDetail({ state: "online", nativeConnected: true, nativeValidated: true, backendReachable: true });
  assert.deepEqual(healthy, { transport: "connected", internet: "online", backend: "reachable" });
  const unknown = deriveConnectivityDetail({ state: "online", nativeConnected: null, nativeValidated: null, backendReachable: null });
  assert.equal(unknown.internet, "unknown", "the optimistic initial state proves nothing");
});

test("schema v2 is additive and carries the structured sync cursors", () => {
  const schema = read("../lib/localFirst/schema.ts");
  assert.match(schema, /LOCAL_SCHEMA_VERSION = 2/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS sync_cursors/);
  assert.match(schema, /PRIMARY KEY\(scope,key\)/);
  assert.match(schema, /CREATE INDEX IF NOT EXISTS profiles_updated/);
  assert.match(schema, /CREATE INDEX IF NOT EXISTS conversations_peer/);
  /* v1 stays the first migration so existing databases upgrade in place. */
  assert.ok(schema.indexOf("CREATE TABLE IF NOT EXISTS messages") < schema.indexOf("sync_cursors"));
  assert.doesNotMatch(schema, /DROP TABLE/);
});

test("chat opening is cursor-gated: cached threads skip or increment, never blind-refetch", () => {
  const conversation = read("../app/conversation.tsx");
  assert.match(conversation, /getConversationSyncCursor\(userId, conversationId\)/);
  assert.match(conversation, /mode: "skipped"/);
  assert.match(conversation, /mode: "incremental"/);
  assert.match(conversation, /fetchMessagesAfter\(conversationId, pageAfter, MESSAGE_PAGE_SIZE\)/);
  /* The full latest-page path survives as the fallback for no-cache threads. */
  assert.match(conversation, /fetchRecentThroughAnchor\(/);
  const dms = read("../lib/dms.ts");
  assert.match(dms, /export async function fetchMessagesAfter/);
  assert.match(dms, /created_at\.gt\./);
});

test("profiles persist into the encrypted database and settings queue offline", () => {
  const profile = read("../lib/profile.ts");
  assert.match(profile, /saveProfileLocal\(owner, profile\)/);
  assert.match(profile, /localProfile\(owner, userId\)/);
  assert.match(profile, /export async function saveAccountMessagePref/);
  assert.match(profile, /export async function flushPendingAccountPrefs/);
  assert.match(profile, /Saved|queued/);
  const identity = read("../lib/identity.ts");
  assert.match(identity, /Merge into any full profile row/);
  const settings = read("../app/settings.tsx");
  assert.match(settings, /fetchAccountMessagePrefs\(userId\)/);
  assert.match(settings, /saveAccountMessagePref\(userId, "verified_only_dms", value\)/);
  assert.match(settings, /Saved on this device/);
  const sync = read("../lib/localFirst/sync.ts");
  assert.match(sync, /flushPendingAccountPrefs\(owner\)/);
  assert.match(sync, /advanceConversationSyncCursor\(owner, cid/);
});

test("offline surfaces use the shared ConnectionRequired design-language card", () => {
  const card = read("../components/ConnectionRequired.tsx");
  assert.match(card, /featureAvailability\(feature, network\)/);
  assert.match(card, /checkConnectionNow\(\)/);
  assert.match(read("../app/(tabs)/discover.tsx"), /<ConnectionRequired feature="discover"/);
  assert.match(read("../app/games.tsx"), /<ConnectionRequired feature="games"/);
  const avatar = read("../components/Avatar.tsx");
  assert.match(avatar, /offlineWithoutFile/);
  assert.match(avatar, /useNetworkState/);
});

test("background sync registration is guarded and never assumed", () => {
  const background = read("../lib/backgroundSync.ts");
  assert.match(background, /require\("expo-background-task"\)/);
  assert.match(background, /catch \{/);
  assert.match(background, /defineTask/);
  assert.match(read("../components/LocalFirstRuntime.tsx"), /registerBackgroundSync\(\)/);
});
