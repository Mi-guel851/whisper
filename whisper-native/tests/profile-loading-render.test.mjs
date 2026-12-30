import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import * as feedRows from "../lib/feedRows.ts";
import * as profileRows from "../lib/profileListRows.ts";
const require = createRequire(import.meta.url);
const React = require("react");
const Renderer = require("react-test-renderer");
const loadTsx = require("./helpers/load-tsx.cjs");
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const tick = () => new Promise((resolve) => setImmediate(resolve));
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const profile = (id) => ({ id, username: `user-${id}`, display_name: null, bio: "hello", avatar_url: null, anon_name: null });
const post = (id, author) => ({ id, author_id: author, body: `post ${id}`, created_at: "2026-10-29T00:00:00Z", whisper_link: "", expires_at: "2026-10-30T00:00:00Z" });

function harness({ cached = null, loadProfile, loadPosts, loadSavedPosts = null, deferUiWork = false }) {
  const state = { userId: "a", focused: true, channels: [], likeReads: 0, repostReads: 0, savesReads: 0, sheetMounts: 0, navigations: [], chatCalls: [], prefetchCalls: [], scrollCalls: [], savedIds: new Set(), uiWorkQueue: [] };
  state.flushUiWork = () => { for (const task of state.uiWorkQueue.splice(0)) task(); };
  const noop = () => {}, asyncNoop = async () => null;
  const styles = new Proxy({}, { get: () => ({}) });
  const colors = new Proxy({}, { get: () => "#111" });
  const Component = (name) => function Mock(props) { return React.createElement(name, props, props.children); };
  const fallbackComponents = new Proxy({ __esModule: true }, { get: (obj, key) => obj[key] ?? (obj[key] = Component(String(key))) });
  const FlatList = React.forwardRef((props, ref) => {
    if (ref && typeof ref === "object") ref.current = { scrollToOffset: (arg) => state.scrollCalls.push(arg) };
    return React.createElement("FlatList", props,
    props.ListHeaderComponent,
    ...(props.data ?? []).map((item, index) => React.createElement(React.Fragment, { key: item.key ?? index }, props.renderItem({ item, index }))),
    !(props.data ?? []).length ? props.ListEmptyComponent : null,
    );
  });
  const native = {
    Alert: { alert: noop }, AppState: { currentState: "active", addEventListener: () => ({ remove: noop }) },
    FlatList, Pressable: "Pressable", RefreshControl: "RefreshControl", Share: { share: asyncNoop },
    StyleSheet: { create: (v) => v, absoluteFill: {} }, Text: "Text", View: "View", ScrollView: "ScrollView",
  };
  const query = (table) => {
    let inIds = null;
    const chain = { then: (yes, no) => Promise.resolve({
      data: table === "public_feed_saves" && inIds ? inIds.filter((id) => state.savedIds.has(id)).map((post_id) => ({ post_id })) : [],
      error: null, count: 0,
    }).then(yes, no) };
    for (const method of ["select", "eq", "neq", "gt", "or", "order", "limit", "maybeSingle"]) chain[method] = () => chain;
    chain.in = (_column, ids) => { inIds = ids; if (table === "public_feed_saves") state.savesReads++; return chain; };
    return chain;
  };
  const supabase = { from: query, channel: () => {
    const c = { active: false, listeners: [], on(_event, config, callback) { c.listeners.push({ config, callback }); return c; }, subscribe() { c.active = true; return c; } };
    state.channels.push(c); return c;
  }, removeChannel: async (channel) => { channel.active = false; } };
  const sheet = (name) => function Sheet(props) { React.useEffect(() => { state.sheetMounts++; }, []); return React.createElement(name, props); };
  const mocks = {
    "expo-router": { router: { push: (route) => state.navigations.push(route), replace: noop, back: noop, canGoBack: () => false }, useFocusEffect: (callback) => React.useEffect(() => state.focused ? callback() : undefined, [callback, state.focused]) },
    "@/lib/realtimeDispatch": {
      subscribePostgres: (binding, callback) => {
        const channel = { active: true, listeners: [{ config: binding, callback }] };
        state.channels.push(channel);
        return () => { channel.active = false; };
      },
    },
    "expo-clipboard": { setStringAsync: asyncNoop }, "expo-image-picker": {}, "@/lib/safeBlur": { BlurView: "BlurView", BlurTargetView: "BlurTargetView" },
    "@/lib/blur": { BLUR_METHOD: "none" },
    "expo-linear-gradient": { LinearGradient: "LinearGradient" }, "@react-native-async-storage/async-storage": { __esModule: true, default: { getItem: asyncNoop, setItem: asyncNoop } },
    "react-native": native, "react-native-safe-area-context": { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    "@shopify/flash-list": { FlashList: FlatList },
    "@/screens/profile/AccountOptionsSheet": { AccountOptionsSheet: sheet("AccountOptionsSheet") },
    "@/screens/profile/VerificationSheet": { VerificationSheet: sheet("VerificationSheet") },
    "@/components/SpringPressable": { SpringPressable: "Pressable" },
    "@/components/BrandIcon": { BrandIonicons: "Icon" },
    "@/components/profile/ProfileTabBar": { MediaCell: Component("MediaCell"), ProfilePostRow: Component("ProfilePostRow"), ProfileTabBar: Component("ProfileTabBar"), PROFILE_TABS: [{ key: "whispers" }, { key: "replies" }, { key: "saved" }, { key: "media" }] },
    "@/components/Screen": { Screen: Component("Screen"), EmptyState: Component("EmptyState"), LoadingScreen: Component("LoadingScreen"), SkeletonRow: Component("SkeletonRow") },
    "@/components/skeleton/presets": { PublicProfileSkeleton: Component("PublicProfileSkeleton"), PublicFeedSkeleton: Component("PublicFeedSkeleton") },
    "@/lib/verified": { useVerified: () => false },
    "@/lib/uiWork": { scheduleUiWork: (task) => {
      if (deferUiWork) {
        const entry = () => task();
        state.uiWorkQueue.push(entry);
        return { cancel: () => { const index = state.uiWorkQueue.indexOf(entry); if (index >= 0) state.uiWorkQueue.splice(index, 1); } };
      }
      let active = true; queueMicrotask(() => { if (active) task(); }); return { cancel: () => { active = false; } };
    } },
    "expo-image": { Image: Object.assign(Component("ExpoImage"), { prefetch: async (urls) => { state.prefetchCalls.push(urls); return true; } }) },
    "@/lib/useFeedImpressions": { useFeedImpressionTracker: () => () => {} },
    "@/lib/coins": { fetchWallet: asyncNoop },
    "@/lib/verification": { fetchMyVerificationStatus: asyncNoop, formatVerifiedUntil: () => "" },
    "@/lib/account": { accountSnapshotFor: (id) => ({ profile: cached?.id === id ? cached : null }), patchAccountProfile: noop, setAccountBalance: noop, setAccountVerification: noop },
    "@/lib/freshness": { shouldRevalidate: (stamp) => !stamp },
    "@/lib/feed": { publicFeedPhotoUrl: (id, _index, variant) => `https://api.test/photo?post=${id}&variant=${variant}`, fetchMyPosts: loadPosts, readCachedMyPosts: async () => null, fetchPost: asyncNoop, fetchRepostStates: async (ids) => { state.repostReads++; return { mine: new Set(), counts: Object.fromEntries(ids.map((id) => [id, 0])) }; }, fetchSavedPosts: loadSavedPosts ?? (async () => ({ mode: "ok", rows: [] })), isCreatorPost: () => false, areSavesAvailable: () => true },
    "@/lib/feedRows": feedRows,
    "@/lib/reports": { USER_REPORT_REASONS: [] }, "@/lib/blocks": { fetchBlockedIds: async () => new Set() },
    "@/lib/friends": { startChatWithFriend: async (me, peer) => { state.chatCalls.push([me, peer]); return { ok: true, conversationId: "dm-thread" }; }, openPendingThread: asyncNoop, fetchProfileByUsername: asyncNoop, fetchRelatedUserIds: async () => new Set() },
    "@/lib/profilePins": { loadProfilePins: async () => ({ postIds: [], available: true }) },
    "@/lib/pinCore": { MAX_PROFILE_PINS: 3, PIN_DETAIL: "", PIN_MARKER: "", applyPins: (rows) => ({ rows, pinnedKeys: new Set() }) },
    "@/lib/haptics": { vibrate: noop },
    "@/lib/identity": { anonNameFor: (id) => id ? `user-${id}` : "Anonymous", useAnonName: (id) => id ? `user-${id}` : "Anonymous", ensureAnonNames: asyncNoop, subscribeAnonNames: () => noop, anonNamesVersion: () => 0 },
    "@/lib/profileMetrics": { fetchProfileMetrics: async () => ({ whispers: null, friends: null, reactions: null, views: null }), fetchProfileLikeSnapshots: async () => { state.likeReads++; return {}; } },
    "@/lib/net": { useReconnect: noop }, "@/lib/uploads": { saveAvatarUrl: asyncNoop, uploadAvatar: asyncNoop },
    "@/lib/profile": { BIO_LIMIT: 140, USERNAME_MAX: 24, fetchProfile: loadProfile, peekProfileCache: () => null, readCachedProfile: async () => null, validateUsername: () => null, whisperLink: () => "link", whisperLinkLabel: () => "link" },
    "@/constants/routes": { ROUTES: {} }, "@/lib/session": { useSession: () => ({ userId: state.userId, session: {}, loading: false }) },
    "@/lib/supabase": { supabase }, "@/lib/navigationActions": { openTab: noop }, "@/lib/toast": { useToast: () => ({ showToast: noop }) },
    "@/lib/theme": { useStyles: () => styles, COLORS: colors, GLASS: { tint: "dark", blurIntensity: 0 }, GRADIENT_COLORS: ["#000", "#fff"], GRADIENT_START: {}, GRADIENT_END: {}, TAB_BAR_SPACE: 80 },
    __fallback: (request) => request.startsWith("@/components/") || request.startsWith("@/screens/profile/") ? fallbackComponents : undefined,
  };
  return { state, Profile: loadTsx(fileURLToPath(new URL("../screens/profile/ProfileScreen.tsx", import.meta.url)), mocks).default };
}
const oldError = console.error; console.error = (...args) => { if (!String(args[0]).includes("react-test-renderer is deprecated")) oldError(...args); };

test("cached profile header appears independently of slow posts; hidden sheets are not mounted", async () => {
  const p = deferred(), posts = deferred();
  const h = harness({ cached: profile("a"), loadProfile: () => p.promise, loadPosts: () => posts.promise });
  let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(h.Profile)); await tick(); });
    assert.equal(view.root.findAllByType("ProfileTabBar").length, 1);
    assert.equal(view.root.findAllByType("PublicProfileSkeleton").length, 0);
    assert.equal(view.root.findAllByType("PublicFeedSkeleton").length, 1);
    assert.equal(h.state.sheetMounts, 0);
    await Renderer.act(async () => { posts.resolve([post("good", "a"), { id: "bad", body: null }]); await tick(); });
    assert.equal(view.root.findAllByType("ProfilePostRow").length, 1);
    assert.equal(view.root.findByType("ProfilePostRow").props.body, "post good");
    await Renderer.act(async () => { p.reject(new Error("network")); await tick(); });
    assert.equal(view.root.findAllByType("ProfileTabBar").length, 1, "a failed refresh preserves the cached header");
    assert.equal(view.root.findAllByProps({ title: "Profile unavailable" }).length, 0);
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});

