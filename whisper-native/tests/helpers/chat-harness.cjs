const React = require("react");
const path = require("node:path");
const loadTsx = require("./load-tsx.cjs");

// Real conversation.tsx and React hooks, with platform/back-end boundaries mocked.
module.exports = function createChatHarness(pure, options = {}) {
  const noop = () => {};
  const asyncNoop = async () => {};
  const styles = new Proxy({}, { get: () => ({}) });
  const color = new Proxy({}, { get: () => "#111111" });
  const empty = [];
  const outbox = options.outbox ?? empty;
  const ids = {};
  const recorder = { isRecording: false, completed: null, error: null, start: asyncNoop, cancel: asyncNoop, consumeCompleted: noop, clearError: noop };
  const params = { conversationId: "chat-a", otherId: "peer", ...options.params };
  const calls = { cache: [], network: [], saves: [], removes: [], reconciles: [], blobWrites: [], pickerMounts: 0, pickerUnmounts: 0, editorMounts: 0, editorUnmounts: 0 };
  const channels = [];
  const inboxListeners = new Set();
  const reconnectCallbacks = new Set();
  const mockComponent = (name) => function MockComponent(props) {
    return React.createElement(name, props, props.children);
  };
  const passthrough = mockComponent("MockComponent");
  const componentModule = new Proxy({ __esModule: true, default: passthrough }, {
    get: (target, key) => key in target ? target[key] : passthrough,
  });
  function Picker(props) {
    const [query, setQuery] = React.useState("");
    React.useEffect(() => { calls.pickerMounts++; return () => { calls.pickerUnmounts++; }; }, []);
    return React.createElement("MediaPicker", { ...props, query, setQuery });
  }
  function Editor(props) {
    React.useEffect(() => { calls.editorMounts++; return () => { calls.editorUnmounts++; }; }, []);
    return React.createElement("PhotoSendPreview", props);
  }
  function Skeleton() { return React.createElement("ConversationSkeleton"); }
  function ChatBubbleRows() { return React.createElement("ChatBubbleRowsSkeleton"); }
  /* The emoji rows read viewport visibility out of the screen's context, and the
     store behind it is real shared code (shared/chatEmoji.ts), not a fixture: a
     harness with its own copy would drift from the thing it is testing. The TSX
     loader already registered a `.ts` compiler, so requiring the source directly
     is the cheapest way to keep them identical. */
  const createMessageVisibility = require(path.resolve(__dirname, "../../../shared/chatEmoji.ts")).createMessageVisibility;
  const emojiVisibility = createMessageVisibility();
  const ChatEmojiContext = React.createContext({ visibility: emojiVisibility, active: true });
  function mockEmojiPulse({ children }) { return React.createElement("EmojiPulse", null, children); }
  const FlatList = React.forwardRef(function FlatList(props, ref) {
    React.useImperativeHandle(ref, () => ({ scrollToOffset: noop, scrollToIndex: noop }));
    const header = typeof props.ListHeaderComponent === "function" ? React.createElement(props.ListHeaderComponent) : props.ListHeaderComponent;
    const footer = typeof props.ListFooterComponent === "function" ? React.createElement(props.ListFooterComponent) : props.ListFooterComponent;
    return React.createElement("FlatList", props, header, ...(props.data ?? []).slice(0, options.renderLimit ?? Infinity).map((item, index) =>
      React.createElement(React.Fragment, { key: props.keyExtractor?.(item, index) ?? index }, props.renderItem({ item, index }))
    ), footer);
  });
  const gesture = () => new Proxy({}, { get: () => (..._args) => gesture() });
  const native = {
    Platform: { OS: "android", Version: 15 },
    /* The bridge module is a boundary, not a behaviour under test: the screen
       only reaches for `NativeModules.Whisper*` to start and stop an iOS paste
       observer, so an empty module is exactly "a device without that module". */
    NativeModules: {},
    NativeEventEmitter: class NativeEventEmitter {
      addListener() { return { remove: noop }; }
      removeAllListeners() {}
      removeSubscription() {}
    },
    DeviceEventEmitter: { addListener: () => ({ remove: noop }), removeAllListeners: noop, emit: noop },
    View: "View", Text: "Text", TextInput: "TextInput", Pressable: "Pressable", ActivityIndicator: "ActivityIndicator", FlatList,
    Image: { resolveAssetSource: () => null },
    Alert: { alert: noop }, Share: { share: asyncNoop },
    StyleSheet: { create: (value) => value, absoluteFillObject: {} },
    Keyboard: { addListener: () => ({ remove: noop }), dismiss: noop },
    BackHandler: { addEventListener: () => ({ remove: noop }) },
    AppState: { currentState: "active", addEventListener: () => ({ remove: noop }) },
    useWindowDimensions: () => ({ width: 390, height: 800 }),
  };
  const reanimated = {
    __esModule: true,
    default: { View: "AnimatedView", Text: "AnimatedText" },
    Easing: { out: (value) => value, cubic: noop },
    runOnJS: (fn) => fn,
    useSharedValue: (value) => React.useRef({ value }).current,
    useAnimatedStyle: (fn) => fn(),
    withSpring: (value) => value,
    withTiming: (value) => value,
    /* The screen's own motion helpers. Tests exercise lifecycle and cache
       behaviour, not animation curves, so these resolve to their resting state:
       reduced motion off, and cancels that cannot strand a shared value. */
    cancelAnimation: noop,
    useReducedMotion: () => false,
    interpolate: (value) => value,
    Extrapolation: { CLAMP: "clamp", EXTEND: "extend", IDENTITY: "identity" },
  };
  const memory = require(path.resolve(__dirname, "../../lib/transcriptMemory.ts"));
  /* Each harness is a fresh app launch: no snapshot survives from the previous
     test's account. */
  memory.clearTranscriptMemory();
  /* `warm` is how a test says "this chat was opened/primed before the tap" —
     the inbox prefetch, or the same conversation opened a moment ago. It seeds
     the REAL snapshot module, so a test can assert what the first committed
     frame contains instead of asserting on strings. */
  if (options.warm) {
    const warmth = options.warm;
    if (warmth.conversation !== null) {
      memory.rememberConversation("me", params.conversationId, warmth.conversation ?? { id: params.conversationId, user_a: "me", user_b: "peer" });
    }
    if (warmth.rows) memory.rememberTranscript("me", params.conversationId, warmth.rows);
    if (warmth.calls) memory.rememberCallEntries("me", params.conversationId, warmth.calls);
  }
  const query = (table) => {
    let range = [0, 119];
    const chain = {
      then: (resolve, reject) => Promise.resolve(table === "call_logs" && options.callLogResponse ? options.callLogResponse(...range) : table === "friend_requests" ? (options.friendRequestResponse?.() ?? { data: null, error: null }) : { data: [], count: 0, error: null }).then(resolve, reject),
    };
    for (const key of ["select", "eq", "or", "order", "limit", "in", "neq", "is", "update", "delete", "insert", "maybeSingle"]) {
      chain[key] = () => chain;
    }
    chain.range = (from, to) => { range = [from, to]; return chain; };
    return chain;
  };
  const supabase = {
    from: query,
    /* The load path asks Postgres for the free-tier trial balance alongside the
       transcript (`chat_text_trial_remaining`). Answer it like an empty server
       response so the screen reads "no trial data" instead of throwing. */
    rpc: async () => ({ data: null, count: 0, error: null }),
    channel: () => {
      const channel = {
        active: true, handlers: [],
        on(_type, filter, callback) { this.handlers.push({ filter, callback }); return this; },
        subscribe() { return this; },
      };
      channels.push(channel);
      return channel;
    },
    removeChannel: async (channel) => { channel.active = false; },
  };
  const emit = (table, eventType, row) => {
    for (const channel of channels.filter((entry) => entry.active)) {
      for (const { filter, callback } of channel.handlers) {
        if (filter.table === table && (filter.event === "*" || filter.event === eventType)) {
          callback({ eventType, new: row, old: row });
        }
      }
    }
    if (table === "direct_messages") {
      for (const callback of inboxListeners) callback({ eventType, new: row, old: row });
    }
  };
  const openConversation = options.fetchConversation ?? (async (id) => ({ id, user_a: "me", user_b: "peer" }));
  const fetchMessages = options.fetchMessages ?? (async () => []);
  const loadCache = options.loadCache ?? (async () => null);
  const stableToast = { showToast: noop };
  const mediaPicker = { MediaTypeOptions: { Images: "images" }, UIImagePickerPreferredAssetRepresentationMode: { Compatible: "compatible" },
    launchImageLibraryAsync: options.pickPhoto ?? (async () => ({ canceled: true, assets: [] })),
    launchCameraAsync: async () => ({ canceled: true, assets: [] }), requestCameraPermissionsAsync: async () => ({ granted: true }) };
  const mocks = {
    __fallback: (request) => request.startsWith("@/components/") ? componentModule : undefined,
    "react-native": native,
    "react-native-reanimated": reanimated,
    "react-native-gesture-handler": { Gesture: { Pan: gesture, LongPress: gesture, Race: gesture }, GestureDetector: passthrough },
    "react-native-safe-area-context": { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
    "expo-router": { router: { prefetch: noop, push: noop, replace: noop, back: noop }, useLocalSearchParams: () => params,
      usePathname: () => "/conversation", useSegments: () => ["conversation"],
      useFocusEffect: (effect) => React.useEffect(effect, [effect]) },
    /* Glass renders the app's own native blur view. The harness mounts it as a
       host element so a screen's tree (and its child identity) is still
       observable — see lib/safeBlur.tsx. */
    "@/lib/safeBlur": { BlurView: "BlurView", BlurTargetView: "BlurTargetView", BlurTargetContext: React.createContext(null) },
    "expo-image": { Image: "Image" },
    "expo-linear-gradient": { LinearGradient: "LinearGradient" },
    "expo-clipboard": { setStringAsync: async () => true },
    "expo-image-picker": mediaPicker,
    "expo-file-system/legacy": {},
    "expo-media-library": { Asset: { create: asyncNoop }, requestPermissionsAsync: async () => ({ granted: true }) },
    /* The image manipulator is another native boundary: its package entry is
       `src/ImageManipulator.ts`, which imports `expo-modules-core` and needs the
       native module registry to exist. `lib/prepareEditorImage` imports it at
       module scope, so leaving it real stops the whole screen from loading. */
    "expo-image-manipulator": { manipulateAsync: async (uri) => ({ uri, width: 1, height: 1 }),
      SaveFormat: { JPEG: "jpeg", PNG: "png", WEBP: "webp" }, FlipType: { Vertical: "vertical", Horizontal: "horizontal" } },
    "@react-native-async-storage/async-storage": { getItem: async () => null, setItem: asyncNoop, removeItem: asyncNoop },
    "@/components/LinkifiedText": { __esModule: true, default: ({ text }) => React.createElement("Text", null, text) },
    "@/components/chat/ScreenEffectOverlay": { __esModule: true, default: passthrough, playScreenEffectForMessage: noop },
    "@/components/SpringPressable": { SpringPressable: native.Pressable },
    "@/components/BrandIcon": { BrandIonicons: "Icon" },
    "@/components/chat/MediaPicker": { __esModule: true, default: Picker },
    /* Chunk B lazy subtrees: the screen imports the wrappers; the harness
       stands the same Picker/Editor mocks behind them so mount counts and
       element names keep meaning what they meant. */
    "@/components/chat/LazyConversationSubtrees": {
      LazyMediaPicker: Picker,
      LazyPhotoSendPreview: Editor,
      LazyMessageActionMenu: passthrough,
      LazyConnectionCeremony: passthrough,
      LazyPhotoViewer: passthrough,
      LazyVoiceRecorderPanel: passthrough,
      LazyPaperPlaneFlight: passthrough,
      preloadConversationSubtrees: () => ({ cancel: () => {} }),
      prefetchReactionEmojisLazy: () => {},
    },
    /* EMOJI MOTION IS A CONTEXT, NOT A COMPONENT. The conversation screen wraps
       its transcript in `ChatEmojiContext.Provider` — the real Context exported
       by components/chat/EmojiPulse — and every emoji row reads the viewport
       visibility and the screen's motion flag out of it. The generic
       "@/components/" fallback cannot stand in for that: a stubbed component is
       a function, it has no `.Provider`, and the screen would throw on the
       element that carries the flags before a single assertion ran. So the
       harness registers a real Context with a working visibility store, and the
       animated row as a leaf that still renders the message payload (which is
       what a render test is actually looking for). */
    "@/components/chat/EmojiPulse": { ChatEmojiContext, EmojiPulse: mockEmojiPulse },
    "@/components/chat/MediaScope": { ChatMediaScopeContext: React.createContext(null) },
    "@/components/chat/AnimatedEmojiMessage": {
      __esModule: true,
      default: ({ text }) => React.createElement("Text", null, text),
    },
    "@/lib/animatedEmojiPreference": {
      animatedEmojisEnabled: () => true,
      animatedEmojiReducedMotion: () => false,
      loadAnimatedEmojiPreference: async () => {},
      setAnimatedEmojisEnabled: noop,
    },
    "@/components/chat/PhotoSendPreview": { PhotoSendPreview: Editor },
    "@/components/skeleton/presets": { ConversationSkeleton: Skeleton, ChatBubbleRowsSkeleton: ChatBubbleRows },
    "@/components/chat/MessageActionMenu": { BUBBLE_STYLES: [], BUBBLE_STYLE_KEY: "bubble-style", MessageActionMenu: passthrough, prefetchReactionEmojis: () => {} },
    "@/components/VoiceNotePlayer": { VoiceNotePlayer: mockComponent("VoiceNotePlayer"), VoiceNotePreview: mockComponent("VoiceNotePreview") },
    "@/components/Sheet": { Sheet: passthrough, SheetRow: passthrough, ConfirmSheet: passthrough },
    "@/lib/localFirst/database": { subscribeLocal: () => noop, withAccountDb: async () => null, getLocalValue: options.getLocalValue ?? (async (_owner,_key,fallback) => fallback), setLocalValue: options.setLocalValue ?? asyncNoop },
    "@/lib/localFirst/repository": { clearConversationUnread: asyncNoop, localConversation: options.localConversation ?? (async (_owner, id) => ({ id, user_a: "me", user_b: "peer" })), saveConversations: asyncNoop, localReactions: async () => [], saveReactions: asyncNoop, tombstoneMessage: asyncNoop,
      /* Structured sync cursors: the simulated local DB holds no server-synced
         rows, so the newest-row peek is null and the cursor read is null. The
         screen's decision then takes its documented full-fetch fallback, which
         is the path these render contracts exercise. Real cursor behaviour
         against SQLite is covered by tests/offline-first-v2.test.cjs. */
      localNewestServerMessage: async () => null, getConversationSyncCursor: async () => null, setConversationSyncCursor: asyncNoop },
    "@/lib/localFirst/sender": { sendQueuedEntry: async () => ({ ok: true }) },
    "@/lib/localFirst/media": { retainMedia: async input => input.uri, releaseStaging: asyncNoop, currentMediaOwner: () => options.mediaOwner ?? null, localMedia: options.localMedia ?? (async () => null) },
    "@/lib/useBubblePreference": { useBubblePreference: () => ["aurora", noop] },
    "@/lib/messageReceipts": { queueRead: asyncNoop, queueDelivered: asyncNoop },
    "@/lib/activeConversation": { enterConversation: () => noop },
    "@/lib/inboxLive": { subscribeInboxLive: (_owner, callback) => { inboxListeners.add(callback); return () => inboxListeners.delete(callback); } },
    "@/lib/chatDraft": { loadChatDraft: async () => "", saveChatDraft: asyncNoop },
    "@/lib/push": { dismissDeviceNotification: asyncNoop },
    "@/lib/idleTask": { scheduleIdleTask: (task) => { task(); return { cancel: noop }; } },
    "@/lib/uiWork": { scheduleUiWork: (task) => { task(); return { cancel: noop }; }, isUiWorkPaused: () => false },
    "@/lib/blur": { BLUR_METHOD: "none", BLUR_REDUCTION: 1, BLUR_REDUCTION_LIST: 1 },
    "@/lib/chatProfileIntent": { rememberChatProfilePreview: noop, takeChatProfileIntent: () => null },
    "@/lib/verified": { useVerified: () => false },
    "@/lib/messageMenuFocus": { isMenuFocused: () => false, setMenuFocusedMessageId: noop, subscribeMenuFocus: () => noop },
    "@/lib/outbox": { enqueue: noop, kickOutbox: noop, outboxFor: (id) => outbox.filter((entry) => entry.conversationId === id), registerOutboxSender: () => noop, retryOutboxEntry: asyncNoop, useOutbox: () => outbox },
    "@/lib/net": { isOnline: () => options.online !== false, isTransportError: () => false, reportReachable: noop, reportUnreachable: noop,
      subscribeNetwork: () => noop, useReconnect: (callback) => React.useEffect(() => { reconnectCallbacks.add(callback); return () => { reconnectCallbacks.delete(callback); }; }, [callback]) },
    "@/lib/offlineCache": { cacheKey: (...keys) => keys.join(":"), peekCacheSync: () => null,
      readCache: options.readBlob ?? (async () => null),
      writeCache: async (key, data) => { calls.blobWrites.push({ key, data }); },
      writeCacheDeferred: (key, data) => { calls.blobWrites.push({ key, data }); return Promise.resolve(); } },
    /* Every transcript-store call is scoped to the account first and the
       conversation second (lib/messageStore.ts). */
    /* THE RAM TRANSCRIPT SNAPSHOT IS REAL, NOT STUBBED.
       lib/transcriptMemory.ts is pure process state (no SQLite, no network), and
       the chat screen reads it inside its state initialisers — so a stub here
       would silently disable the very first-paint behaviour the render tests are
       meant to observe. `options.warm` lets a test pre-seed a conversation. */
    "@/lib/transcriptMemory": memory,
    /* The expiry clock itself touches the local database; a harness screen only
       needs the synchronous answer and a no-op hydrate. */
    "@/lib/chatExpiry": {
      expiryConversationIds: () => new Set(options.expiryOn ? [params.conversationId] : []),
      isConversationOnExpiryClock: (id) => Boolean(options.expiryOn && id === params.conversationId) || options.expiryOn === "all",
      resetExpiryClockCache: noop,
      hydrateExpiryClock: asyncNoop,
      purgeExpiredLocalCallHistory: asyncNoop,
      sweepAndPurgeExpiredChats: asyncNoop,
    },
    "@/lib/messageStore": { loadTranscript: (_owner, id) => { calls.cache.push(id); return loadCache(id); },
      loadTranscriptBefore: options.loadOlderCache ?? (async () => []),
      loadTranscriptAfter: options.loadNewerCache ?? (async () => []),
      saveTranscript: async (_owner, id, rows) => { calls.saves.push({ id, rows }); },
      removeTranscriptMessages: async (_owner, id, rows) => { calls.removes.push({ id, rows }); },
      reconcileCachedRange: async (_owner, id, range) => { calls.reconciles.push({ id, range }); } },
    "@/lib/messageStoreCore": pure.store,
    "@/lib/messageHistoryCore": pure.history,
    "@/lib/bubbleShape": pure.bubble,
    "@/lib/reactions": pure.reactions,
    "@/lib/badges": { refreshBadges: asyncNoop },
    "@/lib/coins": { BUBBLE_STYLE_COST: 5, FREE_MESSAGE_COUNT: 20, SEND_IMAGE_COST: 10, SEND_VOICE_COST: 20, UNLOCK_CHAT_COST: 40, fetchWallet: async () => ({ balance: 100 }) },
    "@/lib/bubbleStyle": { migrateBubbleStyleKey: () => "aurora", bubbleStyleOf: () => ({ colors: ["#000", "#fff"], label: "Aurora" }),
      watchBubbleStyleState: () => noop, fetchBubbleStyleState: async () => ({ owned: new Set(["aurora"]), current: null }), isBubbleStyleKey: () => true },
    "@/lib/calls/callGate": { useCallGate: () => ({ gate: null, justUnlocked: false, dismissCeremony: noop }) },
    "@/lib/dms": { fetchConversation: (id) => { calls.conversationCount = (calls.conversationCount ?? 0) + 1; return openConversation(id); }, fetchMessages: (id, limit, before) => { calls.network.push({ id, before }); return fetchMessages(id, limit, before); },
      randomId: () => "test-client-id", fetchHiddenMessageIds: async () => new Set(), fetchPinnedMessageIds: async () => new Set(),
      otherParticipant: () => "peer", areFriends: async () => options.isFriend ?? true, chatGate: async () => ({ unlocked: true, isFriend: options.isFriend ?? true, canSendFree: true }),
      markDelivered: asyncNoop, markRead: asyncNoop, stampConversationRead: asyncNoop, sweepExpiredPins: asyncNoop, PIN_DURATIONS: [] },
    "@/lib/friends": { acceptRequest: options.acceptRequest ?? (async () => ({ ok: true })), declineRequest: options.declineRequest ?? (async () => ({ ok: true })) },
    "@/lib/emoji": { loadEmojiCategories: async () => [], readRecentEmojis: async () => [] },
    "@/lib/emoji/index": { pushRecentEmoji: asyncNoop },
    "@/lib/chatMedia": { BUNDLED_STICKER_SIZE: 1, pushRecentSticker: asyncNoop, stickerSource: () => null },
    "@/lib/stickerFavorites": { readStickerFavorites: async () => [] },
    "@/lib/errors": { safeErrorMessage: (_error, fallback) => fallback ?? "Something went wrong" },
    "@/lib/observeBridge": { beginObserveTiming: () => undefined, recordObserveEvent: noop },
    "@/lib/useObserveScreenReady": { useObserveScreenReady: noop },
    "@/lib/realtime": { subscriptionTopic: (value) => value },
    "@/lib/typing": { typingManager: { subscribe: () => noop, setTyping: asyncNoop, setRecording: asyncNoop } },
    "@/lib/calls/callSession": { callSession: { attachThread: () => noop, startCall: asyncNoop } },
    "@/lib/uploads": { isCloudinaryUrl: () => false },
    "@/lib/userStickers": { saveReceivedSticker: asyncNoop },
    "@/lib/calls/webrtcStub": { WEBRTC_AVAILABLE: false },
    "@/lib/calls/callFormat": { callBackRestriction: () => null, canCallBack: () => false, describeCallEntry: () => "" },
    "@/lib/format": { clockTime: () => "12:00", dayDivider: () => "" },
    "@/lib/presence": { presenceManager: { subscribe: () => noop, connect: asyncNoop } },
    "@/lib/haptics": { vibrate: noop },
    "@/lib/identity": { useAnonName: () => "Anonymous" },
    "@/lib/chatNames": { useChatIdentities: () => ({ rows: ids }) },
    "@/lib/session": { useSession: () => ({ userId: "me", session: { access_token: "token" } }) },
    "@/lib/toast": { useToast: () => stableToast },
    "@/lib/theme": { useStyles: () => styles, useMediaScale: () => 1, CHAT: color, COLORS: color, FILLS: color,
      GLASS: { tint: "dark" }, GRADIENT_COLORS: ["#000", "#fff"], RADIUS: color },
    "@/lib/supabase": { supabase },
    "@/lib/blocks": { unblockUser: asyncNoop },
    "@/lib/useVoiceRecorder": { useVoiceRecorder: () => recorder },
    "@/lib/keyboardLift": { claimKeyboardLift: () => noop },
    "@/lib/sendTone": { playSendTone: asyncNoop },
  };
  const filename = path.resolve(__dirname, "../../app/conversation.tsx");
  const Screen = loadTsx(filename, mocks).default;
  return { Screen, params, calls, emit, reconnect: () => { for (const callback of reconnectCallbacks) callback(); } };
};
