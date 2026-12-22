const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const React = require("react");
const Renderer = require("react-test-renderer");
const load = require("./helpers/load-tsx.cjs");
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const session = id => ({ user: { id }, access_token: `access-${id}`, refresh_token: `refresh-${id}` });

async function fixture({ markerFailure = false } = {}) {
  let value, authChanged, deferred = null;
  const mirrored = [];
  const original = session("11111111-1111-4111-a111-111111111111");
  const noop = () => {};
  const asyncNoop = async () => {};
  const module = load(path.resolve(__dirname, "../lib/session.tsx"), {
    "./foregroundInterval": { armForegroundInterval: () => noop },
    "./storage": { kvGetAsync: async () => { if (markerFailure) throw Error("storage unavailable"); return "0"; }, kvSet: noop },
    "./localFirst/account": { setLocalAccount: noop },
    "./authFailureCore": { isDefinitiveAuthFailure: () => false },
    "@react-native-async-storage/async-storage": { setItem: asyncNoop, removeItem: asyncNoop },
    "react-native": { AppState: { currentState: "active", addEventListener: () => ({ remove: noop }) } },
    "expo-router": { router: { dismissTo: noop } },
    "./account": { hydrateAccount: asyncNoop, resetAccount: noop },
    "./push": { registerForPushNotifications: asyncNoop, watchPushTokenRefresh: () => noop },
    "./deviceSession": { enterDeviceSession: asyncNoop, releaseDeviceSession: asyncNoop },
    "./net": { isOnline: () => true, onForeground: () => noop, onReconnect: () => noop },
    "./pushRegistrationRetry": { startPushRegistrationRetry: () => noop },
    "./sessionRestore": {
      readStoredSession: async () => original,
      mirrorStoredSession: async value => { mirrored.push(value); },
      clearMirroredSession: asyncNoop, forgetStoredSession: asyncNoop,
    },
    "./sessionActivity": { activityKey: id => id },
    "./supabase": {
      subscribeToAuthChanges: fn => { authChanged = fn; return { unsubscribe: noop }; },
      withAuthTimeout: (_name, fn) => fn(),
      supabase: { auth: {
        getSession: () => deferred ?? Promise.resolve({ data: { session: original }, error: null }),
        signOut: async () => ({ error: null }),
      } },
    },
  });
  function Consumer() { value = module.useSession(); return null; }
  let tree;
  await Renderer.act(async () => {
    tree = Renderer.create(React.createElement(module.SessionProvider, null, React.createElement(Consumer)));
  });
  if (!markerFailure) assert.equal(value.userId, original.user.id);
  return {
    get value() { return value; }, mirrored, original,
    change: (...args) => authChanged(...args),
    defer() { let resolve; deferred = new Promise(done => { resolve = done; }); return resolve; },
    close: () => Renderer.act(async () => tree.unmount()),
  };
}

test("a refresh finishing after explicit logout cannot resurrect the old account", async () => {
  const h = await fixture();
  try {
    const resolve = h.defer();
    const refresh = h.value.refreshSession();
    await Renderer.act(async () => h.value.signOut());
    const mirrorsAfterLogout = h.mirrored.length;
    await Renderer.act(async () => { resolve({ data: { session: h.original }, error: null }); await refresh; });
    assert.equal(h.value.userId, null);
    assert.equal(h.mirrored.length, mirrorsAfterLogout, "the signed-out session must not be persisted again");
  } finally { await h.close(); }
});

test("a late refresh from account A cannot replace newly signed-in account B", async () => {
  const h = await fixture();
  try {
    const resolve = h.defer();
    const refresh = h.value.refreshSession();
    const next = session("22222222-2222-4222-a222-222222222222");
    await Renderer.act(async () => h.change("SIGNED_IN", next));
    await Renderer.act(async () => { resolve({ data: { session: h.original }, error: null }); await refresh; });
    assert.equal(h.value.userId, next.user.id);
    assert.equal(h.mirrored.at(-1).user.id, next.user.id);
  } finally { await h.close(); }
});

test("a failed startup storage read releases the loading gate without an unhandled rejection", async () => {
  const h = await fixture({ markerFailure: true });
  try {
    assert.equal(h.value.loading, false);
    assert.equal(h.value.userId, null);
    assert.equal(h.mirrored.length, 0);
  } finally { await h.close(); }
});