test("a transient initial failure heals silently through one auto-retry", async (t) => {
  /* 2026-12-16 — the reported defect: the error screen flashed, then the
     profile "loaded on its own instantly". A first failure now holds the
     skeleton for one silent retry instead of surfacing "Profile
     unavailable"; the error only exists for failures that persist. */
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let attempts = 0;
  const h = harness({ loadProfile: async (id) => { if (++attempts === 1) throw new Error("offline"); return profile(id); }, loadPosts: async () => [] });
  let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(h.Profile)); await tick(); });
    assert.equal(view.root.findAllByProps({ title: "Profile unavailable" }).length, 0, "the first failure is silent");
    assert.equal(attempts, 1);
    await Renderer.act(async () => { t.mock.timers.tick(900); await tick(); });
    assert.equal(attempts, 2, "one silent auto-retry runs");
    assert.equal(view.root.findAllByProps({ title: "Profile unavailable" }).length, 0, "the healed load never shows the error");
    assert.equal(view.root.findAllByType("ProfileTabBar").length, 1, "the profile paints from the retry");
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});

test("a persistent failure shows the inline error and the manual retry recovers", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let attempts = 0;
  const h = harness({ loadProfile: async (id) => { if (++attempts <= 2) throw new Error("offline"); return profile(id); }, loadPosts: async () => [] });
  let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(h.Profile)); await tick(); });
    assert.equal(view.root.findAllByProps({ title: "Profile unavailable" }).length, 0, "still silent while the auto-retry is pending");
    await Renderer.act(async () => { t.mock.timers.tick(900); await tick(); });
    assert.equal(attempts, 2, "the auto-retry ran and failed too");
    const error = view.root.findByProps({ title: "Profile unavailable" });
    await Renderer.act(async () => { error.props.onAction(); await tick(); });
    assert.equal(view.root.findAllByType("ProfileTabBar").length, 1);
    assert.equal(view.root.findAllByProps({ title: "Profile unavailable" }).length, 0);
    assert.equal(attempts, 3, "the manual retry is unchanged");
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});

test("a stalled pull-refresh stops its indicator and still accepts a late current response", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const slow = deferred(); let postCalls = 0;
  const h = harness({ cached: profile("a"), loadProfile: async (id) => profile(id), loadPosts: () => ++postCalls === 1 ? Promise.resolve([]) : slow.promise });
  let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(h.Profile)); await tick(); });
    const control = () => view.root.findByType("FlatList").props.refreshControl.props;
    await Renderer.act(async () => { control().onRefresh(); await tick(); });
    assert.equal(control().refreshing, true);
    await Renderer.act(async () => t.mock.timers.tick(8_000));
    assert.equal(control().refreshing, false, "a stalled network body must not spin forever");
    await Renderer.act(async () => { slow.resolve([post("late", "a")]); await tick(); });
    assert.equal(view.root.findByType("ProfilePostRow").props.body, "post late");
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});

test("a late previous-account profile cannot overwrite the new account", async () => {
  const a = deferred(), b = deferred();
  const h = harness({ loadProfile: (id) => id === "a" ? a.promise : b.promise, loadPosts: async () => [] });
  let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(h.Profile)); await tick(); });
    h.state.userId = "b";
    await Renderer.act(async () => { view.update(React.createElement(h.Profile)); await tick(); });
    await Renderer.act(async () => { a.resolve(profile("a")); await tick(); });
    assert.equal(view.root.findAllByType("ProfileTabBar").length, 0);
    await Renderer.act(async () => { b.resolve(profile("b")); await tick(); });
    assert.equal(view.root.findAllByType("ProfileTabBar").length, 1);
    const avatarOwners = view.root.findAllByType("Avatar").map((node) => node.props.authorId);
    assert.ok(avatarOwners.includes("b"), "the refreshed profile belongs to the current account");
    assert.ok(!avatarOwners.includes("a"), "no avatar from the previous account remains visible");
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});


test("another user's primary profile action opens a DM without mounting an anonymous composer", async () => {
  const h = harness({ loadProfile: async id => profile(id), loadPosts: async () => [] });
  let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(h.Profile, { userId: "b" })); await tick(); });
    const action = view.root.findAllByType("Pressable").find(node => node.props.accessibilityLabel === "Open direct message");
    assert.ok(action, "the primary action is Message");
    await Renderer.act(async () => { await action.props.onPress(); });
    assert.deepEqual(h.state.chatCalls, [["a", "b"]]);
    assert.deepEqual(h.state.navigations.at(-1), { pathname: "/chat/[conversationId]", params: { conversationId: "dm-thread" } });
    assert.equal(view.root.findAllByType("SendWhisperSheet").length, 0);
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});

test("normal media uses bounded thumbnails; realtime work batches and releases on blur", async () => {
  const photo = { ...post("photo", "a"), has_image: true, photo_view_once: false, image_preview: "data:image/jpeg;base64,AAAA" };
  const h = harness({ loadProfile: async () => profile("a"), loadPosts: async () => [photo] });
  let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(h.Profile)); await tick(); });
    await Renderer.act(async () => { view.root.findByType("ProfileTabBar").props.onChange("media"); await tick(); });
    const media = view.root.findByType("MediaCell");
    assert.match(media.props.uri, /variant=grid/);
    assert.match(media.props.fallbackUri, /variant=feed/);
    const channels = h.state.channels.filter(channel => channel.active);
    assert.equal(channels.length, 3, "one shared dispatch binding per table");
    const likes = channels.flatMap(channel => channel.listeners).find(listener => listener.config.table === "public_feed_likes");
    assert.equal(likes.config.filter, "post_id=in.(photo)");
    const before = h.state.likeReads;
    await Renderer.act(async () => {
      for (let i = 0; i < 8; i++) likes.callback({ eventType: "INSERT", new: { post_id: "photo", user_id: "other" } });
      await new Promise(resolve => setTimeout(resolve, 250));
    });
    assert.equal(h.state.likeReads, before + 1, "a burst becomes one absolute-count read");
    h.state.focused = false;
    await Renderer.act(async () => { view.update(React.createElement(h.Profile)); await tick(); });
    assert.equal(h.state.channels.filter(channel => channel.active).length, 0);
    const after = h.state.likeReads;
    await Renderer.act(async () => { likes.callback({ eventType: "INSERT", new: { post_id: "photo" } }); await tick(); });
    assert.equal(h.state.likeReads, after, "queued callbacks cannot restart work after blur");
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});


test("switching profile tabs keeps the list and header avatar mounted", async () => {
  const h = harness({ cached: profile("a"), loadProfile: async () => profile("a"), loadPosts: async () => [] });
  let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(h.Profile)); await tick(); });
    const list = view.root.findByType("FlatList");
    const avatar = view.root.findAllByType("Avatar")[0];
    for (const tab of ["replies", "media", "saved", "whispers"]) {
      await Renderer.act(async () => { view.root.findByType("ProfileTabBar").props.onChange(tab); await tick(); });
      assert.ok(view.root.findByType("FlatList") === list, "one persistent list across layouts");
      assert.ok(view.root.findAllByType("Avatar")[0] === avatar, "avatar must not remount on tab presses");
    }
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const photoPost = (id, author = "a") => ({ ...post(id, author), has_image: true, photo_view_once: false, image_preview: `data:image/jpeg;base64,${id}` });

test("sync gate, record merge and media prefetch bounds are exact", () => {
  const gate = profileRows.createProfileSyncGate(15_000);
  assert.equal(gate.claim("a|b", 1_000), true);
  assert.equal(gate.claim("a|b", 2_000), false, "same id-set inside the TTL dedupes, in-flight included");
  assert.equal(gate.claim("a|c", 2_000), true, "a different id-set syncs");
  assert.equal(gate.claim("a|b", 16_001), true, "the set syncs again after the TTL");
  gate.release("a|b");
  assert.equal(gate.claim("a|b", 16_002), true, "a released (failed) set retries immediately");
  assert.equal(profileRows.profileSyncKey(["b", "a", "b"]), profileRows.profileSyncKey(["a", "b"]));

  const current = { p1: true, p2: false };
  assert.equal(profileRows.mergeProfileRecord(current, { p1: true }), current, "no change keeps identity (render bail-out)");
  assert.deepEqual(profileRows.mergeProfileRecord(current, { p2: true, p3: true }), { p1: true, p2: true, p3: true }, "merge preserves other tabs' state");

  const urls = Array.from({ length: 30 }, (_, i) => `https://api.test/grid/${i}`);
  assert.equal(profileRows.mediaPrefetchUrls(urls).length, 18, "bounded to the first screenful");
  assert.deepEqual(profileRows.mediaPrefetchUrls(["data:image/jpeg;base64,x", null, urls[0], urls[0]]), [urls[0]], "data URIs and duplicates never prefetch");
});

test("media grid prefetches bounded thumbnails on press-in and idle; cells keep stable handlers and previews", async () => {
  const posts = Array.from({ length: 25 }, (_, i) => photoPost(`m${i}`));
  const h = harness({ loadProfile: async () => profile("a"), loadPosts: async () => posts, deferUiWork: true });
  let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(h.Profile)); await tick(); });
    await Renderer.act(async () => { h.state.flushUiWork(); await tick(); await tick(); });
    assert.equal(h.state.prefetchCalls.length, 0, "idle prefetch has not run yet");
    await Renderer.act(async () => { view.root.findByType("ProfileTabBar").props.onPressInTab("media"); });
    assert.equal(h.state.prefetchCalls.length, 1, "Media press-in warms the grid immediately");
    assert.equal(h.state.prefetchCalls[0].length, 18, "bounded to ~18 grid URLs");
    assert.ok(h.state.prefetchCalls[0].every((url) => /variant=grid/.test(url)));
    await Renderer.act(async () => { h.state.flushUiWork(); await tick(); });
    assert.equal(h.state.prefetchCalls.length, 1, "the idle pass does not re-prefetch warmed URLs");
    await Renderer.act(async () => { view.root.findByType("ProfileTabBar").props.onChange("media"); await tick(); });
    const cell = view.root.findAllByType("MediaCell")[0];
    assert.match(cell.props.uri, /variant=grid/);
    assert.equal(cell.props.preview, "data:image/jpeg;base64,m0", "image_preview rides as the cell placeholder");
    const onPress = cell.props.onPress;
    await Renderer.act(async () => { view.root.findByType("ProfileTabBar").props.onChange("whispers"); await tick(); });
    await Renderer.act(async () => { view.root.findByType("ProfileTabBar").props.onChange("media"); await tick(); });
    assert.equal(view.root.findAllByType("MediaCell")[0].props.onPress, onPress, "media cell handlers are stable across switches");
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});

test("engagement sync skips Media, dedupes switch-back, and merges saved state", async () => {
  const saved = post("s1", "b");
  const h = harness({
    loadProfile: async () => profile("a"),
    loadPosts: async () => [photoPost("m1"), post("p1", "a"), post("p2", "a")],
    loadSavedPosts: async () => ({ mode: "ok", rows: [saved] }),
  });
  h.state.savedIds = new Set(["p1", "s1"]);
  let view;
  const counts = () => [h.state.likeReads, h.state.repostReads, h.state.savesReads];
  const switchTo = async (tab) => { await Renderer.act(async () => { view.root.findByType("ProfileTabBar").props.onChange(tab); await tick(); await tick(); }); };
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(h.Profile)); await tick(); await tick(); });
    const row = (id) => view.root.findAllByType("ProfilePostRow").find((node) => node.props.postId === id);
    assert.equal(row("p1").props.saved, true);
    const initial = counts();
    await switchTo("media");
    assert.deepEqual(counts(), initial, "Media runs no like/repost/save sync");
    await switchTo("whispers");
    assert.deepEqual(counts(), initial, "switch-back inside the TTL does not refetch");
    await switchTo("saved");
    assert.deepEqual(counts(), initial.map((n) => n + 1), "a new id-set syncs once");
    assert.equal(row("s1").props.saved, true);
    await switchTo("whispers");
    assert.deepEqual(counts(), initial.map((n) => n + 1), "returning still dedupes");
    assert.equal(row("p1").props.saved, true, "the Saved sync merged instead of replacing savedMap");
    await switchTo("saved");
    assert.deepEqual(counts(), initial.map((n) => n + 1), "Saved switch-back dedupes too");
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});

test("header chrome element survives tab switches; only the tab bar changes", async () => {
  const h = harness({ cached: profile("a"), loadProfile: async () => profile("a"), loadPosts: async () => [photoPost("m1")] });
  let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(h.Profile)); await tick(); await tick(); });
    const chrome = () => view.root.findByType("FlatList").props.ListHeaderComponent.props.children[0];
    const before = chrome();
    for (const tab of ["media", "replies", "saved", "whispers"]) {
      await Renderer.act(async () => { view.root.findByType("ProfileTabBar").props.onChange(tab); await tick(); });
      assert.equal(chrome(), before, `chrome element identity holds on ${tab}`);
      assert.equal(view.root.findByType("ProfileTabBar").props.active, tab);
    }
    await Renderer.act(async () => { view.update(React.createElement(h.Profile)); await tick(); });
    assert.equal(chrome(), before, "an unrelated re-render keeps the chrome element");
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});

test("per-tab scroll offsets restore unanimated and ignore swap-time clamp events", async () => {
  const h = harness({ loadProfile: async () => profile("a"), loadPosts: async () => [photoPost("m1"), post("p1", "a")] });
  let view;
  const list = () => view.root.findByType("FlatList").props;
  const switchTo = async (tab) => {
    await Renderer.act(async () => { view.root.findByType("ProfileTabBar").props.onChange(tab); });
    await Renderer.act(async () => { await sleep(100); });
  };
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(h.Profile)); await tick(); });
    await Renderer.act(async () => { list().onScroll({ nativeEvent: { contentOffset: { y: 500 } } }); });
    await Renderer.act(async () => {
      view.root.findByType("ProfileTabBar").props.onChange("media");
      list().onScroll({ nativeEvent: { contentOffset: { y: 999 } } }); // clamp event during the swap
    });
    await Renderer.act(async () => { await sleep(100); });
    assert.deepEqual(h.state.scrollCalls.at(-1), { offset: 0, animated: false }, "first Media visit restores its own (top) offset");
    await Renderer.act(async () => { list().onScroll({ nativeEvent: { contentOffset: { y: 300 } } }); });
    await switchTo("whispers");
    assert.deepEqual(h.state.scrollCalls.at(-1), { offset: 500, animated: false }, "Whispers returns to where it was left");
    await switchTo("media");
    assert.deepEqual(h.state.scrollCalls.at(-1), { offset: 300, animated: false }, "Media returns to 300, not the clamp event's 999");
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});

test("Saved shows a skeleton while its read is pending, never a false empty", async () => {
  const saved = deferred();
  const h = harness({ loadProfile: async () => profile("a"), loadPosts: async () => [], loadSavedPosts: () => saved.promise });
  let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(React.createElement(h.Profile)); await tick(); });
    await Renderer.act(async () => { view.root.findByType("ProfileTabBar").props.onChange("saved"); await tick(); });
    assert.equal(view.root.findAllByType("PublicFeedSkeleton").length, 1, "pending Saved skeletons");
    assert.equal(view.root.findAllByProps({ title: "No saved yet" }).length, 0);
    await Renderer.act(async () => { saved.resolve({ mode: "ok", rows: [] }); await tick(); });
    assert.equal(view.root.findAllByType("PublicFeedSkeleton").length, 0);
    assert.ok(view.root.findAllByProps({ title: "No saved yet" }).length >= 1, "the real empty state follows the answer");
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});

test("tab bar switches on press-in, cancels on scroll, and keeps accessibility onPress", async () => {
  const noop = () => {};
  const styles = new Proxy({}, { get: () => ({}) });
  const colors = new Proxy({}, { get: () => "#111" });
  const Component = (name) => function Mock(props) { return React.createElement(name, props, props.children); };
  const fallbackComponents = new Proxy({ __esModule: true }, { get: (obj, key) => obj[key] ?? (obj[key] = Component(String(key))) });
  const mocks = {
    "react-native": { StyleSheet: { create: (v) => v, absoluteFill: {}, hairlineWidth: 1 }, Text: "Text", View: "View" },
    "expo-linear-gradient": { LinearGradient: "LinearGradient" },
    "@/components/SpringPressable": { SpringPressable: "Pressable" },
    "@/components/BrandIcon": { BrandIonicons: Component("Icon") },
    "@/components/TimelineImage": { TimelineImage: Component("TimelineImage") },
    "@/components/LoadingImage": { LoadingImage: Component("LoadingImage") },
    "@/lib/localePreferences": { useLocalePreferences: () => ({ locale: "en", owner: "a" }) },
    "../../../shared/language": { detectLanguage: () => "en" },
    "../../../shared/localePreferences": { readableLanguage: () => true },
    "../../../shared/aiContext": { openAiForPost: noop },
    "@/lib/feedTranslation": { translatePublicPost: async () => "" },
    "@/lib/session": { useSession: () => ({ userId: "a" }) },
    "@/lib/feed": { publicFeedPhotoUrl: () => "https://api.test/photo" },
    "@/lib/useFeedImpressions": { usePostViewCount: () => 0 },
    "@/lib/format": { formatCount: String, timeAgo: () => "1h" },
    "@/lib/haptics": { vibrate: noop },
    "@/lib/theme": { COLORS: colors, GRADIENT_COLORS: ["#000", "#fff"], SPRINGS: {}, useStyles: () => styles },
    "@/lib/identity": { useAnonName: () => "anon" },
    __fallback: (request) => request.startsWith("@/components/") ? fallbackComponents : undefined,
  };
  const { ProfileTabBar, MediaCell } = loadTsx(fileURLToPath(new URL("../components/profile/ProfileTabBar.tsx", import.meta.url)), mocks);
  const changes = [], pressIns = [];
  const bar = (active) => React.createElement(ProfileTabBar, {
    active, onChange: (key) => changes.push(key), onPressInTab: (key) => pressIns.push(key),
  });
  let view;
  try {
    await Renderer.act(async () => { view = Renderer.create(bar("whispers")); });
    const tab = (label) => view.root.findAllByType("Pressable").find((node) => node.props.accessibilityLabel === label);
    // Completed tap: switch lands on press-in; onPress only confirms it.
    await Renderer.act(async () => { tab("Media").props.onPressIn(); });
    assert.deepEqual(changes, ["media"], "the switch paints on press-in, not press-out");
    assert.deepEqual(pressIns, ["media"], "press-in warms the tab before the switch");
    await Renderer.act(async () => { view.update(bar("media")); });
    await Renderer.act(async () => { tab("Media").props.onPressOut(); tab("Media").props.onPress(); await sleep(100); });
    assert.deepEqual(changes, ["media"], "a completed tap is not reverted or doubled");
    // Scroll-cancel: press-in switches, then the press is terminated with no
    // onPress — the switch reverts to the tab it came from.
    await Renderer.act(async () => { tab("Replies").props.onPressIn(); });
    assert.deepEqual(changes, ["media", "replies"]);
    await Renderer.act(async () => { view.update(bar("replies")); });
    await Renderer.act(async () => { tab("Replies").props.onPressOut(); await sleep(120); });
    assert.deepEqual(changes, ["media", "replies", "media"], "a cancelled press reverts the press-in switch");
    await Renderer.act(async () => { view.update(bar("media")); });
    // Accessibility activation fires onPress alone and still switches.
    await Renderer.act(async () => { tab("Saved").props.onPress(); });
    assert.deepEqual(changes.at(-1), "saved");
    assert.deepEqual(pressIns.at(-1), "saved");
    // MediaCell paints through TimelineImage with the preview placeholder.
    await Renderer.act(async () => {
      view.update(React.createElement(MediaCell, { uri: "https://api.test/grid", fallbackUri: "https://api.test/feed", preview: "data:image/jpeg;base64,x", onPress: noop }));
    });
    const image = view.root.findByType("TimelineImage");
    assert.equal(image.props.uri, "https://api.test/grid");
    assert.equal(image.props.preview, "data:image/jpeg;base64,x");
    assert.equal(view.root.findAllByType("LoadingImage").length, 0, "no decode gate in the grid");
  } finally { if (view) await Renderer.act(async () => view.unmount()); }
});
