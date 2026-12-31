import { beginVoiceClaim, rememberVoiceClaim } from "@/lib/voicePlaybackFocus";
import { PopupTextInput } from "@/components/PopupTextInput";
import { withReadDeadline } from "@/lib/readDeadline";
import { pendingMessage } from "@/lib/localFirst/pendingMessage";
import { getLocalValue,setLocalValue } from "@/lib/localFirst/database";
import { clearConversationUnread, getConversationSyncCursor, localConversation, localNewestServerMessage, localReactions, saveReactions, saveConversations, setConversationSyncCursor, tombstoneMessage } from "@/lib/localFirst/repository";
import { sendQueuedEntry } from "@/lib/localFirst/sender";
import { retainMedia, localMedia, releaseStaging, currentMediaOwner } from "@/lib/localFirst/media";
import { borderlessPopupStyle } from "@/lib/popupChrome";
import { useSwipeBackBlock } from "@/lib/swipeBackGate";
import { apiUrl } from "@/lib/publicUrls";
import { MotionPresence } from "@/components/SpringModal";
import { MOTION, MOTION_TIMING } from "@/lib/motion";
import { TYPE } from "@/lib/typography";
import { viewOnceCorners } from "../../shared/viewOncePresentation";
import LinkifiedText from "@/components/LinkifiedText";
import WebsitePreview from "@/components/WebsitePreview";
import { createMediaScope } from "@/lib/mediaScope";
import { ChatMediaScopeContext } from "@/components/chat/MediaScope";
import { readableBubble } from "@/lib/bubbleContrast";
import { bubbleStyleForTheme } from "@/lib/bubbleStyleCore";
import { emojiSafeLineHeight } from "@/lib/emojiFit";
import { messageEmojiCount, createMessageVisibility } from "../../shared/chatEmoji";
import { ChatEmojiContext } from "@/components/chat/EmojiPulse";
import AnimatedEmojiMessage from "@/components/chat/AnimatedEmojiMessage";
import { withOperationDeadline } from "../../shared/operationDeadline";
import { createRemovalLedger } from "../../shared/optimisticRemoval";
import { useOpenedActivity } from "@/lib/useOpenedActivity";
import { TypingDots } from "@/components/chat/TypingDots";
import { useMotionActive } from "@/lib/useMotionActive";
import { MessageArrival } from "@/components/chat/MessageMotion";
import { prepareEditorImage } from "@/lib/prepareEditorImage";
import { subscribeInboxLive } from "@/lib/inboxLive";
import { hydrateExpiryClock, isConversationOnExpiryClock, sweepAndPurgeExpiredChats } from "@/lib/chatExpiry";
import { peekCallEntries, peekConversation, peekTranscript, rememberCallEntries, rememberConversation, rememberTranscript } from "@/lib/transcriptMemory";
import { buildTranscriptRows, createTranscriptRowCache, type TranscriptRow } from "@/lib/transcriptRowsCore";
import { createSingleFlight } from "@/lib/singleFlightCore";
import { isCallEntryVisible, pruneExpiredCallEntries } from "../../shared/chatExpiry";
import { queueDelivered as markDelivered, queueRead as markRead } from "@/lib/messageReceipts";
import { useScreenActive } from "@/lib/useScreenActive";
import { canEditDM } from "../../shared/dmPolicy";
import { SparkTextInput } from "@/components/ui/SparkTextInput";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { BlurView, BlurTargetView } from "@/lib/safeBlur";
import { enterConversation } from "@/lib/activeConversation";
import { loadChatDraft, saveChatDraft } from "@/lib/chatDraft";
import { dismissDeviceNotification } from "@/lib/push";
import { scheduleUiWork } from "@/lib/uiWork";
import { BLUR_METHOD, BLUR_REDUCTION, BLUR_REDUCTION_LIST } from "@/lib/blur";

/** Minimal, not a frost wall: the composer sits under the reader's eyes all day
    and the text inside it has to stay crisp. 24 is the web's 12px blur read as
    an intensity. */
const COMPOSER_BLUR_INTENSITY = 24;
import { Image } from "expo-image";
import { LoadingImage } from "@/components/LoadingImage";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { LinearGradient } from "expo-linear-gradient";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
  type SetStateAction,
} from "react";
import { Alert, AppState, BackHandler, Image as NativeImage, NativeModules, NativeEventEmitter, DeviceEventEmitter, Keyboard, Platform, FlatList, Share, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import * as FileSystem from "expo-file-system/legacy";
/* expo-image-picker / expo-clipboard / expo-media-library are required
   lazily in the handlers that use them (chunk B): opening a chat must not
   evaluate three native-module graphs for actions most chats never take.
   Saving to the library goes through `Asset.create` (expo-media-library 57);
   `createAssetAsync` from the package root is deprecated and throws at
   runtime in SDK 57. */
import Animated, { cancelAnimation, Easing, runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Avatar } from "@/components/Avatar";
import { rememberChatProfilePreview, takeChatProfileIntent, type ChatProfileIntent } from "@/lib/chatProfileIntent";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { useVerified } from "@/lib/verified";
import ChatDoodleBackground from "@/components/ChatDoodleBackground";
import { ChatPrivacyNotice } from "@/components/chat/ChatPrivacyNotice";
import type { MenuAnchor } from "@/components/chat/MessageActionMenu";
import { scheduleIdleTask } from "@/lib/idleTask";
import { useBubblePreference } from "@/lib/useBubblePreference";
import { isMenuFocused, setMenuFocusedMessageId, subscribeMenuFocus } from "@/lib/messageMenuFocus";
import { BackButton } from "@/components/ui/BackButton";
import ScreenEffectOverlay, { playScreenEffectForMessage } from "@/components/chat/ScreenEffectOverlay";
import {
  LazyConnectionCeremony,
  LazyMediaPicker,
  LazyMessageActionMenu,
  LazyPaperPlaneFlight,
  LazyPhotoSendPreview,
  LazyPhotoViewer,
  LazyVoiceRecorderPanel,
  preloadConversationSubtrees,
  prefetchReactionEmojisLazy,
} from "@/components/chat/LazyConversationSubtrees";
import { loadEmojiCategories, readRecentEmojis } from "@/lib/emoji";
import type { EditedPhoto, PendingPhotoPreview } from "@/components/chat/PhotoSendPreview";
import { ViewOnceContent } from "@/components/ViewOnceContent";
import { IconButton } from "@/components/GradientButton";
import { EmptyState, LoadingScreen } from "@/components/Screen";
import { ChatBubbleRowsSkeleton, ConversationSkeleton } from "@/components/skeleton/presets";
import {
  enqueue as enqueueOutbox,
  kickOutbox,
  outboxFor,
  registerOutboxSender,
  retryOutboxEntry,
  useOutbox,
  type OutboxEntry,
} from "@/lib/outbox";
import { isOnline, isTransportError, reportReachable, reportUnreachable, subscribeNetwork, useReconnect } from "@/lib/net";
import { cacheKey, peekCacheSync, readCache, writeCacheDeferred } from "@/lib/offlineCache";
import { loadTranscriptAround, loadTranscriptAfter, loadTranscriptBefore, loadTranscript, reconcileCachedRange, removeTranscriptMessages, saveTranscript } from "@/lib/messageStore";
import { ownsOfflineConversation, hydrateCachedTranscript, normalizeCachedTranscript } from "@/lib/messageStoreCore";
import { compareMessageCursor, diffTranscriptCache, fetchRecentThroughAnchor, mergeCachedWithLive, reconcileOlderMessages, reconcileRecentMessages, type MessageCursor, type StartupMessageChange } from "@/lib/messageHistoryCore";
import { ConfirmSheet, Sheet, SheetRow } from "@/components/Sheet";
import { VoiceNotePlayer, VoiceNotePreview } from "@/components/VoiceNotePlayer";
import { refreshBadges } from "@/lib/badges";
import { SEND_IMAGE_COST, SEND_VOICE_COST, UNLOCK_CHAT_COST, fetchWallet } from "@/lib/coins";
import {
  applyBubbleStyle,
  bubbleStyleFailureMessage,
  fetchBubbleStyleState,
  watchBubbleStyleState,
  type BubbleStyleKey,
} from "@/lib/bubbleStyle";
import { useCallGate } from "@/lib/calls/callGate";
import {
  areFriends,
  claimAudio,
  claimPhoto,
  fetchConversation,
  fetchHiddenMessageIds,
  fetchMessages,
  fetchMessagesAfter,
  hideMessageForMe,
  chatGate,
  otherParticipant,
  sendMediaMessage,
  sendMessage,
  sendPhotoMessage,
  sendVoiceNote,
  fetchPinnedMessageIds,
  pinMessage,
  PIN_DURATIONS,
  stampConversationRead,
  sweepExpiredPins,
  unpinMessage,
  unlockChat,
  randomId,
} from "@/lib/dms";
import { pushRecentEmoji } from "@/lib/emoji/index";
import { BUNDLED_STICKER_SIZE, pushRecentSticker, stickerSource, type StickerDef } from "@/lib/chatMedia";
import {
  addStickerFavorite,
  readStickerFavorites,
  removeStickerFavorite,
} from "@/lib/stickerFavorites";
import { safeErrorMessage } from "@/lib/errors";
import { beginObserveTiming, recordObserveEvent } from "@/lib/observeBridge";
import { useObserveScreenReady } from "@/lib/useObserveScreenReady";
import { subscribePostgres } from "@/lib/realtimeDispatch";
import { shouldRevalidate } from "@/lib/freshness";
import { typingManager } from "@/lib/typing";
import { callSession } from "@/lib/calls/callSession";
import { isCloudinaryUrl } from "@/lib/uploads";
import { saveReceivedSticker } from "@/lib/userStickers";
import { WEBRTC_AVAILABLE } from "@/lib/calls/webrtcStub";
import {
  callBackRestriction,
  canCallBack,
  describeCallEntry,
  type CallEntryInfo,
} from "@/lib/calls/callFormat";
import { clockTime, dayDivider } from "@/lib/format";
import {
  BUBBLE_PAD_H,
  BUBBLE_PAD_V,
  bubbleRadii,
  gapAbove,
  QUOTE_RADIUS,
  QUOTE_STRIP,
  type BubblePosition,
} from "@/lib/bubbleShape";
import { presenceManager } from "@/lib/presence";
import { vibrate } from "@/lib/haptics";
import { useAnonName } from "@/lib/identity";
import { useSession, useUserId } from "@/lib/session";
import { useToast } from "@/lib/toast";
import { useMediaScale, CHAT, COLORS, FILLS, GLASS, GRADIENT_COLORS, RADIUS, useStyles } from "@/lib/theme";
import { supabase } from "@/lib/supabase";
import { unblockUser } from "@/lib/blocks";
import { acceptRequest, declineRequest } from "@/lib/friends";
import { useVoiceRecorder } from "@/lib/useVoiceRecorder";
import { claimKeyboardLift } from "@/lib/keyboardLift";
import { playSendTone } from "@/lib/sendTone";
import type { ChatReaction, ConversationRow, DirectMessage, VoiceRecording } from "@/lib/types";
import {
  groupReactionsByMessage,
  mergeAuthoritativeReactions,
  myReactionEmoji,
  previewReactionToggle,
  reactionKey,
  removeReaction,
  restoreReaction,
  summarizeReactionChips,
  upsertReaction,
  type ReactionChip,
} from "@/lib/reactions";

/** One rendered line: a message, a call-log entry, or a day divider.
 *  Identity is stable across rebuilds (lib/transcriptRowsCore) so the
 *  memoized row below can actually bail out when a new message lands. */
type Row = TranscriptRow<DirectMessage, CallEntryInfo>;

const transcriptKeyExtractor = (item: Row) => item.id;

type CacheHydration = { conversationId: string; rows: DirectMessage[] };
type CachePersistenceHint = {
  conversationId: string;
  oldest: MessageCursor | null;
  /** The newest row the server page contained; arrivals above it are not audited. */
  newest: MessageCursor | null;
  reachedStart: boolean;
  serverBeatCache: boolean;
  touched: Set<string>;
  deletedIds: string[];
};
type MessageState = { rows: DirectMessage[]; hydration: CacheHydration | null; persistence: CachePersistenceHint | null };

/** How many call-log rows a thread loads (the newest ones). */
const CALL_LOG_LIMIT = 200;

/** Messages per history page. The web chat's `MESSAGES_PAGE_SIZE` is 400;
    the native thread's first page is 60 (the pre-pagination default), and
    each scroll-to-top fetch pulls the same number of older rows. */
const MESSAGE_PAGE_SIZE = 60;
/** Keep a slow or stalled first sync from holding the entire screen forever. */
const CHAT_OPEN_BUDGET_MS = 4_000;
/** Within this many points of the end counts as "at the bottom". */
const NEAR_BOTTOM_PX = 140;
/** Native row measurement usually returns on the next UI turn; never hold the menu past this. */
const MENU_MEASURE_TIMEOUT_MS = 100;
/** A fresh measurement may correct the pre-measured anchor, but only when the
 *  row really moved — jitter must not twitch the card under the finger. */
const MENU_ANCHOR_DRIFT_PX = 8;
/** The web's sent/received bubble cap: content width, never past 80% of the
 *  column, on BOTH sides - a quoted reply does not earn a wider bubble. */
const BUBBLE_MAX_WIDTH_FRACTION = 0.80;
/** Reaction pills drawn on one bubble before the rest become a "+N" count. */
const REACTION_CHIPS_VISIBLE = 3;

/** Measure a row in window coordinates. Never throws, and reports `null` when
 *  the native view cannot answer: the menu then takes the full-screen sheet
 *  rather than drawing itself at (0, 0). */
function measureTranscriptRow(node: View | null, done: (anchor: MenuAnchor | null) => void) {
  if (!node) {
    done(null);
    return;
  }
  try {
    node.measureInWindow((x, y, width, height) => {
      const valid = [x, y, width, height].every(Number.isFinite) && width > 0 && height > 0;
      done(valid ? { x, y, width, height } : null);
    });
  } catch {
    done(null);
  }
}

/** The one-line preview the pin bar and the duration sheet show. */
function makeOptimisticMessageId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function messagePreview(message: DirectMessage): string {
  if (message.content?.trim()) return message.content.trim();
  if (message.audio_path || message.audio_viewed_at) return "Voice note";
  if (message.image_path || message.image_viewed_at) return "Photo";
  if (message.media_kind === "sticker") return "Sticker";
  if (message.media_kind === "gif") return "GIF";
  return "Message";
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizeRouteId(raw: unknown): string {
  if (Array.isArray(raw)) return normalizeRouteId(raw[0]);
  if (typeof raw !== "string") return "";
  let value = raw.trim();
  if (!value) return "";

  if (value.startsWith("[") && value.endsWith("]")) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return normalizeRouteId(parsed[0]);
    } catch {
      // fall through — it may just be a bracketed slug that isn't JSON.
    }
  }

  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1).trim();
  }

  return value;
}

function persistedMessageId(raw: string | null | undefined): string | null {
  const normalized = normalizeRouteId(raw);
  return UUID_RE.test(normalized) ? normalized : null;
}

/**
 * One conversation.
 *
 * A port of `app/chat/[conversationId]/page.tsx`, and the most intricate screen
 * in the app because three separate payment gates and one view-once rule all
 * live in it:
 *
 *   unlock the thread   monthly allowance, then 40 coins once (permanent)
 *   send a photo        included with Premium/Gold; Free pays 10 coins
 *   send a voice note   free on every tier
 *
 * Every one of those is enforced by the database — `unlock_chat_with_coins`,
 * `spend_coins_for_image`, `send_voice_note` — and this screen only reflects
 * what the server decided. A failed spend aborts the send and cleans up after
 * itself; the client never gets to send a paid message for free.
 *
 * VIEW-ONCE MEDIA
 *
 * A photo or a voice note is claimed exactly once, through `/api/photos/view`
 * and `/api/audio/view`, and the claim stamps `image_viewed_at` /
 * `audio_viewed_at` and destroys the asset in the same request that returns the
 * bytes. The bubble keeps its place afterwards, marked viewed — a message that
 * vanishes is a conversation with a hole in it.
 *
 * READ RECEIPTS
 *
 * `readColumnFor` decides which of `user_a_last_read_at` / `user_b_last_read_at`
 * is mine: the schema stores the two directions in columns rather than rows, so
 * "mark read" is one update and both sides can see it. Incoming messages are
 * stamped delivered on arrival, read once the screen has them.
 */
/** Where one conversation's transcript is cached for offline reading. */
function transcriptCacheKey(owner: string | null, conversationId: string | undefined) {
  return `transcript:${owner ?? "signed-out"}:${conversationId ?? "unknown"}`;
}

export default function ConversationAccountRoute() {
  const userId = useUserId();
  const params = useLocalSearchParams() as { conversationId?: string };
  /* Keyed by CONVERSATION as well as account. An in-place param swap
     (notification tap / deep link while a chat is open) otherwise reuses
     this screen instance, and per-thread refs that no reset effect owned —
     historicalWindow, windowEvictions, claimed media, reactions, typing —
     leaked into the new chat: a historical window from chat A silently
     blocked live messages from applying in chat B, so the thread looked
     frozen. Remounting is safe for first paint: the initialisers read the
     RAM transcript snapshot for the new conversation synchronously. */
  return <ConversationScreen key={`${userId ?? "signed-out"}:${normalizeRouteId(params.conversationId)}`} />;
}

function ConversationScreen() {
  const isScreenActive = useScreenActive();
  const motionReadyAt = useRef(Date.now()).current;
  const motionActive = useMotionActive();
  const styles = useStyles(makeStyles);
  const params = useLocalSearchParams() as { conversationId?: string; otherId?: string };
  const conversationId = normalizeRouteId(params.conversationId);
  const mediaScope = useMemo(() => createMediaScope(AppState.currentState === "active"), [conversationId]);
  const recordingScreenFocused = useRef(false);
  const isRecordingScreenFocused = useCallback(() => recordingScreenFocused.current, []);
  useFocusEffect(useCallback(() => {
    recordingScreenFocused.current = true;
    mediaScope.setActive(AppState.currentState === "active");
    const sub = AppState.addEventListener("change", state => mediaScope.setActive(state === "active"));
    return () => { recordingScreenFocused.current = false; sub.remove(); mediaScope.setActive(false); };
  }, [mediaScope]));
  const emojiVisibility = useMemo(() => createMessageVisibility(), [conversationId]);
  const emojiContext = useMemo(() => ({ visibility: emojiVisibility, active: motionActive }), [emojiVisibility, motionActive]);
  const visibilityRef = useRef(emojiVisibility); visibilityRef.current = emojiVisibility;
  const scrollAnchorRef=useRef<string|null>(null);
  const restoredAnchor=useRef<string|null>(null);
  const historicalWindow=useRef(false);
  const windowEvictions=useRef(new Set<string>());
  const loadingNewer=useRef(false);
  const onEmojiViewable = useRef(({ viewableItems }: { viewableItems: Array<{ item: Row }> }) => {
    const visible=viewableItems.filter(entry=>entry.item.kind==="message").at(-1)?.item;
    scrollAnchorRef.current=visible?.kind==="message"?visible.message.id:null;
    visibilityRef.current.update(viewableItems.filter(entry => entry.item.kind === "message").map(entry => entry.item.id));
  }).current;
  const emojiViewability = useRef({ itemVisiblePercentThreshold: 60, minimumViewTime: 180 }).current;
  useFocusEffect(useCallback(() => () => emojiVisibility.update([]), [emojiVisibility]));

  const otherIdParam = normalizeRouteId(params.otherId);

  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const { userId, session } = useSession();
  useEffect(()=>{
    const save=()=>{if(!userId||!conversationId)return;const anchor=atBottomRef.current&&!historicalWindow.current?null:scrollAnchorRef.current;void setLocalValue(userId,`scroll-anchor:${conversationId}`,anchor).catch(()=>{});};
    const subscription=AppState.addEventListener("change",state=>{if(state!=="active")save()});return()=>{subscription.remove();save()};
  },[userId,conversationId]);

  const { showToast } = useToast();

  /* Own keyboard avoidance inside the chat screen so the root KeyboardShift
     wrapper never lifts the header off screen or double-shifts the composer,
     and so Android's keyboardDidHide always returns the bottom offset to 0. */
  useEffect(() => claimKeyboardLift(), []);
  const [rootHeight, setRootHeight] = useState(0);
  const restingRootHeightRef = useRef(windowHeight);

  /* SDK 57's Android blur engine only frosts what an explicit
     `BlurTargetView` contains — the app's ambient target is the static
     themed canvas, which turned the hold-menu backdrop into a flat wall.
     The screen's own content is the target instead, so the menu defocuses
     the real conversation. The menu and the overlays below it stay OUTSIDE
     this wrap: a blurred copy of the menu ghosting into its own backdrop
     is exactly what the wrap must not sample. */
  const contentBlurTarget = useRef<View | null>(null);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [keyboardCoords, setKeyboardCoords] = useState({ height: 0, screenY: 0 });

  useEffect(() => {
    if (!keyboardOpen && windowHeight > 0) {
      restingRootHeightRef.current = Math.max(restingRootHeightRef.current, windowHeight);
    }
  }, [keyboardOpen, windowHeight]);

  useEffect(() => {
    const onShow = (event: { endCoordinates?: { height?: number; screenY?: number } }) => {
      const height = event.endCoordinates?.height ?? 0;
      const screenY = event.endCoordinates?.screenY ?? 0;
      if (height <= 0) {
        setKeyboardOpen(false);
        setKeyboardCoords({ height: 0, screenY: 0 });
        return;
      }
      setKeyboardOpen(true);
      setKeyboardCoords({ height, screenY });
    };
    const onHide = () => {
      setKeyboardOpen(false);
      setKeyboardCoords({ height: 0, screenY: 0 });
    };

    const subs = [
      Keyboard.addListener("keyboardDidShow", onShow),
      Keyboard.addListener("keyboardDidHide", onHide),
      ...(Platform.OS === "ios"
        ? [
            Keyboard.addListener("keyboardWillShow", onShow),
            Keyboard.addListener("keyboardWillChangeFrame", onShow),
            Keyboard.addListener("keyboardWillHide", onHide),
          ]
        : []),
    ];
    return () => {
      subs.forEach((sub) => sub.remove());
    };
  }, []);

  const keyboardInset = useMemo(() => {
    if (!keyboardOpen) return 0;
    const baseHeight = Math.max(restingRootHeightRef.current, rootHeight, windowHeight);
    const osShrink = rootHeight > 0 ? Math.max(0, baseHeight - rootHeight) : 0;
    const rawKeyboardHeight =
      Platform.OS === "android"
        ? keyboardCoords.screenY > 0 && keyboardCoords.screenY < baseHeight
          ? Math.max(baseHeight - keyboardCoords.screenY, keyboardCoords.height + insets.bottom)
          : keyboardCoords.height + insets.bottom
        : keyboardCoords.screenY > 0 && keyboardCoords.screenY < baseHeight
          ? Math.max(baseHeight - keyboardCoords.screenY, keyboardCoords.height)
          : keyboardCoords.height;
    return Math.max(0, rawKeyboardHeight - osShrink);
  }, [insets.bottom, keyboardCoords.height, keyboardCoords.screenY, keyboardOpen, rootHeight, windowHeight]);

  /* The bar sits on the bottom edge: the safe-area inset is trimmed rather
     than added, and while the keyboard is up the root keyboard lift has
     already moved the screen, so the bar needs only the smallest gap. */
  const composerBottomInset = keyboardOpen ? 6 : Math.max(insets.bottom - 12, 8);

  /* THE FIRST FRAME IS THE THREAD, NOT A SKELETON.
   *
   * Opening a chat used to start from an empty transcript and then ask
   * SQLCipher, then the legacy JSON cache, then the server — a usable thread
   * only appeared when one of those answered, and a slow network kept the
   * skeleton up until the open budget expired. That is the "it still waits for
   * the network" report.
   *
   * The screen now paints from the RAM snapshot the last visit (or the inbox's
   * idle prefetch) left behind — synchronously, before any effect runs — and
   * the disk and network then reconcile behind a thread the reader can already
   * scroll and type into. The snapshot is per-account, capped and cleared on
   * an account change (lib/transcriptMemory.ts); nothing here is authoritative.
   */
  const memoryAtOpenRef = useRef<{ conversation: ConversationRow | null; rows: DirectMessage[]; calls: CallEntryInfo[] } | null>(null);
  if (!memoryAtOpenRef.current) {
    memoryAtOpenRef.current = {
      conversation: peekConversation(userId, conversationId),
      rows: peekTranscript(userId, conversationId) ?? [],
      calls: peekCallEntries(userId, conversationId) ?? [],
    };
  }
  const memoryAtOpen = memoryAtOpenRef.current;
  const warmAtOpen = memoryAtOpen.rows.length > 0;

  const [conversation, setConversation] = useState<ConversationRow | null>(memoryAtOpen.conversation);
  // Keep the cache baseline in the same React state as the rows. A realtime
  // update and hydration may be batched before either has rendered; recording
  // a cache snapshot outside the state updater can falsely mark a row deleted.
  const removals = useMemo(() => createRemovalLedger<DirectMessage>(), [conversationId]);
  const [messageState, setMessageState] = useState<MessageState>(() =>
    warmAtOpen
      ? { rows: memoryAtOpen.rows, hydration: { conversationId, rows: memoryAtOpen.rows }, persistence: null }
      : { rows: [], hydration: null, persistence: null }
  );
  const messages = messageState.rows;
  const setMessages = useCallback((action: SetStateAction<DirectMessage[]>) => {
    setMessageState((current) => {
      const rows = removals.filter(typeof action === "function" ? action(current.rows) : action);
      return rows === current.rows ? current : { ...current, rows };
    });
  }, [removals]);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const cacheHydrationRef = useRef(messageState.hydration);
  cacheHydrationRef.current = messageState.hydration;
  const [historyError, setHistoryError] = useState<"latest" | "older" | null>(null);
  /* Warm: the thread is already readable, so nothing gates it on a fetch. */
  const [loading, setLoading] = useState(!warmAtOpen);
  const [online, setOnline] = useState(isOnline());
  useEffect(() => subscribeNetwork(() => setOnline(isOnline())), []);
  const activeConversationRef = useRef(conversationId);
  activeConversationRef.current = conversationId;
  const refreshSeqRef = useRef(0);
  const latestLoadedRef = useRef<MessageCursor | null>(null);
  const hydratedRef = useRef(false);
  const hydrationTaskRef = useRef<{ conversationId: string; promise: Promise<DirectMessage[]> } | null>(null);
  const startupChangesRef = useRef(new Map<string, StartupMessageChange<DirectMessage>>());
  const startupTrackingRef = useRef(false);
  const refreshTouchesRef = useRef(new Set<string>());
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; refreshSeqRef.current++; };
  }, []);

  /* Reaction artwork, warmed at idle after mount — not left until the first
     hold-begin, so even a fast first long-press opens with the loops already
     on disk. Memoized in the menu module: one prefetch per session. */
  useEffect(() => {
    const task = scheduleIdleTask(() => prefetchReactionEmojisLazy());
    const preload = preloadConversationSubtrees();
    return () => { task.cancel(); preload.cancel(); };
  }, []);

  /* FULL HISTORY PAGINATION (web parity). The web chat loads 120 messages
     and pages older ones on scroll-to-top; the native thread used to fetch
     a single 60-row page and promise "scroll up to load older" with no
     handler behind it — so a conversation older than 60 messages showed
     only the newest 60 forever. `fetchMessages` already supports a `before`
     cursor (`created_at` of the oldest loaded row); this wires it to the
     inverted list's `onEndReached` so scrolling to the top fetches the
     previous page and prepends it. `hasMoreHistory` starts true and turns
     false when a page comes back short or empty. */
  const [hasMoreHistory, setHasMoreHistory] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const oldestLoadedRef = useRef<MessageCursor | null>(null);
  const loadingOlderRef = useRef(false);
  /* Every new thread starts with a skeleton, but once data is ready it must
     not pay an artificial delay before the reader can interact. */
  const [openSkeleton, setOpenSkeleton] = useState(!warmAtOpen);
  useObserveScreenReady(Boolean(userId && conversationId) && !loading && !openSkeleton);

  useEffect(() => {
    /* A new thread starts from its own cache and server cursor — and from its
       own RAM snapshot when one is warm, so even a swapped conversation paints
       on the first frame instead of flashing a skeleton. */
    const warm = peekTranscript(userId, conversationId);
    const warmRows = warm ?? [];
    setOpenSkeleton(warmRows.length === 0);
    refreshSeqRef.current++;
    hydratedRef.current = false;
    hydrationTaskRef.current = null;
    startupChangesRef.current.clear();
    startupTrackingRef.current = false;
    refreshTouchesRef.current.clear();
    latestLoadedRef.current = null;
    messagesRef.current = warmRows;
    cacheHydrationRef.current = null;
    setMessageState(
      warmRows.length
        ? { rows: warmRows, hydration: { conversationId, rows: warmRows }, persistence: null }
        : { rows: [], hydration: null, persistence: null }
    );
    setConversation(peekConversation(userId, conversationId));
    setCallEntries(
      Object.fromEntries(
        (peekCallEntries(userId, conversationId) ?? []).map((entry) => [entry.id, entry])
      )
    );
    setLoading(warmRows.length === 0);
    oldestLoadedRef.current = null;
    loadingOlderRef.current = false;
    historicalWindow.current = false;
    windowEvictions.current.clear();
    loadingNewer.current = false;
    restoredAnchor.current = null;
    scrollAnchorRef.current = null;
    setHasMoreHistory(true);
    setLoadingOlder(false);
    setHistoryError(null);
  }, [conversationId]);

  useEffect(() => {
    if (openSkeleton && !loading) setOpenSkeleton(false);
  }, [openSkeleton, loading]);

  useEffect(() => {
    if (!loading || !conversationId) return undefined;
    /* Offline: the cached transcript IS the data. Also bound an apparently
       online but stalled sync. Clearing only openSkeleton is insufficient:
       `loading` itself also gates the entire screen. A late response can
       still reconcile normally, and the visible retry remains available. */
    const timer = setTimeout(() => {
      setHistoryError((current) => current ?? "latest");
      setLoading(false);
    }, isOnline() ? CHAT_OPEN_BUDGET_MS : 700);
    return () => clearTimeout(timer);
  }, [conversationId, loading]);
  /* The draft's value lives in a store the composer subscribes to — see
     createDraftStore above. `setDraft` keeps the name (and the write-before-await
     order) every existing call site and the optimistic-send test expect. */
  const draftRef = useRef("");
  const draftStoreRef = useRef<DraftStore | null>(null);
  if (!draftStoreRef.current) {
    draftStoreRef.current = createDraftStore((next) => {
      draftRef.current = next;
    });
  }
  const draftStore = draftStoreRef.current;
  /* Same name and call shape as the state setter it replaced, so every existing
     call site (and the optimistic-send test that greps for `setDraft("")`) reads
     exactly as before. */
  const setDraft = draftStore.set;

  /* DRAFT PERSISTENCE — see lib/chatDraftCore.ts for the contract and keys.
   *
   * Loading is guarded on "the composer is still empty", so a draft that
   * finishes reading from disk can never overwrite something the person has
   * already started typing. Saving is debounced: the subscription fires on
   * every keystroke, and AsyncStorage is not in that path. A send calls
   * `setDraft("")`, which removes the stored row through the same writer. */
  useEffect(() => {
    if (!userId || !conversationId) return undefined;
    let cancelled = false;
    void loadChatDraft(userId, conversationId).then((stored) => {
      if (cancelled || !stored) return;
      if (draftStore.get()) return;
      setDraft(stored);
    });
    return () => {
      cancelled = true;
    };
  }, [conversationId, draftStore, setDraft, userId]);

  useEffect(() => {
    if (!userId || !conversationId) return undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = draftStore.subscribe(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void saveChatDraft(userId, conversationId, draftStore.get());
      }, 400);
    });
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
      /* Flush immediately on leaving the screen (Back, a call, tab switch):
         the debounce must not be the reason a draft is lost. The key still
         belongs to this conversation because the cleanup captures it. */
      void saveChatDraft(userId, conversationId, draftStore.get());
    };
  }, [conversationId, draftStore, userId]);

  /* Set only after the SERVER refused a send with `daily_chat_limit`. The
     ten-free-text trial is gone: a new chat opens on its first message when the
     day's allowance has room, so the composer must stay open and let the server
     answer. This flag is the post-refusal state, not a prediction. */
  const [locked, setLocked] = useState(false);
  /* A ref mirror of "this conversation has been bought".
     The send callbacks need the current value without re-creating themselves on
     every change, and getting it from stale state is precisely how the old code
     re-locked a paid thread. Kept in sync in one place: the gate read. */
  const unlockedRef = useRef(false);
  /* THE OFFLINE OUTBOX, AS ROWS ON THIS SCREEN.
     A message typed while offline is a real bubble with a clock on it, not a
     toast and not a silent drop. The queue itself lives in `lib/outbox.ts` (so
     it survives leaving the thread and relaunching the app); this screen maps
     its entries for *this* conversation into rows and renders them at the end of
     the transcript, where the server's row will land. */
  const outbox = useOutbox();
  useEffect(()=>{if(!userId||!conversationId)return;let active=true;void localReactions(userId,conversationId,messagesRef.current.map(row=>row.id)).then(rows=>{if(active)setReactions(rows)}).catch(()=>{});return()=>{active=false}},[outbox,userId,conversationId]);

  /* A block between the two of you (202609190003). The friendship rows can
     still exist — a block pauses, it doesn't delete — but nothing may be
     sent or rung while it stands. `byMe` is the half this screen names; the
     other half reads neutrally, because disclosing whose block it is would
     give away the other person's choice. */
  const [blockState, setBlockState] = useState<{ byMe: boolean; either: boolean }>({
    byMe: false,
    either: false,
  });
  const [unblocking, setUnblocking] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [balance, setBalance] = useState<number | null>(null);
  const [claimedPhotos, setClaimedPhotos] = useState<Record<string, string>>({});
  const [claimedAudio, setClaimedAudio] = useState<Record<string, string>>({});
  const claimedAudioRef = useRef(claimedAudio);
  claimedAudioRef.current = claimedAudio;
  const claimedFiles = useRef(new Set<string>());
  const releaseClaimedFile = useCallback((uri: string | undefined) => {
    if (!uri || !FileSystem.cacheDirectory || !uri.startsWith(`${FileSystem.cacheDirectory}viewonce-`)) return;
    claimedFiles.current.delete(uri);
    void FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
  }, []);
  useEffect(() => () => {
    for (const uri of claimedFiles.current) releaseClaimedFile(uri);
    claimedFiles.current.clear();
  }, [releaseClaimedFile]);
  const [playedAudio, setPlayedAudio] = useState<Set<string>>(new Set());
  const [claiming, setClaiming] = useState<Record<string, true>>({});
  const [pendingPhoto, setPendingPhoto] = useState<PendingPhotoPreview | null>(null);
  const pendingPhotoRef = useRef<PendingPhotoPreview | null>(null);
  const photoPickerOpenRef = useRef(false);
  const photoSendLockRef = useRef(false);
  const photoClientRef = useRef<{ uri: string; id: string } | null>(null);
  const [pendingPhotoCaption, setPendingPhotoCaption] = useState("");
  useOpenedActivity(userId, conversationId || undefined);
  const [dmCapabilities, setDmCapabilities] = useState(false);
  useEffect(() => {
    let active = true;
    void Promise.resolve(supabase.rpc("dm_chat_capabilities")).then(({ data, error }) => {
      if (active) setDmCapabilities(!error && data?.voice_modes === true && data?.edit_window_seconds === 900);
    }).catch(() => { if (active) setDmCapabilities(false); });
    return () => { active = false; };
  }, []);
  const [editingMessage, setEditingMessage] = useState<DirectMessage | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const editLock = useRef(false);
  const saveMessageEdit = async () => {
    if (!editingMessage || editLock.current || !editDraft.trim()) return;
    editLock.current = true; setSavingEdit(true);
    try {
      const { data, error } = await supabase.rpc("edit_direct_message", { message_id: editingMessage.id, new_content: editDraft.trim() });
      if (error) throw error;
      const row = Array.isArray(data) ? data[0] : data;
      if (!row?.id) throw new Error("Could not save message");
      setMessages((current) => current.map((message) => message.id === row.id ? { ...message, ...row } : message));
      setEditingMessage(null);
    } catch { showToast("Couldn't edit that message. Text can be edited for 15 minutes after sending.", { variant: "error" }); }
    finally { editLock.current = false; setSavingEdit(false); }
  };
  const [pendingVoice, setPendingVoice] = useState<VoiceRecording | null>(null);
  const voiceSendLockRef = useRef(false);
  const [otherTyping, setOtherTyping] = useState(false);
  const [otherRecording, setOtherRecording] = useState(false);
  /* PRESENCE. The chat header is deliberately simple: the counterpart is either
     online now or offline. Typing/recording temporarily override that line. */
  const [otherOnline, setOtherOnline] = useState(false);
  /* Keep selection by stable message ID; the displayed message is resolved
     from the current transcript so realtime patches cannot leave a stale row. */
  const [menuMessageId, setMenuMessageId] = useState<string | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<MenuAnchor | null>(null);
  const [menuAnchorReady, setMenuAnchorReady] = useState(false);
  const menuMeasureRequestRef = useRef(0);
  const menuMeasureTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const menuPresentedRef = useRef(false);
  const afterMenuExit = useRef<(() => void) | null>(null);
  const finishMessageMenu = useCallback(() => {
    menuPresentedRef.current = false;
    setMenuFocusedMessageId(null); setMenuMessageId(null); setMenuAnchor(null); setMenuAnchorReady(false);
    const action = afterMenuExit.current; afterMenuExit.current = null; action?.();
  }, []);
  const closeMessageMenu = useCallback((afterClose?: () => void) => {
    if (typeof afterClose === "function") afterMenuExit.current = afterClose;
    menuMeasureRequestRef.current += 1;
    if (menuMeasureTimerRef.current) clearTimeout(menuMeasureTimerRef.current);
    menuMeasureTimerRef.current = null;
    // Keep the selected row hidden and retain its geometry until the exit
    // reaches the original bubble. Clearing it here used to flash a fallback.
    if (!menuPresentedRef.current) finishMessageMenu();
    else setMenuAnchorReady(false);
  }, [finishMessageMenu]);

  useEffect(() => () => {
    menuMeasureRequestRef.current += 1;
    if (menuMeasureTimerRef.current) clearTimeout(menuMeasureTimerRef.current);
  }, []);
  const [deleteTarget, setDeleteTarget] = useState<DirectMessage | null>(null);
  const [deleteForMeTarget, setDeleteForMeTarget] = useState<DirectMessage | null>(null);
  /* Device-local delete-for-me tombstones; deletion removes its row immediately. */
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set());
  /* Composer emoji panel: open state plus the keyboard swap the web's
     MediaPicker does (tapping the input closes it — see the input onFocus). */
  const [emojiOpen, setEmojiOpen] = useState(false);
  // Preserve picker state and prewarm it after the chat becomes interactive.
  const [emojiMounted, setEmojiMounted] = useState(false);
  // Warm the picker only after the transcript is interactive. Its hidden
  // frame has no pointer or accessibility surface and stays mounted on close.
  useEffect(() => {
    if (loading) return;
    const task = scheduleUiWork(() => {
      void loadEmojiCategories().catch(() => {});
      setEmojiMounted(true);
    });
    return () => task.cancel();
  }, [loading]);
  /* The DATASET warm must not wait for that idle slot: a tap in the first
     moments of a chat (before the idle task runs) used to mount the panel
     cold — JSON parse, recents read and grid build all landing in the tap
     frame behind the sheet spring. Parsing ~50KB and one AsyncStorage read
     cost a few ms at mount and take the whole first-open latency off the
     tap path; the idle task above still owns mounting the panel itself. */
  useEffect(() => {
    void loadEmojiCategories().catch(() => {});
    void readRecentEmojis().catch(() => []);
  }, []);
  /* The send-plane celebration. The origin is measured in the send handler —
     clearing the composer swaps the send circle for the mic in the same
     frame, so a measurement taken afterwards would land on the top-left of
     the screen (the web repo documents the same trap verbatim). */
  const [flightId, setFlightId] = useState(0);
  const [flightOrigin, setFlightOrigin] = useState<{ x: number; y: number } | null>(null);
  const pendingFlightRef = useRef<{ x: number; y: number } | null>(null);
  const sendButtonRef = useRef<View | null>(null);
  const photoButtonRef = useRef<View | null>(null);
  const [reactions, setReactions] = useState<ChatReaction[]>([]);
  /* The keyed model in lib/reactions.ts is the source of truth; this ref is
     what a handler reads at press time. React may run a state updater later
     (and twice under StrictMode), so a handler that learned `previous` or
     `wasSame` from inside the updater could roll back the wrong reaction —
     which is one of the ways a single tap used to leave two rows behind. */
  const reactionsRef = useRef<ChatReaction[]>([]);
  reactionsRef.current = reactions;
  /** Keys with a write in flight, so a page load cannot drop them. */
  const pendingReactionKeys = useRef<Set<string>>(new Set());
  /** Per-message ordering: the last tap is the one allowed to roll back. */
  const reactionSequence = useRef<Map<string, number>>(new Map());
  const reactionChains = useRef<Map<string, Promise<void>>>(new Map());
  const reactionLoadSequence = useRef(0);
  const loadedMessageIds = useRef<Set<string>>(new Set());
  /* Which messages this thread owns, for the reaction subscription. Updated
     once per transcript change rather than rebuilt inside the event handler. */
  useEffect(() => {
    loadedMessageIds.current = new Set(messages.map((message) => message.id));
  }, [messages]);
  const composerInputRef = useRef<TextInput | null>(null);
  const [replyingTo, setReplyingTo] = useState<DirectMessage | null>(null);
  const [photoViewer, setPhotoViewer] = useState<{ uri: string; caption?: string | null } | null>(null);
  /* Render the cached preference immediately; membership and legacy purchase
     access are rechecked when this screen gains focus. Aurora is always free. */
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeSearchHit, setActiveSearchHit] = useState(0);
  /* FRAME-ONE TRUTH: a synchronous MMKV peek seeds the purchased style into
     the very first frame an opened chat paints - no default-style flash on
     open, no revert on reopen offline. The account fetch below still owns
     the truth; this only decides what the first frame shows. */
  const [bubbleStyleId] = useBubblePreference(userId);
  const [ownedStyles, setOwnedStyles] = useState<Set<BubbleStyleKey> | null>(null);
  const currentBubbleColors = useMemo(
    () => bubbleStyleForTheme(bubbleStyleId, GLASS.paletteId).colors,
    [bubbleStyleId, GLASS.paletteId]
  );
  /* Pins: which messages in this thread are pinned, the message awaiting a
     duration pick, and where the header bar's cycle is. The bar advances only
     when there is more than one pin — a single pin that cycles is a glitch,
     not a feature. */
  const [pinnedIds, setPinnedIds] = useState<Set<string>>(new Set());
  /* Calls exist only between accepted friends — the same gate the web chat
     applies before it attaches the thread to the engine. */
  const [isFriend, setIsFriend] = useState(false);
  const [callAccessReady, setCallAccessReady] = useState(false);
  /* Call cards are part of the same first frame: the snapshot carries them, so
     a thread whose last activity was a call does not open looking empty. */
  const [callEntries, setCallEntries] = useState<Record<string, CallEntryInfo>>(() =>
    Object.fromEntries(memoryAtOpen.calls.map((entry) => [entry.id, entry]))
  );
  /* Whether this conversation is on the 24-hour clock, which decides if aged
     call cards are still part of the timeline. Known synchronously from the
     session cache, refreshed by hydrateExpiryClock and by the sweep. */
  const [callExpiryOn, setCallExpiryOn] = useState(() => isConversationOnExpiryClock(conversationId));
  useEffect(() => {
    setCallExpiryOn(isConversationOnExpiryClock(conversationId));
    if (!userId || !conversationId) return undefined;
    let alive = true;
    void hydrateExpiryClock(userId)
      .then(() => {
        if (alive) setCallExpiryOn(isConversationOnExpiryClock(conversationId));
      })
      /* An unreadable clock is not an error the reader can act on: keep the
         history on screen and let the server's policy decide. */
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [conversationId, userId]);
  const [pinDurationFor, setPinDurationFor] = useState<DirectMessage | null>(null);
  const [pinCursor, setPinCursor] = useState(0);

  const listRef = useRef<FlatList<Row>>(null);
  const scrollIndexRetries = useRef(0);
  /* Inverted timeline: index zero is the newest message and is already aligned
     to the bottom when the list mounts. No delayed scroll target or visible
     scroll-chasing is needed on conversation open. */
  const atBottomRef = useRef(true);
  const [atBottom, setAtBottom] = useState(true);
  const [newBelow, setNewBelow] = useState(0);
  const forceScrollToEndRef = useRef(false);
  const prevContentRowCountRef = useRef(0);
  const prevLatestContentIdRef = useRef<string | null>(null);
  const unreadComputedRef = useRef(false);
  const [unreadAnchor, setUnreadAnchor] = useState<{ id: string; count: number } | null>(null);
  const recorder = useVoiceRecorder(mediaScope, isRecordingScreenFocused);
  const announcingRecording = recorder.isRecording && recorder.status !== "starting";

  /* Stopping is asynchronous (and the five-minute safety cap can stop it
     without a button tap), so the recorder exposes the finished file through a
     one-shot slot. Consume it here and move the composer into its review state.
     Without this bridge the old native panel simply returned to the text
     composer and silently discarded the recording. */
  useEffect(() => {
    if (!recorder.completed) return;
    const finished = recorder.consumeCompleted();
    if (finished) setPendingVoice(finished);
  }, [recorder.completed, recorder.consumeCompleted]);

  /* Tap to start, then use the recorder panel's explicit stop/review/send
     controls. Starting on touch-down and stopping on touch-up made an ordinary
     tap produce a near-zero clip (or race the microphone permission prompt). */
  const beginRecording = useCallback(() => {
    if (recorder.isRecording || pendingVoice || locked || blockState.either) return;
    setEmojiOpen(false);
    vibrate("select");
    void recorder.start();
  }, [blockState.either, locked, pendingVoice, recorder]);

  /* The bubble palette: the stored local choice renders instantly, then the
     account's own state (owned styles + live selection) takes over — a
     purchase on another device lands here without a reinstall. The stored
     value is migrated onto the market's ids first: the old free looks the
     server never knew resolve to the free default, never to a style the
     account does not own. */
  /* Mount-scoped, not focus-scoped (phase 4): tearing the watcher down on
     every blur and rebuilding it on return re-read entitlements and
     rejoined three channels for a profile-page round trip. */
  useEffect(() => {
    setOwnedStyles(null);
    if (!userId) return;
    return watchBubbleStyleState(userId, state => setOwnedStyles(state?.owned ?? null));
  }, [userId]);

  /* Delete-for-me tombstones: one set per account on this device, loaded
     with the screen. The filter itself lives in `visibleMessages` below. */
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    void fetchHiddenMessageIds(userId).then((ids) => {
      if (alive) setHiddenIds(ids);
    });
    return () => {
      alive = false;
    };
  }, [userId]);

  /* WHOSE CHAT THIS IS

     The route carries an `otherId` when we know it — the inbox does — but a
     notification tap only knows the conversation id, and a deep link may know
     neither. The conversation row has both participants, so the other side is
     derived from it whenever it is loaded, and the parameter is only a
     placeholder until then. Everything downstream (the name, the friendship
     check) reads the derived value, never the parameter. */
  const otherId = useMemo(
    () => (conversation && userId ? otherParticipant(conversation, userId) : otherIdParam),
    [conversation, otherIdParam, userId]
  );

  // Web parity: an incoming friend request has an explicit accept/decline
  // state. Only the recipient can act, and a failed lookup is not a denial.
  const [incomingRequest, setIncomingRequest] = useState<string | null>(null);
  const [requestBusy, setRequestBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    let sequence = 0;
    setIncomingRequest(null);
    if (!userId || !otherId || !conversationId) return;
    const refresh = () => {
      if (!isOnline()) return;
      const current = ++sequence;
      void supabase.from("friend_requests").select("id")
        .eq("sender_id", otherId).eq("receiver_id", userId).eq("status", "pending").maybeSingle()
        .then(({ data, error }) => {
          if (alive && current === sequence && !error) setIncomingRequest(data?.id ?? null);
        }, () => {});
    };
    refresh();
    const stop = subscribePostgres({ table: "friend_requests", filter: `receiver_id=eq.${userId}` }, refresh);
    const unsubscribe = subscribeNetwork(() => { if (isOnline()) refresh(); });
    return () => { alive = false; sequence++; unsubscribe(); stop(); };
  }, [userId, otherId, conversationId]);
  const requestLocked = Boolean(incomingRequest && !isFriend && !blockState.either);
  const resolveRequest = useCallback(async (accept: boolean) => {
    if (!userId || !incomingRequest || requestBusy) return;
    setRequestBusy(true);
    /* Optimistic, mirroring the web thread: accept flips the gate to a
       friend chat on the tap and decline leaves for the inbox at once (the
       same end states the server writes produce). A refusal hands the
       banner back — for decline the toast carries the failure and the
       request is still there when the thread is reopened. The banner's own
       busy spinner stays while the write is in flight. */
    const requestId = incomingRequest;
    const wasFriend = isFriend;
    setIncomingRequest(null);
    if (accept) setIsFriend(true);
    else router.replace("/(tabs)/notifications?tab=inbox");
    try {
      const result = accept ? await acceptRequest(userId, requestId) : await declineRequest(userId, requestId);
      if (!result.ok) {
        if (accept) { setIncomingRequest(requestId); setIsFriend(wasFriend); }
        showToast(safeErrorMessage(result.error, "Couldn't update this request."), { variant: "error" });
        return;
      }
      if (accept) showToast("Friend added.", { variant: "success" });
    } catch (error) {
      if (accept) { setIncomingRequest(requestId); setIsFriend(wasFriend); }
      showToast(safeErrorMessage(error, "Couldn't update this request."), { variant: "error" });
    }
    finally { setRequestBusy(false); }
  }, [incomingRequest, requestBusy, userId, showToast, isFriend]);

  const anonymousName = useAnonName(otherId);
  /* Chat anonymity is global: the header shows the anonymous handle only.
     The server no longer returns a peer's real display name, and this screen
     must not reconstruct one from the username, a public profile, or the
     offline cache. The old "peer-name" cache entry held a revealed name; it
     is no longer read or written, and the cache version bump below retires
     any copy already on disk. */
  const name = anonymousName;

  // Pre-mount the ordinary stack destination after the chat settles. The
  // preloaded profile is focus-gated: no membership query or redirect runs
  // behind this screen, and a fast tap never waits for the prefetch.
  const profilePrefetchedFor = useRef("");
  useEffect(() => {
    if (!conversation || !conversationId || !userId ||
        (conversation.user_a !== userId && conversation.user_b !== userId)) return;
    const key = `${userId}:${conversationId}`;
    if (profilePrefetchedFor.current === key) return;
    let active = true;
    const work = scheduleUiWork(() => {
      if (!active) return;
      profilePrefetchedFor.current = key;
      router.prefetch({ pathname: "/chat-profile", params: { conversationId } });
    });
    return () => { active = false; work.cancel(); };
  }, [conversation, conversationId, userId]);

  const profileNavLock = useRef(false);
  const openChatProfile = () => {
    if (!conversationId || profileNavLock.current) return;
    profileNavLock.current = true;
    // A route param is not membership proof: only hand off the id from the
    // already-checked conversation, never a revealed name or private status.
    if (userId && conversation &&
        (conversation.user_a === userId || conversation.user_b === userId)) {
      rememberChatProfilePreview(conversationId, userId, otherParticipant(conversation, userId));
    }
    router.push({ pathname: "/chat-profile", params: { conversationId } });
    setTimeout(() => { profileNavLock.current = false; }, 900);
  };

  /* THE BADGE COMES FROM THE SHARED STORE, NOT FROM THIS SCREEN.
   *
   * This effect used to run `setOtherVerified(false)` and then await
   * `verified_author_ids`, so the header showed a badge, blanked it, and showed
   * it again on every open — and the same person could be verified in the inbox
   * and unverified here. `useVerified` answers from the last server answer in
   * the first frame and refreshes in the background; see lib/verified.ts. */
  const otherVerified = useVerified(otherId);

  // These small checks own the call control independently of the transcript,
  // wallet and message counts. Route hints identify the peer, never grant access.
  useEffect(() => {
    let active = true;
    setCallAccessReady(false);
    setIsFriend(false);
    if (!userId || !otherId || !conversationId) return;
    void Promise.all([
      areFriends(userId, otherId),
      supabase.from("blocked_users").select("user_id")
        .or(`and(user_id.eq.${userId},blocked_user_id.eq.${otherId}),and(user_id.eq.${otherId},blocked_user_id.eq.${userId})`),
    ]).then(([friend, blocks]) => {
      if (!active) return;
      setIsFriend(friend === true);
      if (!blocks.error) {
        const rows = blocks.data ?? [];
        setBlockState({ byMe: rows.some(row => row.user_id === userId), either: rows.length > 0 });
      }
      setCallAccessReady(friend !== null && !blocks.error);
    }).catch(() => {});
    return () => { active = false; };
  }, [userId, otherId, conversationId]);

  /* -----------------------------------------------------------------------
     ROW PLUMBING — stable identities, so typing does not repaint the thread
     --------------------------------------------------------------------
     The defect: the composer's text lives in this screen's state, so every
     keystroke re-rendered the screen — and because `renderItem` was an inline
     arrow closing over that state, it was a new function on every one of those
     renders. FlatList re-renders every mounted cell when `renderItem` changes
     identity, so one character cost a repaint of the whole visible transcript.
     On a long thread that is the difference between typing and stuttering.

     These callbacks are created once. `renderTranscriptItem` (below) depends on
     them plus the thread data itself — never on `draft` — and `TranscriptRow` is
     memoized, so a row only repaints when something it actually reads changes.
     -------------------------------------------------------------------- */
  const openMenuFor = useCallback(
    (messageId: string, node: View | null, premeasured?: MenuAnchor | null) => {
      afterMenuExit.current = null;
      const request = ++menuMeasureRequestRef.current;
      if (menuMeasureTimerRef.current) clearTimeout(menuMeasureTimerRef.current);
      setMenuMessageId(messageId);
      setMenuAnchor(null);
      setMenuAnchorReady(false);
      /* Nothing is ghosted until there is a frame to put the clone on, so the
         bubble cannot blink out and back during a measurement. */
      setMenuFocusedMessageId(null);

      let settled = false;
      let shown: MenuAnchor | null = null;
      const finish = (anchor: MenuAnchor | null) => {
        if (settled || request !== menuMeasureRequestRef.current) return;
        settled = true;
        if (menuMeasureTimerRef.current) clearTimeout(menuMeasureTimerRef.current);
        menuMeasureTimerRef.current = null;
        shown = anchor;
        /* Ghost the real row only when the menu is anchored over it. The
           fallback sheet is drawn over the whole screen, so the bubble behind
           it must stay visible rather than vanish. */
        setMenuFocusedMessageId(anchor ? messageId : null);
        setMenuAnchor(anchor);
        menuPresentedRef.current = true;
        setMenuAnchorReady(true);
      };

      /* THE FINGER IS STILL DOWN AND THE RECT IS ALREADY IN HAND. The row
         measured itself when the press began (see `TranscriptRow`), so the popup
         is committed on this turn: no wait on a callback, no native round trip
         between the haptic and the menu. The fresh measurement below never
         gates anything — it can only correct the anchor when the layout really
         moved underneath the press. */
      if (premeasured) {
        finish(premeasured);
        measureTranscriptRow(node, (anchor) => {
          if (request !== menuMeasureRequestRef.current || !anchor || !shown) return;
          const drifted =
            Math.abs(anchor.x - shown.x) > MENU_ANCHOR_DRIFT_PX || Math.abs(anchor.y - shown.y) > MENU_ANCHOR_DRIFT_PX;
          if (!drifted) return;
          shown = anchor;
          setMenuAnchor(anchor);
        });
        return;
      }

      if (!node) {
        finish(null);
        return;
      }

      /* No pre-measurement (a press that did not come from a bubble, or a row
         whose first measurement was invalid): measure now, but never hold the
         menu past the fallback. */
      menuMeasureTimerRef.current = setTimeout(() => finish(null), MENU_MEASURE_TIMEOUT_MS);
      measureTranscriptRow(node, finish);
    },
    []
  );

  const openPhotoFor = useCallback((uri: string, caption: string) => {
    setPhotoViewer({ uri, caption });
  }, []);

  const markAudioPlayed = useCallback((id: string) => {
    releaseClaimedFile(claimedAudioRef.current[id]);
    setClaimedAudio((current) => { const next = { ...current }; delete next[id]; return next; });
    setPlayedAudio((current) => {
      if (current.has(id)) return current;
      const next = new Set(current);
      next.add(id);
      return next;
    });
  }, [releaseClaimedFile]);

  const replyToMessage = useCallback((message: DirectMessage) => {
    setReplyingTo(message);
    setEmojiOpen(false);
    const input = composerInputRef.current;
    if (input?.isFocused() && !Keyboard.isVisible()) input.blur();
    input?.focus();
  }, []);

  /* Presence: subscribe first, then run the handshake — the web chat's order,
     so a user who is already online does not miss the first roster event. */
  useEffect(() => {
    if (!userId || !otherId) {
      setOtherOnline(false);
      return;
    }
    const unsubscribe = presenceManager.subscribeInterest(
      () => [otherId],
      (online) => setOtherOnline(online.has(otherId))
    );
    void presenceManager.connect(userId);
    return unsubscribe;
  }, [otherId, userId]);

  const presenceLabel = useMemo(() => {
    if (otherRecording) return "recording…";
    if (otherTyping) return "typing…";
    return otherOnline ? "Online" : "Offline";
  }, [otherOnline, otherRecording, otherTyping]);

  const pendingRows = useMemo<DirectMessage[]>(() => {
    if (!conversationId) return [];
    const queued = outboxFor(conversationId).filter(entry=>entry.kind!=="reaction"&&entry.kind!=="read"&&entry.kind!=="whisper-read");
    if (!queued.length) return [];
    // Long histories and offline backlogs must not scan the whole transcript
    // once per queued message when the list or a receipt changes.
    const messageIds = new Set(messages.map((message) => message.id));
    const confirmedClientIds = new Set(messages.filter(message => !/^(sending-|pending-|local-)/.test(message.id)).map(message => message.client_id).filter(Boolean));
    return queued
      .filter((entry) => !messageIds.has(entry.id) && !confirmedClientIds.has(entry.id) && !messageIds.has(`sending-${entry.id}`) && !messageIds.has(`local-${entry.id}`) && !messageIds.has(`pending-${entry.id}`))
      .filter(entry=>entry.kind==="voice"?!messages.some(row=>row.audio_path===`${entry.conversationId}/${entry.id}.${entry.recording?.extension}`):entry.kind==="photo"&&!entry.error&&entry.uploadedPhoto?!messages.some(row=>row.image_path===entry.uploadedPhoto?.url):true)
      .map(pendingMessage);
  }, [conversationId, messages, outbox]);

  /* The transcript the list actually renders: server rows plus anything still
     waiting in the outbox, in write order. */
  const transcript = useMemo(() => {
    if (pendingRows.length === 0) return messages;
    return [...messages, ...pendingRows].sort((a, b) => a.created_at.localeCompare(b.created_at));
  }, [messages, pendingRows]);

  /* Keep fetched pages/edits and confirmed deletions consistent in both
     caches. Never replace an existing cache with an unhydrated empty frame. */
  const persistedRowsRef = useRef<{ ownerId: string; conversationId: string; rows: Map<string, DirectMessage> } | null>(null);
  const persistedHydrationRef = useRef<CacheHydration | null>(null);
  const persistedHintRef = useRef<CachePersistenceHint | null>(null);
  useEffect(() => {
    if (!conversationId || !userId || !ownsOfflineConversation(userId, conversation, conversationId)) return;
    const durable = messages.filter((message) => message.conversation_id === conversationId &&
      !message.id.startsWith("sending-photo-") && message.media_kind !== "sending-voice"
    );
    /* The RAM snapshot the NEXT open paints from. Written from the same rows
       that are about to be persisted, so memory and SQLite cannot disagree. */
    rememberTranscript(userId, conversationId, durable);
    let previous = persistedRowsRef.current?.ownerId === userId && persistedRowsRef.current.conversationId === conversationId ? persistedRowsRef.current.rows : new Map<string, DirectMessage>();
    // Seed the diff only after React actually applied these cache rows. If a
    // batched realtime event won instead, there is no hydration baseline.
    const hydration = messageState.hydration;
    if (hydration?.conversationId === conversationId && hydration !== persistedHydrationRef.current) {
      previous = new Map(hydration.rows.map((message) => [message.id, message]));
      persistedHydrationRef.current = hydration;
    }
    const { next, removed, changed } = diffTranscriptCache(previous, durable);
    const hint = messageState.persistence;
    const freshHint = hint?.conversationId === conversationId && hint !== persistedHintRef.current ? hint : null;
    if (freshHint) {
      persistedHintRef.current = freshHint;
      if (freshHint.serverBeatCache) {
        // The server was usable before SQLite. Clean only the range it actually
        // fetched, preserving older pages and changes seen since the request.
        const keepIds = [...new Set([...durable.map((row) => row.id), ...freshHint.touched])];
        void reconcileCachedRange(userId, conversationId, { oldest: freshHint.oldest, newest: freshHint.newest, reachedStart: freshHint.reachedStart, keepIds });
      }
    }
    const removedIds = [...new Set([...removed.filter(id=>!windowEvictions.current.has(id)), ...(freshHint?.deletedIds ?? [])])];
    windowEvictions.current.clear();
    if (removedIds.length) void removeTranscriptMessages(userId, conversationId, removedIds);
    if (changed.length) void saveTranscript(userId, conversationId, changed);
    persistedRowsRef.current = { ownerId: userId, conversationId, rows: next };
  }, [userId, conversation, conversationId, messages, messageState.hydration, messageState.persistence]);

  /* The header's conversation row, remembered for an instant open next time. */
  useEffect(() => {
    if (!userId || !conversationId || !conversation) return;
    rememberConversation(userId, conversationId, conversation);
  }, [conversation, conversationId, userId]);

  /**
   * The outbox sender for as long as this thread is open.
   *
   * Same insert as the root's sender, plus the one thing only the open screen
   * can do: swap its own optimistic bubble for the server's row on the same
   * frame, so a message that leaves while you are watching it does not blink out
   * and back in when the realtime echo lands.
   */
  useEffect(() => {
    const unregister = registerOutboxSender(async (entry: OutboxEntry) => {
      const result = await sendQueuedEntry(entry);
      if (!result.ok) {
        if(entry.conversationId===conversationId&&/daily_chat_limit|monthly_chat_limit|free_text_limit|WH200/i.test(result.error)&&!unlockedRef.current){setLocked(true);showToast(`Today's new chats are used. Unlock this one for ${UNLOCK_CHAT_COST} coins, or come back tomorrow.`,{variant:"warning"});}
        return {ok:false as const,error:result.error,retryable:result.retryable};
      }
      if(entry.kind!=="reaction"&&entry.kind!=="read"&&entry.kind!=="whisper-read"&&entry.conversationId===conversationId){unlockedRef.current=true;setLocked(false)}
      if (entry.kind !== "reaction" && entry.kind !== "read" && entry.kind !== "whisper-read" && entry.conversationId === conversationId && activeConversationRef.current === conversationId) {
        setMessages((current) => {
          const retained = current.filter(message =>
            message.id !== `pending-${entry.id}` && message.id !== `sending-${entry.id}` && message.id !== `local-${entry.id}`);
          return retained.some(message => message.id === result.message.id) ? retained
            : [...retained, result.message].sort((a, b) => a.created_at.localeCompare(b.created_at));
        });
        recordObserveEvent("whisper.message","acknowledged");
        const origin=pendingFlightRef.current;pendingFlightRef.current=null;if(origin){setFlightOrigin(origin);setFlightId(value=>value+1)}
        void playSendTone();
      }
      return { ok: true as const, messageId: result.message.id };
    });
    return unregister;
  }, [conversationId]);

  /* Retry queued sends on reconnect without rehydrating a stale transcript. */
  useReconnect(useCallback(() => { kickOutbox(); }, []));

  /* -----------------------------------------------------------------------
     Load
     -------------------------------------------------------------------- */

  // Hydrate reactions for *every* loaded page, not just the newest 60.
  const loadReactionsFor = useCallback((ids: string[]) => {
    if (!ids.length) return;
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += 100) chunks.push(ids.slice(i, i + 100));
    void Promise.all(chunks.map((chunk) => supabase.from("message_reactions")
      .select("message_id, user_id, emoji, created_at").in("message_id", chunk)))
      .then((results) => {
        if (!mountedRef.current || activeConversationRef.current !== conversationId) return;
        const covered: string[] = [];
        const rows: ChatReaction[] = [];
        results.forEach((result, index) => {
          if (result.error) return;
          covered.push(...chunks[index]);
          rows.push(...((result.data as ChatReaction[]) ?? []));
        });
        if(userId)void saveReactions(userId,covered,rows).catch(()=>{});
        setReactions((current) => mergeAuthoritativeReactions(rows, current, {
          messageIds: covered, pendingKeys: pendingReactionKeys.current,
        }));
      }).catch(() => {});
  }, [conversationId, userId]);

  const runLoad = useCallback(async () => {
    if (!userId || !conversationId) return;
    const sequence = ++refreshSeqRef.current;
    const stillCurrent = () => mountedRef.current && activeConversationRef.current === conversationId && sequence === refreshSeqRef.current;
    // Start the network immediately: a slow SQLite open must not gate it.
    // The snapshot is extended only by cache rows actually painted while the
    // request is in flight, so concurrent realtime edits still win.
    const snapshot = new Map(messagesRef.current.map((message) => [message.id, message]));
    const hydrationAtStart = cacheHydrationRef.current;
    const touched = new Set<string>();
    refreshTouchesRef.current = touched;
    let serverAnswered = false;

    if (!hydratedRef.current) {
      hydratedRef.current = true;
      startupTrackingRef.current = true;
      const promise = hydrateCachedTranscript(
        conversationId,
        async () => {
          let metadata=await localConversation(userId,conversationId);
          if(!metadata){const inbox=await readCache<{rows:ConversationRow[]}>(cacheKey("inbox",userId));const row=inbox?.data?.rows?.find(r=>r.id===conversationId);if(row){await saveConversations(userId,[row]);metadata=row;}}
          if(!metadata)return [];
          if(stillCurrent())setConversation(metadata);
          const anchor=await getLocalValue<string|null>(userId,`scroll-anchor:${conversationId}`,null);
          const latest=await loadTranscript(userId,conversationId);
          const window=anchor?await loadTranscriptAround(userId,conversationId,anchor):[];
          const rows=window.length?window:latest;
          if(!serverAnswered&&window.length&&anchor){restoredAnchor.current=anchor;historicalWindow.current=latest?.at(-1)?.id!==window.at(-1)?.id;}
          // Reactions and pins must not delay the first transcript paint.
          void localReactions(userId,conversationId).then(reactions => { if(stillCurrent() && !serverAnswered) setReactions(reactions); }).catch(() => {});
          if(stillCurrent()){void getLocalValue<string[]>(userId,`pins:${conversationId}`,[]).then(ids=>{if(stillCurrent())setPinnedIds(new Set(ids))}).catch(() => console.warn("[dms] Saved pins unavailable."));if(rows?.length){if(!isOnline())void enqueueOutbox({id:randomId(),conversationId,senderId:userId,content:"",replyToId:null,kind:"read"});oldestLoadedRef.current=rows[0];latestLoadedRef.current=rows.at(-1)!;}}
          return rows;
        },
        async () => {
          if(!await localConversation(userId,conversationId))return [];
          const rows=normalizeCachedTranscript((await readCache<unknown>(transcriptCacheKey(userId,conversationId)))?.data,conversationId);
          if(rows.length)await saveTranscript(userId,conversationId,rows);
          return rows;
        },
      ).catch((error) => {
        console.warn("[dms] transcript cache unavailable:", error);
        return [];
      });
      hydrationTaskRef.current = { conversationId, promise };
    }
    // Reconnect/focus can start a second load before hydration finishes. Both
    // share the same task; only the most recent load may apply its result.
    const hydration = hydrationTaskRef.current;
    if (hydration?.conversationId === conversationId) {
      void hydration.promise.then((cachedRows) => {
        if (!stillCurrent()) return;
        if (hydrationTaskRef.current === hydration) hydrationTaskRef.current = null;
        if (serverAnswered) {
          startupTrackingRef.current = false;
          startupChangesRef.current.clear();
          return;
        }
        // An empty/missing cache has not established a baseline. Continue
        // journaling until the server responds, even though the read finished.
        if (!cachedRows.length) return;
        const changes = new Map(startupChangesRef.current);
        startupTrackingRef.current = false;
        startupChangesRef.current.clear();
        setMessageState((current) => {
          if (!mountedRef.current || activeConversationRef.current !== conversationId) return current;
          const rows = mergeCachedWithLive(cachedRows, current.rows, changes);
          return { ...current, rows, hydration: { conversationId, rows: cachedRows } };
        });
        setHistoryError(null);
        setLoading(false);
      });
    }

    /* Known-offline: the cache hydration above is the transcript. Do not spend
       a radio request, a wallet read or a gate query on a dead connection. */
    if (!isOnline()) {
      if (stillCurrent()) setLoading(false);
      // Disk hydration owns the result; a network deadline must not label a
      // slower encrypted local read as a missing offline transcript.
      void hydration?.promise.then(rows => { if (stillCurrent() && !rows.length) setHistoryError("latest"); });
      return;
    }

    try {
      // Wallet and block queries run concurrently, but must not gate the
      // transcript: they can resolve independently after messages are painted.
      const walletTask = fetchWallet(userId).catch(() => null);
      const blocksTask = supabase.from("blocked_users").select("user_id").or(
        `and(user_id.eq.${userId},blocked_user_id.eq.${otherId}),and(user_id.eq.${otherId},blocked_user_id.eq.${userId})`
      ).then(result => result);
      /* LOCAL-FIRST TRANSCRIPT DECISION. Cache hydration has already painted
         (or is painting) the thread from SQLite; the network is now only an
         incremental top-up, never a prerequisite for showing it:
         - newest local server row equals the sync cursor → fully synced,
           skip the transcript fetch entirely (realtime owns newer rows);
         - cursor behind the local newest row → fetch only rows after it;
         - no local server rows yet → the original full latest-page fetch.
         The full path remains the fallback for every uncertainty, so a
         missing cursor can cost one page but can never lose messages. */
      type TranscriptLoad =
        | { messages: DirectMessage[]; reachedStart: boolean; mode: "full" }
        | { messages: DirectMessage[]; reachedStart: boolean; mode: "incremental"; syncedThrough: MessageCursor }
        | { messages: DirectMessage[]; reachedStart: boolean; mode: "skipped"; syncedThrough: MessageCursor };
      /* Captured synchronously, exactly where the pre-decision code read it
         inline in Promise.all: hydration may set latestLoadedRef while the
         decision below is in flight, and that async write must not change
         which page range the fallback fetch covers. */
      const anchorAtLoadStart = latestLoadedRef.current;
      const loadTranscriptIncremental = async (): Promise<TranscriptLoad | null> => {
        try {
          if (historicalWindow.current) throw new Error("historical window");
          /* The decision reads the cursor and the newest local server row
             directly — two indexed reads on the prewarmed database — never
             the hydration promise. A slow transcript hydration therefore
             cannot gate the network (the contract the old code spelled
             out), and a slow decision read is bounded: past the budget the
             full fetch below takes over, exactly as it used to. */
          const decision = (async () => {
            const newestLocal = await localNewestServerMessage(userId, conversationId).catch(() => null);
            if (!newestLocal) throw new Error("no local server rows");
            const cursor = await getConversationSyncCursor(userId, conversationId).catch(() => null);
            return { newestLocal, cursor };
          })();
          const { newestLocal: newest, cursor } = await Promise.race([
            decision,
            new Promise<never>((_resolve, reject) =>
              setTimeout(() => reject(new Error("sync decision timed out")), 600)
            ),
          ]);
          if (!stillCurrent()) return null;
          if (cursor && cursor.id === newest.id && cursor.created_at === newest.created_at)
            return { messages: [], reachedStart: cursor.reachedStart, mode: "skipped", syncedThrough: newest };
          const newer: DirectMessage[] = [];
          let pageAfter: MessageCursor = cursor ?? newest;
          for (let page = 0; page < 4; page++) {
            const rows = await fetchMessagesAfter(conversationId, pageAfter, MESSAGE_PAGE_SIZE);
            if (!rows.length) break;
            newer.push(...rows);
            pageAfter = rows.at(-1)!;
            if (rows.length < MESSAGE_PAGE_SIZE) break;
          }
          if (!stillCurrent()) return null;
          return { messages: newer, reachedStart: false, mode: "incremental", syncedThrough: newest };
        } catch {
          const full = await fetchRecentThroughAnchor(
            (before) => fetchMessages(conversationId, MESSAGE_PAGE_SIZE, before),
            MESSAGE_PAGE_SIZE,
            anchorAtLoadStart,
          ).catch((error) => {
            console.warn("[dms] transcript sync failed:", error);
            return null;
          });
          return full ? { ...full, mode: "full" as const } : null;
        }
      };
      const [row, transcript] = await Promise.all([
        (async () => {
          /* The painted local conversation row is authoritative for opening;
             only a thread with no local row pays the single-row fetch. */
          const localRow = await localConversation(userId, conversationId).catch(() => null);
          if (localRow) {
            if (stillCurrent()) setConversation(localRow);
            return localRow;
          }
          return fetchConversation(conversationId).then((fetched) => {
            if (stillCurrent()) { setConversation(fetched); if (!fetched) setMessages([]); }
            return fetched;
          });
        })(),
        loadTranscriptIncremental(),
      ]);

      if (!stillCurrent()) return;
      if(!stillCurrent())return;
      serverAnswered = transcript !== null;
      // If the server beat the cache, unseen realtime updates/deletes still
      // need to win over this in-flight response. Capture before clearing the
      // startup journal; otherwise a stale server row could resurrect them.
      const startupChanges = serverAnswered ? new Map(startupChangesRef.current) : null;
      if (serverAnswered) {
        if (hydrationTaskRef.current?.conversationId === conversationId) hydrationTaskRef.current = null;
        startupTrackingRef.current = false;
        startupChangesRef.current.clear();
      }
      setConversation(row);
      setHistoryError((current) => transcript === null ? "latest" : current === "latest" ? null : current);
      if (transcript !== null && transcript.mode === "skipped") {
        /* Fully synced through the newest local row: the painted cache IS
           the transcript. Nothing is reconciled away, cleared or refetched;
           realtime and the root sync own anything newer. */
        if (transcript.reachedStart) setHasMoreHistory(false);
        latestLoadedRef.current = transcript.syncedThrough;
      } else if (transcript !== null && transcript.mode === "incremental") {
        /* Only rows newer than the cursor arrived. Merge them over the
           painted cache without touching history below the cursor, then
           advance the cursor so the next open skips the network entirely. */
        const newer = transcript.messages;
        const incrementalChanges = startupChanges;
        setMessageState((current) => {
          if (!stillCurrent()) return current;
          if (historicalWindow.current) return current;
          const rows = mergeCachedWithLive(current.rows, newer, incrementalChanges ?? new Map());
          const deletedIds = incrementalChanges
            ? [...incrementalChanges].filter(([, change]) => change.kind === "delete").map(([id]) => id)
            : [];
          const persistence: CachePersistenceHint = {
            conversationId,
            oldest: newer[0] ?? null,
            newest: newer.length ? newer[newer.length - 1] : null,
            reachedStart: false,
            serverBeatCache: false,
            touched,
            deletedIds,
          };
          return { ...current, rows, persistence };
        });
        if (newer.length) {
          latestLoadedRef.current = newer.at(-1)!;
          void setConversationSyncCursor(userId, conversationId, newer.at(-1)!).catch(() => {});
          if (!unreadComputedRef.current) {
            unreadComputedRef.current = true;
            const unread = newer.filter((message) => message.sender_id !== userId && !message.read_at);
            if (unread.length > 0) setUnreadAnchor({ id: unread[0].id, count: unread.length });
          }
        } else {
          /* Zero newer rows proves the local newest row is server-synced. */
          const newestLocal = [...messagesRef.current]
            .reverse()
            .find((message) => !/^(pending-|sending-|local-)/.test(message.id));
          if (newestLocal) void setConversationSyncCursor(userId, conversationId, newestLocal).catch(() => {});
        }
      } else if (transcript !== null) {
        const recent = transcript.messages;
        const previousOldest = oldestLoadedRef.current;
        setMessageState((current) => {
          if (!stillCurrent()) return current;
          // If cache was actually painted after this request began, treat its
          // original rows as the request baseline. Realtime changes after that
          // remain distinguishable even when React batches all three updates.
          const hydration = current.hydration;
          const baseline = hydration && hydration !== hydrationAtStart && hydration.conversationId === conversationId
            ? new Map([...snapshot, ...hydration.rows.map((message) => [message.id, message] as const)])
            : snapshot;
          if(historicalWindow.current)return current;
          const reconciled = reconcileRecentMessages(current.rows, recent, baseline, MESSAGE_PAGE_SIZE, transcript.reachedStart);
          const rows = startupChanges?.size ? mergeCachedWithLive(reconciled, [], startupChanges) : reconciled;
          const deletedIds = startupChanges
            ? [...startupChanges].filter(([, change]) => change.kind === "delete").map(([id]) => id)
            : [];
          const persistence: CachePersistenceHint = {
            conversationId,
            oldest: recent[0] ?? null,
            newest: recent.length ? recent[recent.length - 1] : null,
            reachedStart: transcript.reachedStart,
            serverBeatCache: !hydration,
            touched,
            deletedIds,
          };
          return { ...current, rows, persistence };
        });
        // The cursor describes fetched server pages, never the oldest cached or
        // optimistic row. Otherwise a cache/network gap is skipped forever.
        if(!historicalWindow.current){
        if (recent.length && (!previousOldest || compareMessageCursor(recent[0], previousOldest) < 0)) {
          oldestLoadedRef.current = recent[0];
        }
        latestLoadedRef.current = recent.length ? recent[recent.length - 1] : null;
        if (recent.length)
          void setConversationSyncCursor(userId, conversationId, recent.at(-1)!, transcript.reachedStart).catch(() => {});
        if (transcript.reachedStart) setHasMoreHistory(false);
        else if (!previousOldest) setHasMoreHistory(true);
        if (!unreadComputedRef.current) {
          unreadComputedRef.current = true;
          const unread = recent.filter((message) => message.sender_id !== userId && !message.read_at);
          if (unread.length > 0) setUnreadAnchor({ id: unread[0].id, count: unread.length });
        }
        }
      }
      // Do not keep the skeleton over a usable transcript while the separate
      // permission and balance queries are still in flight.
      if (transcript !== null) setLoading(false);
      /* THE GATE, MATCHED TO THE DATABASE'S OWN RULE (2026-11-18).

         A conversation opens on its first message: `membership_enforce_chat_access`
         grants the unlock from the day's new-chat allowance before admitting the
         row, and answers `daily_chat_limit` when the day is spent. So there is no
         client-side pre-lock — the thread is open unless the server has already
         said otherwise in this session.

         `unlocked` and `isFriend` still come from the server because the header,
         the calls button and the unlock card all read them. `canSendFree` is no
         longer consulted: locking in advance is what the retired free-text trial
         did, and it refused people a message the database would have accepted. */
      const [gate, wallet, blocks] = await Promise.all([chatGate({ conversationId, userId, otherId }), walletTask, blocksTask]);
      if (!stillCurrent()) return;
      unlockedRef.current = gate.unlocked === true;
      setIsFriend(gate.isFriend === true);
      setCallAccessReady(gate.isFriend !== null && !blocks.error);
      const blockRows = (blocks.data ?? []) as { user_id: string }[];
      setBlockState({
        byMe: blockRows.some((r) => r.user_id === userId),
        either: blockRows.length > 0,
      });
      setBalance(wallet?.balance ?? 0);
      setLoading(false);

      /* The lazy sweep the schema documents: expired pins are cleared when a
         thread is opened rather than by a cron nobody watches. Fire and forget —
         housekeeping must never hold up the transcript. */
      void sweepExpiredPins(conversationId).catch(() => {});
      void fetchPinnedMessageIds(conversationId).then(async (ids) => {
        if (!stillCurrent()) return;
        setPinnedIds(ids);
        await setLocalValue(userId,`pins:${conversationId}`,[...ids]);
      }).catch(() => console.warn("[dms] Pin sync unavailable; keeping saved pins."));
      const ids = (transcript?.messages ?? []).map((message) => message.id);
      loadReactionsFor(ids);
      const incomingIds = (transcript?.messages ?? [])
        .filter((message) => message.sender_id !== userId && !message.delivered_at)
        .map((message) => message.id);
      if (incomingIds.length > 0) void markDelivered(incomingIds);

    } catch (error) {
      // Unexpected query/gate failures must not strand the screen's skeleton.
      console.warn("[dms] conversation load failed:", error);
      if (stillCurrent()) {
        if (!serverAnswered) setHistoryError((current) => current ?? "latest");
        setLoading(false);
      }
    }
  }, [conversationId, otherId, userId, loadReactionsFor]);

  /* SINGLE-FLIGHT LOAD. Focus, AppState-foreground and reconnect all ask for
     a load in the same moment when a phone wakes; each used to start its own
     full sync (the sequence guard discarded the losers' results, but the
     network and JS work was already spent). Callers within the freshness
     window now join the in-flight load. A caller that just committed a
     mutation (or a reconnect) passes `force`, because even a just-started
     load may predate its write (or the offline gap); a load older than the window is never joined, so returning
     from the profile page cannot be answered by a pre-block read. */
  const loadFlightRef = useRef(createSingleFlight());
  const load = useCallback(
    (options?: { force?: boolean }) =>
      loadFlightRef.current.run(`${userId ?? ""}:${conversationId}`, runLoad, options),
    [conversationId, runLoad, userId]
  );

  // Reconcile after a lost socket or returning from the background.
  // Reconnect FORCES a fresh load: an in-flight load may have read the
  // server before the gap, so joining it could keep a row the server
  // deleted while the socket was down. Focus/foreground joins remain.
  useReconnect(useCallback(() => { setHasMoreHistory(true); if (isScreenActive()) void load({ force: true }); }, [load, isScreenActive]));
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active" && isScreenActive() && shouldRevalidate(focusLoadedAtRef.current, 15_000)) {
        focusLoadedAtRef.current = Date.now();
        void load();
      }
    });
    return () => subscription.remove();
  }, [load]);

  /* Load the previous page of history when the reader scrolls to the top
     of the thread (web parity — the web's `loadOlderMessages` does the same
     against its own cursor). `fetchMessages(conversationId, limit, before)`
     returns the `limit` rows immediately before `before.created_at`, oldest
     first; the oldest loaded row is the cursor. The guard is a ref, not
     state: a scroll event and a re-render must never stack two fetches, and
     a failed page must not poison the thread. */
  const loadNewerLocal=useCallback(async()=>{
    if(!userId||!conversationId||!historicalWindow.current||loadingNewer.current)return;
    const after=messagesRef.current.at(-1);if(!after)return;loadingNewer.current=true;
    try{const newer=await loadTranscriptAfter(userId,conversationId,after,MESSAGE_PAGE_SIZE);if(activeConversationRef.current!==conversationId)return;
      if(!newer.length){historicalWindow.current=false;return;}
      setMessages(current=>{const merged=mergeCachedWithLive(current,newer,new Map());const rows=merged.slice(-1200);if(merged.length>rows.length)setHasMoreHistory(true);for(const row of merged.slice(0,-1200))windowEvictions.current.add(row.id);oldestLoadedRef.current=rows[0];latestLoadedRef.current=rows.at(-1)!;return rows});
    }finally{loadingNewer.current=false}
  },[userId,conversationId]);

  const loadOlder = useCallback(async () => {
    if (!conversationId || loadingOlderRef.current || !hasMoreHistory) return;
    const before = oldestLoadedRef.current;
    if (!before) return;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    const snapshot = new Map(messagesRef.current.map((message) => [message.id, message]));
    try {
      let older = await loadTranscriptBefore(userId, conversationId, before, MESSAGE_PAGE_SIZE);
      let fromCache = older.length > 0 || !isOnline();
      if (!fromCache) {
        try { older = await fetchMessages(conversationId, MESSAGE_PAGE_SIZE, before); }
        catch (error) {
          older = await loadTranscriptBefore(userId, conversationId, before, MESSAGE_PAGE_SIZE);
          if (!older.length) throw error;
          fromCache = true;
        }
      }
      if (fromCache && !older.length) { setHasMoreHistory(false); setHistoryError(null); return; }
      if (activeConversationRef.current !== conversationId) return;
      if (older.length) oldestLoadedRef.current = older[0];
      setHistoryError((current) => current === "older" ? null : current);
      setMessages((current) => {
        const merged=fromCache?mergeCachedWithLive(older,current,new Map()):reconcileOlderMessages(current,older,snapshot,before,MESSAGE_PAGE_SIZE);
        const rows=merged.slice(0,1200);if(merged.length>1200){historicalWindow.current=true;for(const row of merged.slice(1200))windowEvictions.current.add(row.id);}
        latestLoadedRef.current=rows.at(-1)??null;return rows;
      });
      // Persist only the reconciled state in the messages effect above. An
      // immediate write of this raw page can resurrect a concurrently deleted
      // row, and used to write the same page twice.
      if (!fromCache) loadReactionsFor(older.map((message) => message.id));
      const unread = older.filter((message) => message.sender_id !== userId && !message.read_at).map((message) => message.id);
      if (!fromCache && unread.length) void markRead(unread);
      if (!fromCache && older.length < MESSAGE_PAGE_SIZE) setHasMoreHistory(false);
    } catch (error) {
      console.warn("[dms] older history sync failed:", error);
      if (activeConversationRef.current === conversationId) setHistoryError((current) => current === "latest" ? current : "older");
    } finally {
      if (activeConversationRef.current === conversationId) {
        loadingOlderRef.current = false;
        setLoadingOlder(false);
      }
    }
  }, [conversationId, hasMoreHistory, historyError, loadReactionsFor, userId]);

  /* "I am looking at this thread, it can ring." Detaching on unmount closes
     the channel — unless a call is live on it, in which case the call's own
     reference holds it open and the call carries on after this screen is
     gone. This is the web chat's attachThread effect, one for one. */
  useEffect(() => {
    if (!conversationId || !otherId) return;
    return callSession.attachThread({
      conversationId,
      peerId: otherId,
      enabled: isFriend && !loading && Boolean(userId) && Boolean(otherId),
    });
  }, [conversationId, isFriend, loading, otherId, userId]);

  /* Calls are cached per account and thread. Show local data immediately,
     then fetch all pages independently of the message, wallet and gate reads.
     A failed or interrupted scan must never erase older cached outcomes. */
  useEffect(() => {
    if (!conversationId || !userId) return;
    let alive = true;
    let serverComplete = false;
    let request = 0;
    setCallEntries({});
    const key = `call-logs:${conversationId}`;
    void (async () => {
      const metadata = await localConversation(userId, conversationId);
      if (!metadata || (metadata.user_a !== userId && metadata.user_b !== userId)) return;
      const cached = await getLocalValue<CallEntryInfo[]>(userId, key, []);
      if (alive && !serverComplete && Array.isArray(cached)) {
        /* A cached call page can be older than the 24-hour rule allows. When
           this conversation is known to be on the clock, the aged cards are
           dropped here — the server would not return them, and painting them
           would resurrect the rows the chat is supposed to have lost. */
        const onClock = isConversationOnExpiryClock(conversationId);
        const saved = Object.fromEntries(
          cached
            .filter(entry => entry && typeof entry.id === "string" && isCallEntryVisible(entry.started_at, onClock))
            .map(entry => [entry.id, entry])
        );
        setCallEntries(current => ({ ...saved, ...current }));
      }
    })().catch(() => {});
    const refresh = () => {
      if (!isOnline()) return;
      const current = ++request;
      void (async () => {
        const collected: Record<string, CallEntryInfo> = {};
        for (let offset = 0; alive && current === request; offset += CALL_LOG_LIMIT) {
          const { data, error } = await supabase.from("call_logs")
            .select("id,caller_id,callee_id,started_at,answered_at,ended_at,status,call_type")
            .eq("conversation_id", conversationId)
            .order("started_at", { ascending: false }).order("id", { ascending: false })
            .range(offset, offset + CALL_LOG_LIMIT - 1);
          if (!alive || current !== request || error || !data) return;
          const page = data as unknown as CallEntryInfo[];
          for (const entry of page) collected[entry.id] = entry;
          /* Paint once, at completion: per-page setCallEntries spread the
             cumulative collection and rebuilt+sorted the whole timeline
             for every 200-row page of a long call history. Cached entries
             already painted above cover the wait. */
          if (page.length < CALL_LOG_LIMIT) {
            serverComplete = true;
            setCallEntries({ ...collected });
            await setLocalValue(userId, key, Object.values(collected));
            return;
          }
        }
      })().catch(error => console.warn("[dms] call history sync failed:", error));
    };
    refresh();
    const stop = subscribePostgres({ table: "call_logs", filter: `conversation_id=eq.${conversationId}` }, refresh);
    const appState = AppState.addEventListener("change", state => { if (state === "active") refresh(); });
    const unsubscribeNetwork = subscribeNetwork(() => { if (isOnline()) refresh(); });
    return () => { alive = false; request++; appState.remove(); unsubscribeNetwork(); stop(); };
  }, [conversationId, userId]);

  /* Keep the snapshot's call cards in step with what the thread is showing —
     and only the cards the clock still allows. */
  useEffect(() => {
    if (!userId || !conversationId) return;
    rememberCallEntries(
      userId,
      conversationId,
      Object.values(callEntries).filter((entry) => isCallEntryVisible(entry.started_at, callExpiryOn))
    );
  }, [callEntries, callExpiryOn, conversationId, userId]);

  /** Both palettes use server-authorized membership access.
   * The ref closes the gap between two taps before a state repaint. */
  const styleMenuLock = useRef(false);
  const commitMenuStyle = useCallback(async (style: BubbleStyleKey) => {
    if (styleMenuLock.current || !userId) return;
    styleMenuLock.current = true;
    try {
      const result = await applyBubbleStyle(style, userId);
      if (result.status !== "applied") { showToast(bubbleStyleFailureMessage(result), { variant: "error" }); return; }
      setOwnedStyles((previous) => new Set<BubbleStyleKey>([...(previous ?? ["aurora"]), style]));
      showToast("Chat style updated.", { variant: "success" });
    } catch {
      showToast("Could not update your chat style. Please try again.", { variant: "error" });
    } finally { styleMenuLock.current = false; }
  }, [showToast, userId]);

  const chooseBubbleStyle = useCallback((style: BubbleStyleKey) => {
    if (styleMenuLock.current || style === bubbleStyleId) return;
    if (!ownedStyles) { showToast("Loading your chat styles. Please try again.", { variant: "subtle" }); return; }
    vibrate("tap");
    if (!ownedStyles.has(style)) {
      showToast("Chat bubble customization is included with Premium and Gold.", { variant: "subtle" });
      router.push("/premium");
      return;
    }
    void commitMenuStyle(style);
  }, [bubbleStyleId, ownedStyles, showToast, commitMenuStyle]);

  /* The membership-or-streak call gate (202610180002). The rule is the server's —
     start_call_log raises WH100 — this is the courtesy layer: the lock, the
     real progress, and the moment it lifts, live. */
  const { gate: callGate, justUnlocked, dismissCeremony } = useCallGate(
    conversationId,
    isFriend && !blockState.either
  );

  /* The seventh mutual day, celebrated once: this fires only on the LIVE
     false-to-true flip (never on revisit - the unlock is permanent, the
     celebration is once per visit to the thread). The ceremony itself is the
     native twin of the web's ConnectionCeremony — seven day-marks filling in
     sequence, the emblem the seventh one ignites, and the same 4.2s
     auto-dismiss. The haptic rides along with the first frame. */
  useEffect(() => {
    if (!justUnlocked) return;
    vibrate("success");
  }, [justUnlocked]);

  const startVoiceCall = useCallback(() => {
    if (!conversationId || !otherId) return;
    if (!callAccessReady || !isFriend || blockState.either) return;
    /* The seven-day rule is the server's (start_call_log raises WH100), but a
       card must not dial into a refusal the thread already knows about: this
       repeats the same sentence the lock shows, with the real progress. A null
       gate (RPC missing, offline, still loading) dials and lets the server
       answer, because an unreachable truth must not mute a working feature. */
    if (callGate && !callGate.eligible) {
      Alert.alert(
        "Calls with Premium and Gold",
        callBackRestriction(callGate) ?? "Voice calls are included with Premium and Gold.",
        [{ text: "Got it" }]
      );
      return;
    }
    void callSession.startCall({ conversationId, peerId: otherId });
  }, [callGate, conversationId, otherId, callAccessReady, isFriend, blockState.either]);

  /* THREADS OPEN INSTANTLY. Deferring load() into the idle window meant the
     screen always painted a beat late: the call-log effect (its own local
     cache) landed first and the newest messages arrived after — the "loads
     timestamps first" feel. load() kicks off cache hydration and the network
     request synchronously and never blocks the push transition, so start it
     now and let the prewarmed store paint on the first frame. */
  /* Focus freshness gate (phase 4): returning from the profile page or a
     sheet used to re-run the whole load (wallet, gate, blocks, pins,
     reactions) every time. Realtime channels now stay mounted across
     focus, so a return inside the window needs no reload at all; the
     inbox-live ready signal and reconnect still force one when the
     socket actually dropped. */
  const focusLoadedAtRef = useRef(0);
  useFocusEffect(useCallback(() => {
    if (!shouldRevalidate(focusLoadedAtRef.current, 15_000)) return;
    focusLoadedAtRef.current = Date.now();
    void load();
  }, [load]));

  /* Read stamps: the per-message column and the conversation's own, so a tick
     means the same thing whether it is asked of a message or of the thread. */
  const stampRead = useCallback(async () => {
    if (!userId || !conversation || !isScreenActive()) return;

    const unread = messages
      .filter((message) => message.sender_id !== userId && !message.read_at)
      .map((message) => message.id);

    if (unread.length > 0) {
      void markRead(unread);
      void clearConversationUnread(userId, conversationId).catch(() => {});
    }
    void stampConversationRead(conversationId, userId, conversation);
    void refreshBadges(userId, { force: true });
    /* Reading the thread settles its alerts on this device. Server read state is
       what the thread just wrote; the device only removes what it was showing. */
    if (conversationId) void dismissDeviceNotification(conversationId);
  }, [conversation, conversationId, messages, userId]);

  /* While this thread is on screen, a message for it is not announced by a
     banner over the bubble that is already visible. See lib/push.ts. */
  useFocusEffect(useCallback(() => {
    if (!conversationId) return;
    return enterConversation(conversationId);
  }, [conversationId]));

  useEffect(() => {
    if (loading) return;
    void stampRead();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, messages.length]);

  const realtimeReloadRef = useRef(load); realtimeReloadRef.current = load;

  /* Realtime: new messages, and the read/delivered edits the other side
     makes. The topic is unique to this mount — see lib/realtime.ts for why a
     fixed topic here is a fatal crash on any duplicate subscribe. */
  /* Mount-scoped (phase 4): channels survive blur, so returning to the
     thread does not pay leave+rejoin and cannot miss events in the gap.
     The screen is frozen while covered; handlers that announce (vibrate,
     mark-read, screen effects) stay gated on isScreenActive. */
  useEffect(() => {
    if (!userId || !conversationId) return;
    void sweepAndPurgeExpiredChats(userId);

    const stopMessages = subscribeInboxLive(userId, event => {
      if (event.eventType === "typing") return;
      const cid = event.new.conversation_id ?? event.old.conversation_id;
      if (cid !== conversationId && !(event.eventType === "DELETE" && messagesRef.current.some(row => row.id === event.old.id))) return;
      const payload = event;

          // A queued socket event from a previous scene must not mutate the
          // new conversation while its old channel is being torn down.
          if (!mountedRef.current || activeConversationRef.current !== conversationId) return;
          if (payload.eventType === "INSERT") {
            const incoming = payload.new as DirectMessage;
            /* The other side's arrival — the RCS case. Never for my own echo:
               that already fired on the send tap. */
            if (incoming?.id && incoming.sender_id !== userId && isScreenActive()) {
              playScreenEffectForMessage(incoming.content, { isNew: true });
            }
            if (incoming?.id) {
              refreshTouchesRef.current.add(incoming.id);
              if (startupTrackingRef.current) {
                startupChangesRef.current.set(incoming.id, { kind: "upsert", row: incoming });
              }
            }
            if(historicalWindow.current&&messagesRef.current.length&&compareMessageCursor(incoming,messagesRef.current.at(-1)!)>0){if(incoming.sender_id!==userId){markDelivered([incoming.id]);setNewBelow(count=>count+1);}return;}
            setMessages((current) => {
              if (current.some((message) => message.id === incoming.id)) return current;
              // Realtime can beat the insert promise. Reconcile an identical
              // in-flight local bubble instead of briefly showing two copies.
              const optimisticIndex = current.findIndex((message) => {
                if (!message.id.startsWith("sending-") || message.sender_id !== incoming.sender_id) return false;
                if (incoming.client_id && message.client_id) return incoming.client_id === message.client_id;
                const isVoiceEcho = Boolean(incoming.audio_path) &&
                  message.media_kind === "sending-voice" &&
                  message.audio_duration_ms === incoming.audio_duration_ms &&
                  message.content === incoming.content;
                const isPhotoEcho = Boolean(incoming.image_path) &&
                  message.media_kind === "sending-view-once" &&
                  message.content === incoming.content;
                const sameMessage = (incoming.content !== null && message.content === incoming.content) ||
                  (incoming.media_url && message.media_url === incoming.media_url && message.media_kind === incoming.media_kind) ||
                  isVoiceEcho || isPhotoEcho;
                const tolerance = incoming.audio_path || incoming.image_path ? 5 * 60_000 : 30_000;
                return Boolean(sameMessage) &&
                  Math.abs(Date.parse(message.created_at) - Date.parse(incoming.created_at)) < tolerance;
              });
              if (optimisticIndex < 0) {
                /* Pagination caps the window at 1200; realtime appends used
                   to bypass it, so a long-lived open chat grew without
                   bound and every append re-ran rows/search/persistence
                   over a larger array. Evict from the top like loadNewer. */
                const next = [...current, incoming];
                if (next.length <= 1200) return next;
                for (const row of next.slice(0, next.length - 1200)) windowEvictions.current.add(row.id);
                return next.slice(-1200);
              }
              const next = [...current];
              next[optimisticIndex] = incoming;
              return next;
            });

            if (incoming.sender_id !== userId && isScreenActive()) {
              vibrate("tap");
              void markDelivered([incoming.id]);
              void markRead([incoming.id]);
            }
            return;
          }

          if (payload.eventType === "UPDATE") {
            const updated = payload.new as DirectMessage;
            if (updated?.id) {
              refreshTouchesRef.current.add(updated.id);
              if (startupTrackingRef.current) {
                startupChangesRef.current.set(updated.id, { kind: "upsert", row: updated });
              }
              // An update for an older, currently unseen row still belongs in
              // the cache; its render-state map intentionally only updates
              // rows already on screen.
              if (!messagesRef.current.some((message) => message.id === updated.id)) {
                void saveTranscript(userId, conversationId, [updated]);
              }
            }
            /* Bail when the row isn't loaded: mapping allocated a new array
               and re-rendered the transcript for unseen rows. */
            setMessages((current) =>
              current.some((message) => message.id === updated.id)
                ? current.map((message) => (message.id === updated.id ? { ...message, ...updated } : message))
                : current
            );
            return;
          }

          const removed = payload.old as { id?: string };
          if (removed?.id) {
            refreshTouchesRef.current.delete(removed.id);
            // Also remove unseen cached history, not only currently rendered rows.
            void removeTranscriptMessages(userId, conversationId, [removed.id]);
            if (startupTrackingRef.current) {
              startupChangesRef.current.set(removed.id, { kind: "delete" });
            }
            removals.remote(removed.id);
            setMessages(current => current.filter(message => message.id !== removed.id));
          }
    }, () => { void realtimeReloadRef.current(); });
    /* Shared dispatch bindings. pinned_messages carries replica identity
       full (202608070001), so the DELETE binding filters by conversation
       instead of waking on every pin removal in the product.
       message_reactions has no conversation column; RLS scopes delivery
       to my conversations and the handler checks loaded ids. */
    const stopPins = subscribePostgres(
      { table: "pinned_messages", filter: `conversation_id=eq.${conversationId}` },
      (payload) => {
        if (payload.eventType === "INSERT") {
          const row = payload.new as { message_id: string };
          if (isScreenActive()) vibrate("tap");
          setPinnedIds((current) => new Set([...current, row.message_id]));
          return;
        }
        if (payload.eventType === "DELETE") {
          const row = payload.old as { message_id?: string };
          if (!row?.message_id) return;
          setPinnedIds((current) => {
            const next = new Set(current);
            next.delete(row.message_id as string);
            return next;
          });
        }
      }
    );
    /* REACTIONS, LIVE. The rows are applied by KEY, not appended: a
       duplicate delivery, an INSERT that races our own optimistic row,
       and an UPDATE all collapse to one row per (message, user). */
    const stopReactions = subscribePostgres({ table: "message_reactions" }, (payload) => {
      if (payload.eventType === "DELETE") {
        const row = payload.old as Partial<ChatReaction>;
        if (!row?.message_id || !row?.user_id) return;
        if (!loadedMessageIds.current.has(row.message_id)) return;
        setReactions((current) =>
          removeReaction(current, { message_id: row.message_id as string, user_id: row.user_id as string })
        );
        return;
      }
      const row = payload.new as unknown as ChatReaction;
      if (!row?.message_id || !loadedMessageIds.current.has(row.message_id)) return;
      setReactions((current) => upsertReaction(current, row));
    });

    return () => {
      stopMessages();
      stopPins();
      stopReactions();
    };
  }, [conversationId, userId, removals, isScreenActive]);

  /* Typing + Recording: verified sender events on the shared account channel.
     Shows "typing..." or "recording..." in header and in-thread bubble. */
  useEffect(() => {
    if (!userId || !conversationId) return;
    if (!isOnline()) {
      setOtherTyping(false);
      setOtherRecording(false);
      return;
    }
    const unsubscribe = typingManager.subscribe(conversationId, userId, (state: any) => {
      if (typeof state === "boolean") {
        // Legacy fallback
        setOtherTyping(state);
        setOtherRecording(false);
      } else {
        setOtherTyping(Boolean(state.typing));
        setOtherRecording(Boolean(state.recording));
      }
    });
    return () => {
      unsubscribe();
      void typingManager.setTyping(conversationId, userId, false).catch(() => {});
      void typingManager.setRecording(conversationId, userId, false).catch(() => {});
      setOtherTyping(false);
      setOtherRecording(false);
    };
  }, [conversationId, userId]);
  /* The subscription survives blur now; my own typing announcement must
     not — leaving the thread still tells the peer I stopped. */
  useFocusEffect(useCallback(() => () => {
    if (!userId || !conversationId) return;
    void typingManager.setTyping(conversationId, userId, false).catch(() => {});
    void typingManager.setRecording(conversationId, userId, false).catch(() => {});
  }, [conversationId, userId]));

  /* Typing/recording announcements live in ComposerRow — they follow the store,
     not a render. */

  /* Announce recording — so other side sees "recording..." like web shows typing */
  useEffect(() => {
    if (!userId || !conversationId) return;
    if (!isOnline()) return;
    if (announcingRecording) {
      void typingManager.setRecording(conversationId, userId, true).catch(() => {});
    } else {
      void typingManager.setRecording(conversationId, userId, false).catch(() => {});
    }
  }, [conversationId, userId, announcingRecording]);

  /* -----------------------------------------------------------------------
     Sending
     -------------------------------------------------------------------- */

  const unblockHere = useCallback(async () => {
    if (!userId || !otherId || unblocking) return;
    setUnblocking(true);
    const result = await unblockUser(otherId);
    if (result.ok) {
      showToast(
        result.friendshipRestored ? "Unblocked — your friendship is live again." : "Unblocked.",
        { variant: "success" }
      );
      await load({ force: true });
    } else {
      showToast(safeErrorMessage(result.error), { variant: "error" });
    }
    setUnblocking(false);
  }, [userId, otherId, unblocking, showToast, load]);

  const textQueueLock=useRef(false);
  const send = useCallback(async()=>{
    const body=draftRef.current.trim();if(!body||!userId||locked||textQueueLock.current)return;
    if(blockState.either){showToast("This conversation is blocked.",{variant:"warning"});return;}
    textQueueLock.current=true;const id=randomId(),observed=beginObserveTiming();
    const replyTarget=replyingTo;
    sendButtonRef.current?.measureInWindow((x,y,width,height)=>{pendingFlightRef.current={x:x+width/2,y:y+height/2}});
    /* Release the draft on tap, not after the durable write: the composer
       empties on the same frame as the optimistic bubble, and the person
       can start the next message while SQLite settles. Safe because a
       failed write restores the text below (only into an untouched
       composer — never over something newer they typed). */
    if(draftRef.current.trim()===body){draftRef.current = "";setDraft("");}
    setReplyingTo(null);
    try{
      await enqueueOutbox({id,conversationId,senderId:userId,content:body,replyToId:persistedMessageId(replyTarget?.id)});
      recordObserveEvent("whisper.message","queued",observed);
      recordObserveEvent("whisper.message","optimistic",observed);
      forceScrollToEndRef.current=true;vibrate("tap");playScreenEffectForMessage(body,{isNew:true});
    }catch(error){
      if(!draftRef.current){draftRef.current=body;setDraft(body);}
      setReplyingTo((current)=>current??replyTarget);
      showToast(safeErrorMessage(error,"Couldn't save your message. Your text is still here."),{variant:"error"})
    }
    finally{textQueueLock.current=false}
  },[blockState.either,conversationId,locked,replyingTo,showToast,userId]);

  /* -----------------------------------------------------------------------
     Emoji composer — the web MediaPicker's keyboard swap
     -------------------------------------------------------------------- */

  /* The web's `togglePicker`: one button trades the OS keyboard for the
     panel and back. Tapping the input trades back — see the onFocus prop. */
  const toggleEmojiPanel = useCallback(() => {
    vibrate("tap");
    if (emojiOpen) {
      setEmojiOpen(false);
      return;
    }
    Keyboard.dismiss();
    setEmojiMounted(true);
    setEmojiOpen(true);
  }, [emojiOpen]);

  /* Web `insertEmoji`: append the glyph to the draft and book it into
     recents. The dataset's glyphs render in the device's own emoji font, so
     nothing else about the message changes. */
  const insertEmoji = useCallback((emoji: string) => {
    draftRef.current += emoji;
    setDraft(draftRef.current);
    void pushRecentEmoji(emoji).catch(() => {});
  }, []);

  /* Stickers — the web's `sendSticker`: an ordinary message row carrying
     `media_url` + `media_kind`. Bundled packs go on the row as the web's
     `/stickers/...` path so both apps render the same sticker. */
  const [sendingMedia, setSendingMedia] = useState<Set<string>>(() => new Set());
  const sendingMediaRef = useRef(new Set<string>());
  const sendSticker = useCallback(
    (sticker: StickerDef) => {
      if (!userId || locked || sendingMediaRef.current.has(sticker.url)) return;
      if (blockState.either) {
        showToast("This conversation is blocked.", { variant: "warning" });
        return;
      }
      vibrate("tap");
      sendingMediaRef.current.add(sticker.url);
      setSendingMedia(new Set(sendingMediaRef.current));

      const replyToId = persistedMessageId(replyingTo?.id);
      const bundled = sticker.url.startsWith("/stickers/");
      const clientId=randomId();
      void enqueueOutbox({id:clientId,conversationId,senderId:userId,content:"",replyToId,kind:"sticker",mediaUrl:sticker.url,mediaWidth:bundled?BUNDLED_STICKER_SIZE:512,mediaHeight:bundled?BUNDLED_STICKER_SIZE:512}).then(()=>{setReplyingTo(null);forceScrollToEndRef.current=true;}).catch(error=>showToast(safeErrorMessage(error,"Couldn't save this sticker."),{variant:"error"})).finally(()=>{sendingMediaRef.current.delete(sticker.url);setSendingMedia(new Set(sendingMediaRef.current))});

    },
    [blockState.either, conversationId, locked, replyingTo, showToast, userId]
  );

  /* -----------------------------------------------------------------------
     Sticker actions — the WhatsApp long-press set: save to the gallery and
     keep a favourites tray the StickerPanel renders.
     -------------------------------------------------------------------- */
  const [stickerFavorites, setStickerFavorites] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    void readStickerFavorites().then((values) => {
      if (!cancelled) setStickerFavorites(values);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  /** Opens the full-screen editor on a picked/captured photo. The caption
      starts from whatever is already typed in the composer. */
  const pastedFiles = useRef(new Set<string>());
  const releasePastedFile = useCallback((uri?: string) => {
    if (!uri || !pastedFiles.current.delete(uri)) return;
    void FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
  }, []);
  useEffect(() => () => releasePastedFile(pendingPhotoRef.current?.uri), [releasePastedFile]);
  const openPhotoEditor = useCallback((preview: PendingPhotoPreview) => {
    setEmojiOpen(false);
    pendingPhotoRef.current = preview;
    setPendingPhoto(preview);
    setPendingPhotoCaption(draftRef.current.trim());
  }, []);

  /** Camera twin of the gallery flow (long-press on the photo button):
      same coin gate, same editor, same send path. */
  const capturePhoto = useCallback(async () => {
    if (blockState.either) {
      showToast("This conversation is blocked.", { variant: "warning" });
      return;
    }
    if (!userId || !session?.access_token || photoPickerOpenRef.current) return;
    photoPickerOpenRef.current = true;
    try {
      const ImagePicker = require("expo-image-picker") as typeof import("expo-image-picker");
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        showToast("Camera access is off. Turn it on in Settings to take a photo.", { variant: "warning" });
        return;
      }
      const captured = await ImagePicker.launchCameraAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        quality: 1, // original bytes now; prepareImage compresses on send
        allowsEditing: false,
      });
      if (captured.canceled || !captured.assets[0]) return;
      const asset = captured.assets[0];
      openPhotoEditor({
        uri: asset.uri,
        mimeType: asset.mimeType ?? "image/jpeg",
        fileName: asset.fileName ?? `photo-${Date.now()}.jpg`,
        width: asset.width,
        height: asset.height,
      });
    } catch (error) {
      showToast(safeErrorMessage(error, "Couldn't open the camera."), { variant: "error" });
    } finally {
      photoPickerOpenRef.current = false;
    }
  }, [balance, blockState.either, openPhotoEditor, session?.access_token, showToast, userId]);

  const pasteImageBusy = useRef(false);
  const pasteContext = useRef({ conversationId, userId, blocked: blockState.either });
  pasteContext.current = { conversationId, userId, blocked: blockState.either };
  const pasteImage = useCallback(async (copied: ComposerImagePaste) => {
    const discard = () => { if (copied.uri?.startsWith("file:") && /\/whisper-paste-[^/]+$/.test(copied.uri)) void FileSystem.deleteAsync(copied.uri, { idempotent: true }).catch(() => {}); };
    if (pasteImageBusy.current || blockState.either || !userId || !session?.access_token) { discard(); return; }
    pasteImageBusy.current = true;
    let keepSource = false;
    try {
      if (copied.error || !copied.uri?.startsWith("file:") || !/\/whisper-paste-[^/]+$/.test(copied.uri)) throw new Error("Couldn't paste that image.");
      const bridge = NativeModules.WhisperPhotoPrep as { prepare?: (uri: string, side: number) => Promise<{ uri: string; width: number; height: number }> } | undefined;
      const prepared = Platform.OS === "android" && bridge?.prepare
        ? await bridge.prepare(copied.uri, 2048)
        : await prepareEditorImage(copied.uri, copied.width ?? 0, copied.height ?? 0, 2048);
      const current = pasteContext.current;
      if (!isScreenActive() || current.conversationId !== conversationId || current.userId !== userId || current.blocked) {
        if (prepared.uri !== copied.uri) void FileSystem.deleteAsync(prepared.uri, { idempotent: true }).catch(() => {});
        return;
      }
      keepSource = prepared.uri === copied.uri;
      pastedFiles.current.add(prepared.uri);
      openPhotoEditor({ ...prepared, mimeType: "image/jpeg", fileName: "pasted-image.jpg" });
    } catch { showToast("Couldn't paste that image. Try selecting it from Photos.", { variant: "error" }); }
    finally { if (!keepSource) discard(); pasteImageBusy.current = false; }
  }, [blockState.either, conversationId, isScreenActive, openPhotoEditor, session?.access_token, showToast, userId]);

  const sendPhoto = useCallback(async () => {
    if (blockState.either) {
      showToast("This conversation is blocked.", { variant: "warning" });
      return;
    }
    if (!userId || !session?.access_token || photoPickerOpenRef.current) return;

    photoPickerOpenRef.current = true;
    try {
      /* NO MEDIA-LIBRARY PERMISSION PRE-REQUEST.
       *
       * expo-image-picker's Android library contract launches the system Photo
       * Picker (PickVisualMedia) and never checks READ_MEDIA_IMAGES; the picker
       * itself grants access to the one asset the user chooses. Asking for the
       * broad permission first — as this screen used to — turned a zero-prompt
       * system picker into a "Allow Whisper to access photos and videos" dialog,
       * and a denial blocked a pick that would have worked. Camera capture is
       * different and still asks (see MyStickersPanel). */
      const ImagePicker = require("expo-image-picker") as typeof import("expo-image-picker");
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
        /* quality 1 = hand back the ORIGINAL bytes immediately. Any lower and
           the picker re-encodes the whole photo inside the system activity
           before returning — the blank beat between "I chose a photo" and the
           preview appearing. Compression already happens once, later, in
           prepareImage/prepareGalleryImage on the send path. */
        quality: 1,
        allowsEditing: false,
      });
      if (picked.canceled || !picked.assets[0]) return;

      const asset = picked.assets[0];
      openPhotoEditor({
        uri: asset.uri,
        mimeType: asset.mimeType ?? "image/jpeg",
        fileName: asset.fileName ?? `photo-${Date.now()}.jpg`,
        width: asset.width,
        height: asset.height,
      });
    } catch (error) {
      showToast(safeErrorMessage(error, "Couldn't open your photos."), { variant: "error" });
    } finally {
      photoPickerOpenRef.current = false;
    }
  }, [balance, blockState.either, openPhotoEditor, session?.access_token, showToast, userId]);

  const confirmSendPhoto = useCallback(async (edited?: EditedPhoto) => {
    if (blockState.either) {
      showToast("This conversation is blocked.", { variant: "warning" });
      return;
    }
    if (!pendingPhoto || !userId || !session?.access_token || photoSendLockRef.current) return;

    photoSendLockRef.current = true;
    if (!photoClientRef.current || photoClientRef.current.uri !== (edited ?? pendingPhoto).uri) {
      photoClientRef.current = { uri: (edited ?? pendingPhoto).uri, id: randomId() };
    }
    /* The editor's composed file (filters/overlays baked) when it sent one;
       the untouched pick otherwise. Same optimistic + upload path either way. */
    const photo = edited ?? pendingPhoto;
    const caption = pendingPhotoCaption.trim() || null;
    const oldDraft = draftRef.current;
    const replyTo = replyingTo;
    const replyToId = persistedMessageId(replyTo?.id);
    const accessToken = session.access_token;
    const id=photoClientRef.current?.id ?? randomId();
    try{
      const stagingId=`outgoing:${id}`;
      const uri=await retainMedia({owner:userId,id:stagingId,uri:photo.uri,kind:"staging",conversationId,protected:true,viewOnce:true,extension:"jpg"});
      await enqueueOutbox({id,conversationId,senderId:userId,content:caption??"",replyToId,kind:"photo",image:{...photo,uri},quality:edited?.quality??"standard",stagingId});
      pendingPhotoRef.current=null;setPendingPhoto(null);setPendingPhotoCaption("");draftRef.current = "";setDraft("");setReplyingTo(null);photoClientRef.current=null;forceScrollToEndRef.current=true;vibrate("tap");
    }catch(error){showToast(safeErrorMessage(error,"Couldn't save this photo. It is still in your editor."),{variant:"error"});}
    finally{photoSendLockRef.current=false;}

  }, [blockState.either, conversationId, draftStore, pendingPhoto, pendingPhotoCaption, releasePastedFile, replyingTo, session?.access_token, showToast, userId]);

  const sendVoice = useCallback(async (options?:{silent?:boolean})=>{
    if(!userId||!pendingVoice||voiceSendLockRef.current)return;
    if(blockState.either||locked){showToast("This conversation cannot send messages right now.",{variant:"warning"});return;}
    voiceSendLockRef.current=true;
    const recording=pendingVoice, id=randomId(), stagingId=recording.stagingId??`outgoing:${id}`;
    try{
      const uri=await retainMedia({owner:userId,id:stagingId,uri:recording.uri,kind:"staging",conversationId,protected:true,viewOnce:recording.viewOnce!==false,extension:recording.extension,durationMs:recording.durationMs});
      await enqueueOutbox({id,conversationId,senderId:userId,content:draftRef.current.trim(),replyToId:persistedMessageId(replyingTo?.id),kind:"voice",recording:{...recording,blob:undefined,uri},stagingId});
      setPendingVoice(null);draftRef.current = "";setDraft("");setReplyingTo(null);forceScrollToEndRef.current=true;vibrate("tap");
    }catch(error){showToast(safeErrorMessage(error,"Couldn't save this voice note. Your recording is still here."),{variant:"error"})}
    finally{voiceSendLockRef.current=false}
  },[userId,pendingVoice,blockState.either,locked,conversationId,replyingTo,showToast]);

  // A reviewed recording remains a draft across reconnects. Only the Send
  // button may submit it, after the user has chosen Normal or View once.

  /* -----------------------------------------------------------------------
     The 40-coin gate
     -------------------------------------------------------------------- */

  const unlock = useCallback(async () => {
    setUnlocking(true);
    try {
      await unlockChat(conversationId);
      unlockedRef.current = true;
      setLocked(false);
      vibrate("success");
      showToast("Conversation unlocked", { variant: "success" });
      if (userId) void fetchWallet(userId).then((wallet) => setBalance(wallet?.balance ?? 0));

      await load({ force: true });
    } catch (cause) {
      showToast(safeErrorMessage(cause, "Couldn't unlock this conversation."), { variant: "error" });
    } finally {
      setUnlocking(false);
    }
  }, [conversationId, load, showToast, userId]);

  /* -----------------------------------------------------------------------
     View-once claims
     -------------------------------------------------------------------- */

  const openViewOnce = useCallback(
    async (message: DirectMessage) => {
      if (!session?.access_token || claiming[message.id]) return;

      const voiceTicket = message.audio_path ? beginVoiceClaim() : null;
      setClaiming((current) => ({ ...current, [message.id]: true }));

      const result = message.audio_path
        ? await claimAudio(message, session.access_token)
        : await claimPhoto(message.id, session.access_token);

      setClaiming((current) => {
        const next = { ...current };
        delete next[message.id];
        return next;
      });

      if ("error" in result) {
        showToast(safeErrorMessage(result.error), { variant: "error" });
        return;
      }

      if (!mountedRef.current || activeConversationRef.current !== conversationId || !isScreenActive()) { releaseClaimedFile(result.uri); return; }
      if (FileSystem.cacheDirectory && result.uri.startsWith(`${FileSystem.cacheDirectory}viewonce-`)) claimedFiles.current.add(result.uri);
      if (message.audio_path) {
        if (voiceTicket !== null) rememberVoiceClaim(result.uri, voiceTicket);
        setClaimedAudio((current) => ({ ...current, [message.id]: result.uri }));
        setMessages((current) =>
          current.map((row) =>
            row.id === message.id && message.is_view_once ? { ...row, audio_viewed_at: new Date().toISOString() } : row
          )
        );
      } else {
        /* The claim is spent immediately: open its protected viewer, never
           leave one-look bytes visible in the transcript after closing. */
        setPhotoViewer({ uri: result.uri, caption: message.content });
        setMessages((current) =>
          current.map((row) =>
            row.id === message.id ? { ...row, image_viewed_at: new Date().toISOString() } : row
          )
        );
      }

      vibrate("select");
    },
    [claiming, session?.access_token, showToast, conversationId, releaseClaimedFile, isScreenActive]
  );

  const claimPhotoFor = useCallback(
    (message: DirectMessage) => {
      void openViewOnce(message);
    },
    [openViewOnce]
  );


  /* The transcript the screen actually renders: delete-for-me hides are a
     display filter only — the server copy is untouched and read stamps still
     run against `messages`, so the other side never sees a hint of the
     hide. */
  /* `transcript` is the server's rows plus anything still queued in the outbox,
     so a message written offline is part of the thread — it scrolls, it carries
     a timestamp, and it sits exactly where its server row will land. */
  const visibleMessages = useMemo(
    () => removals.filter(hiddenIds.size === 0 ? transcript : transcript.filter((message) => !hiddenIds.has(message.id))),
    [transcript, hiddenIds, removals]
  );

  /* -----------------------------------------------------------------------
     Rows
     -------------------------------------------------------------------- */

  const callCards = useMemo(
    () => pruneExpiredCallEntries(Object.values(callEntries), callExpiryOn),
    [callEntries, callExpiryOn]
  );

  /* STABLE ROW IDENTITY (lib/transcriptRowsCore): the cache lives for this
     conversation only, and a row object is reused while its message, run
     position and reply preview are unchanged — so one arriving message
     repaints its own bubble (and at most its run neighbour), not every
     mounted cell the memoized TranscriptRow was supposed to protect. */
  const rowCacheRef = useRef<{ conversationId: string; cache: ReturnType<typeof createTranscriptRowCache<DirectMessage, CallEntryInfo>> } | null>(null);
  if (!rowCacheRef.current || rowCacheRef.current.conversationId !== conversationId) {
    rowCacheRef.current = { conversationId, cache: createTranscriptRowCache<DirectMessage, CallEntryInfo>() };
  }
  const rows = useMemo<Row[]>(
    () => buildTranscriptRows(rowCacheRef.current!.cache, visibleMessages, callCards, unreadAnchor, dayDivider, messagePreview),
    [callCards, visibleMessages, unreadAnchor]
  );

  const newestFirstRows = useMemo(() => [...rows].reverse(), [rows]);

  /* Match only the visible, already-loaded transcript, as on web. Hidden
     messages stay hidden; media is never opened just to search it. */
  const searchHits = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return [];
    return visibleMessages.filter((message) => (message.content ?? "").toLowerCase().includes(query)).map((message) => message.id);
  }, [visibleMessages, searchQuery]);
  const activeSearchId = searchHits[activeSearchHit] ?? null;

  useFocusEffect(useCallback(() => {
    if (!searchOpen) return;
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {
      setSearchOpen(false);
      setSearchQuery("");
      setActiveSearchHit(0);
      Keyboard.dismiss();
      return true;
    });
    return () => listener.remove();
  }, [searchOpen]));

  const jumpRowsRef = useRef(newestFirstRows);
  jumpRowsRef.current = newestFirstRows;
  const jumpGeneration = useRef(0);
  const [jumpFocusId, setJumpFocusId] = useState<string | null>(null);
  const jumpFocusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (jumpFocusTimer.current) clearTimeout(jumpFocusTimer.current); }, [conversationId]);
  useEffect(() => () => { jumpGeneration.current++; }, [conversationId]);
  const scrollToMessage = useCallback(async (id: string) => {
    const generation = ++jumpGeneration.current;
    const locate = () => jumpRowsRef.current.findIndex((row) => row.kind === "message" && row.id === id);
    let index = locate();
    // Page existing history instead of downloading an unbounded conversation.
    for (let page = 0; index < 0 && page < 20; page++) {
      const before = oldestLoadedRef.current?.id;
      await loadOlder();
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      if (generation !== jumpGeneration.current) return false;
      index = locate();
      if (oldestLoadedRef.current?.id === before) break;
    }
    if (index < 0) { showToast("That message isn't loaded yet. Load earlier messages and try again.", { variant: "subtle" }); return false; }
    atBottomRef.current = false;
    setAtBottom(false);
    setJumpFocusId(id);
    if (jumpFocusTimer.current) clearTimeout(jumpFocusTimer.current);
    jumpFocusTimer.current = setTimeout(() => setJumpFocusId(null), 2200);
    scrollIndexRetries.current = 0;
    /* FlatList walks normal flow: a jump to a row outside the render window
       reports through onScrollToIndexFailed (below), which walks the list to
       the estimate and retries — bounded, then an honest toast instead of a
       silent no-op. */
    const attemptJump = () => {
      if (generation !== jumpGeneration.current) return;
      try {
        listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.5 });
      } catch {
        if (scrollIndexRetries.current++ >= 3) {
          showToast("Couldn't jump to that message. Scroll through the chat to find it.", { variant: "subtle" });
          return;
        }
        setTimeout(attemptJump, 120);
      }
    };
    attemptJump();
    return true;
  }, [loadOlder, showToast]);

  useEffect(()=>{const id=restoredAnchor.current;if(!id||!messages.some(row=>row.id===id))return;restoredAnchor.current=null;const frame=requestAnimationFrame(()=>{scrollToMessage(id)});return()=>cancelAnimationFrame(frame)},[messages,scrollToMessage]);

  /* The pinned bar's data: pinned messages in transcript order, the one the
     bar is showing, and the cycle. Only live messages count — a pin on a
     deleted row would point at nothing. */
  const pinnedMessages = useMemo(
    () => visibleMessages.filter((message) => pinnedIds.has(message.id)),
    [visibleMessages, pinnedIds]
  );
  const activePin = pinnedMessages.length > 0 ? pinnedMessages[pinCursor % pinnedMessages.length] : null;

  const jumpToNextPin = useCallback(() => {
    if (!activePin) { showToast("No pinned message in the recent chat. Scroll up to load older messages.", { variant: "subtle" }); return; }
    vibrate("tap");
    scrollToMessage(activePin.id);
    if (pinnedMessages.length > 1) setPinCursor((cursor) => cursor + 1);
  }, [activePin, pinnedMessages.length, scrollToMessage, showToast]);

  useEffect(() => {
    if (searchOpen && activeSearchId) scrollToMessage(activeSearchId);
  }, [searchOpen, activeSearchId, scrollToMessage]);

  // A native stack retains the conversation beneath the full-screen profile.
  // Use focus, not an extra /conversation push, so drafts and scroll survive.
  const onProfileReturn = useRef<() => void>(() => {});
  onProfileReturn.current = () => {
    void load(); // server-backed friendship and block state, including changes from this page
    if (userId) void fetchBubbleStyleState(userId).then((state) => {
      setOwnedStyles(state.owned);
    }).catch(() => {});
  };
  const onProfileAction = useRef<(intent: ChatProfileIntent) => void>(() => {});
  onProfileAction.current = (intent) => {
    if (intent === "search") { setSearchOpen(true); setActiveSearchHit(0); return; }
    if (intent === "pin") { jumpToNextPin(); return; }
    if (intent === "call") {
      if (!isFriend || locked || blockState.either) { showToast("Voice calls aren't available in this chat.", { variant: "subtle" }); return; }
      if (!WEBRTC_AVAILABLE) { showToast("Calls are not available in Expo Go. Use a native development build to make a call.", { variant: "subtle" }); return; }
      startVoiceCall(); // retains the 7-day gate and the server's final authority
    }
  };
  const focusedConversation = useRef<string | null>(null);
  useFocusEffect(useCallback(() => {
    if (!conversationId || !userId) return;
    if (focusedConversation.current === conversationId) onProfileReturn.current();
    else focusedConversation.current = conversationId;
    const intent = takeChatProfileIntent(conversationId, userId);
    if (intent) onProfileAction.current(intent);
  }, [conversationId, userId]));

  const togglePin = useCallback(
    (message: DirectMessage) => {
      const messageId = persistedMessageId(message.id);
      if (!messageId) {
        showToast("Wait for that message to finish sending before pinning it.", { variant: "subtle" });
        return;
      }
      if (pinnedIds.has(messageId)) {
        /* OPTIMISTIC, like every other control in this thread: the pin bar
           leaves on the tap, and a refusal puts it back. Waiting for the delete
           round trip is what makes a toggle feel like it did not register. */
        setPinnedIds((current) => {
          const next = new Set(current);
          next.delete(messageId);
          return next;
        });
        vibrate("select");
        void unpinMessage(conversationId, messageId).then((result) => {
          if (result.ok) {
            showToast("Unpinned", { variant: "subtle" });
            return;
          }
          setPinnedIds((current) => new Set([...current, messageId]));
          showToast(safeErrorMessage(result.error, "Couldn't unpin that message."), { variant: "error" });
        });
        return;
      }
      /* No duration yet — the sheet asks how long, exactly as the web chat's
         own pin flow does before it writes the row. */
      closeMessageMenu();
      setPinDurationFor(message);
    },
    [closeMessageMenu, conversationId, pinnedIds, showToast]
  );

  const toggleReaction = useCallback(
    async (messageId: string, emoji: string) => {
      if (!userId) return;
      const persistedId = persistedMessageId(messageId);
      if (!persistedId) {
        showToast("Wait for that message to finish sending before reacting to it.", { variant: "subtle" });
        return;
      }
      closeMessageMenu();
      /* The chip is on the bubble before this function returns, and the write
         follows. `previewReactionToggle` reads the CURRENT keyed rows, so the
         chip's count and the rollback target describe the same state: one row
         per (message, user), whatever the previous event order was. */
      const preview = previewReactionToggle(reactionsRef.current, persistedId, userId, emoji);
      const key = reactionKey({ message_id: persistedId, user_id: userId });
      pendingReactionKeys.current.add(key);
      const sequence = (reactionSequence.current.get(persistedId) ?? 0) + 1;
      reactionSequence.current.set(persistedId, sequence);

      setReactions((prev) => {
        /* Recomputing from `prev` keeps the updater pure. `preview` supplies
           the exact previous row for the rollback below; this supplies the
           correct visible state even if another event landed first. */
        return previewReactionToggle(prev, persistedId, userId, emoji).rows;
      });

      /* A reaction that cannot be written is taken back off the bubble and said
         out loud. Before this it was fired and forgotten: a rejected promise
         left the chip on screen forever, so the sender believed a reaction the
         recipient never received.
         ONLY THE LATEST TAP MAY ROLL BACK. An older write failing after the
         user has already chosen another emoji must not restore the one before
         it — that is how a rollback turned one reaction into two. */
      const undo = () => {
        if (reactionSequence.current.get(persistedId) !== sequence) return;
        setReactions((prev) => restoreReaction(prev, preview.previous));
        showToast("Couldn't save that reaction.", { variant: "error" });
      };

      /* Serialised per message: taps on the same message are applied to the
         server in the order the user made them, so "❤️ then 😂" can never land
         as "😂 then ❤️" because of network reordering. */
      if(!isOnline()) {
        void enqueueOutbox({id:randomId(),conversationId,senderId:userId,content:"",replyToId:null,kind:"reaction",targetId:persistedId,emoji:preview.removed?null:emoji}).catch(undo).finally(()=>pendingReactionKeys.current.delete(key));
        return;
      }
      const previousWrite = reactionChains.current.get(persistedId) ?? Promise.resolve();
      const write = previousWrite
        .catch(() => {})
        .then(async () => {
          try {
            if (preview.removed) {
              /* Single-line on purpose: this is the reaction write the
                 optimistic-first regression test locates by source order. */
              const { error } = await supabase.from("message_reactions")
                .delete()
                .eq("message_id", persistedId)
                .eq("user_id", userId);
              if (error) undo();
              return;
            }

            const { data, error } = await supabase
              .from("message_reactions")
              .upsert(
                { message_id: persistedId, user_id: userId, emoji },
                { onConflict: "message_id,user_id" }
              )
              .select("message_id, user_id, emoji, created_at")
              .single();
            if (error) {
              undo();
              return;
            }
            /* The stored row replaces the optimistic one, so `created_at` and
               the emoji the server actually kept are what subsequent grouping
               reads. A duplicate realtime INSERT for the same key is an
               idempotent replace, never a second count. */
            if (data && reactionSequence.current.get(persistedId) === sequence) {
              setReactions((prev) => upsertReaction(prev, data as ChatReaction));
            }
          } catch {
            /* Offline: the chip comes back off and the toast says why. */
            undo();
          } finally {
            if (reactionSequence.current.get(persistedId) === sequence) {
              pendingReactionKeys.current.delete(key);
            }
          }
        })
        .finally(() => {
          if (reactionChains.current.get(persistedId) === write) {
            reactionChains.current.delete(persistedId);
          }
        });
      reactionChains.current.set(persistedId, write);
    },
    [closeMessageMenu, showToast, userId],
  );

  /* One chip per unique emoji, count derived from deduplicated rows. The
     previous grouping is handed back so unchanged messages keep their chip
     array identity — one reaction must not repaint every reacted bubble. */
  const reactionsByMessageRef = useRef<Map<string, ReactionChip[]> | null>(null);
  const reactionsByMessage = useMemo(() => {
    const grouped = groupReactionsByMessage(reactions, userId, reactionsByMessageRef.current ?? undefined);
    reactionsByMessageRef.current = grouped;
    return grouped;
  }, [reactions, userId]);

  const menuMyEmoji = useMemo(
    () => (menuMessageId ? myReactionEmoji(reactions, menuMessageId, userId) : null),
    [menuMessageId, reactions, userId]
  );

  const messagesById = useMemo(() => {
    const index = new Map<string, DirectMessage>();
    for (const message of visibleMessages) index.set(message.id, message);
    return index;
  }, [visibleMessages]);
  const menuMessage = menuMessageId ? messagesById.get(menuMessageId) ?? null : null;

  /* Sticker long-press actions — defined after `menuMessage` so their deps
     read a live binding. Save writes the artwork to the device gallery; the
     favourite feeds the tray the StickerPanel renders. */
  const saveMenuSticker = useCallback(async () => {
    const url = menuMessage?.media_url;
    if (!url) return;
    try {
      /* WRITE-ONLY, like the two other save paths. Saving through MediaStore
         needs no read grant on Android 10+, and expo-media-library resolves a
         write-only request to "granted" on 13+ (nothing to ask for). The
         default request would instead ask to READ the whole photo library just
         to add one sticker to it. */
      const { Asset, requestPermissionsAsync } = require("expo-media-library") as typeof import("expo-media-library");
      const permission = await requestPermissionsAsync(true);
      if (!permission.granted) {
        showToast("Photo access is off. Turn it on in your settings to save stickers.", {
          variant: "warning",
        });
        return;
      }
      let localUri = url;
      if (url.startsWith("/stickers/")) {
        /* Bundled pack artwork: resolve the packed asset to a real URI. */
        const resolved = NativeImage.resolveAssetSource(stickerSource(url) as never);
        if (!resolved?.uri) throw new Error("Couldn't resolve the bundled sticker.");
        localUri = resolved.uri;
      } else if (!/^file:/.test(url)) {
        const suffix = url.includes(".gif") ? ".gif" : ".webp";
        const downloaded = await FileSystem.downloadAsync(
          url,
          `${FileSystem.cacheDirectory}sticker-${Date.now()}${suffix}`
        );
        localUri = downloaded.uri;
      }
      await Asset.create(localUri);
      showToast("Sticker saved to your photos.", { variant: "success" });
    } catch {
      showToast("Couldn't save that sticker.", { variant: "error" });
    }
  }, [menuMessage, showToast]);

  const toggleMenuStickerFavorite = useCallback(async () => {
    const url = menuMessage?.media_url;
    if (!url) return;
    const wasFavorited = stickerFavorites.includes(url);
    const next = wasFavorited ? await removeStickerFavorite(url) : await addStickerFavorite(url);
    setStickerFavorites(next);
    showToast(wasFavorited ? "Removed from favourites." : "Added to favourites.", {
      variant: "subtle",
    });
  }, [menuMessage, stickerFavorites, showToast]);

  const menuIsSticker =
    menuMessage?.media_kind === "sticker" || menuMessage?.media_kind === "gif";

  useEffect(() => {
    if (menuMessageId && !messagesById.has(menuMessageId)) closeMessageMenu();
  }, [closeMessageMenu, menuMessageId, messagesById]);

  const confirmPin = useCallback(
    (message: DirectMessage, durationHours: number | null) => {
      setPinDurationFor(null);
      if (!userId) return;
      const messageId = persistedMessageId(message.id);
      if (!messageId) {
        showToast("Wait for that message to finish sending before pinning it.", { variant: "subtle" });
        return;
      }
      /* OPTIMISTIC: the duration was just picked in the sheet, so the pin bar
         is what confirms the choice. A refusal takes it back off. */
      const pinnedLabel = durationHours === null ? "Pinned" : `Pinned for ${PIN_DURATIONS.find((d) => d.hours === durationHours)?.label ?? "a while"}`;
      setPinnedIds((current) => new Set([...current, messageId]));
      vibrate("success");
      void pinMessage(conversationId, messageId, userId, durationHours).then((result) => {
        if (result.ok) {
          showToast(pinnedLabel, { variant: "subtle" });
          return;
        }
        setPinnedIds((current) => {
          const next = new Set(current);
          next.delete(messageId);
          return next;
        });
        showToast(safeErrorMessage(result.error, "Couldn't pin that message."), { variant: "error" });
      });
    },
    [conversationId, showToast, userId]
  );

  /* Inversion puts data[0] (the latest row) at the visual bottom on the first
     frame. Scroll-to-latest is therefore a zero-offset command, not an animated
     opening jump that has to keep chasing measured row heights. */
  const scrollToLatest = useCallback((animated: boolean) => {
    listRef.current?.scrollToOffset({ offset: 0, animated });
  }, []);

  useEffect(() => {
    const contentRows = rows.filter((row) => row.kind === "message" || row.kind === "call");
    const previousCount = prevContentRowCountRef.current;
    const previousLatestId = prevLatestContentIdRef.current;
    const latest = contentRows[contentRows.length - 1];
    prevContentRowCountRef.current = contentRows.length;
    prevLatestContentIdRef.current = latest?.id ?? null;

    /* Divider insertion, reconciliation and older history are not new messages
       below the reader. Count only content rows whose newest item changed. */
    if (contentRows.length <= previousCount || !latest || latest.id === previousLatestId) return;

    if (forceScrollToEndRef.current || atBottomRef.current) {
      const userRequestedJump = forceScrollToEndRef.current;
      forceScrollToEndRef.current = false;
      /* Offset zero already is the latest position, including on first paint.
         Only a send tapped while reading older history needs an animated jump. */
      scrollToLatest(userRequestedJump);
      return;
    }

    /* Reading further up: preserve the viewport and count only new content. */
    setNewBelow((count) => count + (contentRows.length - previousCount));
  }, [rows, scrollToLatest]);

  const onListScroll = useCallback(
    (event: { nativeEvent: { contentOffset: { y: number } } }) => {
      /* In an inverted list offset zero is the latest message. Use absolute
         distance to tolerate the small negative bounce some iOS versions report. */
      const near = Math.abs(event.nativeEvent.contentOffset.y) < NEAR_BOTTOM_PX;
      if (near !== atBottomRef.current) {
        atBottomRef.current = near;
        setAtBottom(near);
      }
      if (near) setNewBelow((count) => (count === 0 ? count : 0));
    },
    []
  );

  const jumpToLatest = useCallback(async () => {
    if(userId&&conversationId&&historicalWindow.current){const latest=await loadTranscript(userId,conversationId);if(latest?.length){for(const row of messagesRef.current)windowEvictions.current.add(row.id);historicalWindow.current=false;setMessages(latest);oldestLoadedRef.current=latest[0];latestLoadedRef.current=latest.at(-1)!;setHasMoreHistory(true)}}
    vibrate("tap");
    setNewBelow(0);
    scrollToLatest(true);
  }, [scrollToLatest,userId,conversationId]);

  /* Retry on a refused queued bubble. The queue itself refuses to retry a
     refusal (that would loop against a block or a paywall); the user's tap is
     the only thing that may put it back. */
  const retryQueuedMessage = useCallback(
    (clientId: string) => {
      vibrate("tap");
      void retryOutboxEntry(clientId).then((found) => {
        if (!found) {
          showToast("That message is no longer queued.", { variant: "subtle" });
          return;
        }
        showToast("Retrying…", { variant: "subtle" });
        kickOutbox();
      });
    },
    [showToast]
  );

  /* Every dependency here is thread data or a stable callback. `draft` is
     deliberately absent: typing changes it, and a keystroke must not produce a
     new `renderItem` — that is what the memoized row below is protecting. */
  const renderTranscriptItem = useCallback(
    ({ item }: { item: Row }) => (
      <TranscriptRow
        active={motionActive}
        motionReadyAt={motionReadyAt}
        item={item}
        /* WhatsApp rhythm, baked into the stable row by the builder: a
           message that continues the same sender's run sits tight under its
           predecessor; a new sender (or a day/unread break) opens a fresh
           group. Reading it off the row — instead of scanning neighbours
           here — is what keeps this callback's identity (and every mounted
           cell) still when one message arrives. */
        position={item.kind === "message" ? item.position : "single"}
        userId={userId}
        isFriend={isFriend}
        startVoiceCall={startVoiceCall}
        callBackRestriction={callBackRestriction(callGate)}
        claimedPhotoUri={item.kind === "message" ? claimedPhotos[item.message.id] : undefined}
        claimedAudioUri={item.kind === "message" ? claimedAudio[item.message.id] : undefined}
        audioConsumed={item.kind === "message" ? playedAudio.has(item.message.id) : false}
        claiming={item.kind === "message" ? Boolean(claiming[item.message.id]) : false}
        pinned={item.kind === "message" ? pinnedIds.has(item.message.id) : false}
        reactions={item.kind === "message" ? (reactionsByMessage.get(item.message.id) ?? EMPTY_REACTIONS) : EMPTY_REACTIONS}
        replyPreview={item.kind === "message" ? item.replyPreview : null}
        bubbleStyleId={bubbleStyleId}
        searchActive={item.kind === "message" && (item.message.id === jumpFocusId || (searchOpen && item.message.id === activeSearchId))}
        /* NO MENU STATE HERE, DELIBERATELY. A prop that changes when the menu
           opens makes this callback a new function, and FlatList repaints every
           mounted cell when `renderItem` changes identity. The pressed row
           subscribes to lib/messageMenuFocus for itself instead; see that file. */
        onOpenMenu={openMenuFor}
        onClaim={claimPhotoFor}
        onOpenPhoto={openPhotoFor}
        onAudioConsumed={markAudioPlayed}
        onJumpToMessage={scrollToMessage}
        onReply={replyToMessage}
        onRetrySend={retryQueuedMessage}
      />
    ),
    [
      bubbleStyleId,
      searchOpen,
      activeSearchId,
      jumpFocusId,
      claimedAudio,
      claimedPhotos,
      claiming,
      isScreenActive,
      motionReadyAt,
      motionActive,
      isFriend,
      markAudioPlayed,
      openMenuFor,
      openPhotoFor,
      pinnedIds,
      playedAudio,
      reactionsByMessage,
      replyToMessage,
      scrollToMessage,
      retryQueuedMessage,
      claimPhotoFor,
      callGate,
      startVoiceCall,
      userId,
    ]
  );

  if (!conversationId) return <ConversationSkeleton />;

  /* The gold highlight belongs once, at the start of the thread — the same
     place as the web chat and WhatsApp. A brand-new chat shows it at the top
     of the page; it must not stay pinned there after messages arrive. */
  const atThreadStart = !loading && !openSkeleton && !hasMoreHistory && !historyError;
  const brandNewChat = atThreadStart && newestFirstRows.length === 0;
  const threadIntro = (
    <View style={styles.intro}>
      <Avatar authorId={otherId} size={64} />
      <View style={styles.introNameRow}>
        <Text style={styles.introName}>{name}</Text>
        {otherVerified ? <VerifiedBadge size={16} userId={otherId} /> : null}
      </View>
      <Text style={styles.introText}>Say hi 👻 — they won&apos;t know who you are.</Text>
    </View>
  );

  return (
    <ChatMediaScopeContext.Provider value={mediaScope}>
    <ChatEmojiContext.Provider value={emojiContext}>
    <View
      style={styles.root}
      onLayout={(event) => {
        const nextHeight = event.nativeEvent.layout.height;
        setRootHeight(nextHeight);
        if (!keyboardOpen && nextHeight > 0) {
          restingRootHeightRef.current = Math.max(nextHeight, windowHeight);
        }
      }}
    >
      <BlurTargetView ref={contentBlurTarget} style={styles.blurTargetScreen} collapsable={false}>
      <View style={styles.header}>
        <View style={[styles.headerInner, { paddingTop: insets.top + 6 }]}>
          <BackButton onPress={() => router.back()} />

          <Pressable
            style={({ pressed }) => [styles.headerWho, pressed && styles.headerWhoPressed]}
            onPress={openChatProfile}
            accessibilityRole="button"
            accessibilityLabel={`Open chat profile for ${name}${otherVerified ? ", verified" : ""}`}
          >
            <Avatar authorId={otherId} size={40} />
            <View style={styles.headerText}>
              <View style={styles.headerNameRow}>
                <Text style={styles.headerName} numberOfLines={1}>
                  {name}
                </Text>
                {otherVerified ? <VerifiedBadge size={15} userId={otherId} /> : null}
              </View>
              <Text
                style={[
                  styles.headerStatus,
                  (otherOnline || otherTyping || otherRecording) && styles.headerStatusLive,
                ]}
                numberOfLines={1}
              >
                {presenceLabel}
              </Text>
            </View>
          </Pressable>

          {!callAccessReady || (isFriend && !blockState.either) ? (
            /* Calls are a membership benefit (2026-11-18): while locked the
               button carries the lock and explains itself on tap. The earned
               streak no longer unlocks anything, so the copy names the upgrade
               instead of counting days toward a door that stays shut. A null
               gate (RPC missing / offline) shows the normal button — the server
               still refuses an illegal call, and an unreachable truth must not
               mute a working feature. */
            callGate && !callGate.eligible ? (
              <ChatHeaderAction
                icon="lock-closed-outline"
                size={40}
                color={COLORS.subtle}
                onPress={() =>
                  Alert.alert(
                    "Calls with Premium and Gold",
                    callGate.membershipCalls === false
                      ? "Voice calls are included with Premium and Gold. Your chats, messages and friendships stay exactly as they are. See Plans in the Coin Store to upgrade."
                      : `Calls are included with Premium and Gold, or unlock after ${callGate.requiredDays} mutual chat days. ${callGate.currentRun} of ${callGate.requiredDays} so far${callGate.mutualToday ? " — today counts for both of you." : "."}`,
                    [{ text: "Got it" }]
                  )
                }
                accessibilityLabel="Calls are included with Premium and Gold"
              />
            ) : (
              <ChatHeaderAction
                icon="call-outline"
                size={40}
                disabled={!callAccessReady}
                color={WEBRTC_AVAILABLE ? undefined : COLORS.subtle}
                onPress={
                  WEBRTC_AVAILABLE
                    ? startVoiceCall
                    : () =>
                        showToast(
                          "Calls are not available in Expo Go. Use a native development build to make a call.",
                          { variant: "subtle" }
                        )
                }
                accessibilityLabel={!callAccessReady ? "Checking call availability" : WEBRTC_AVAILABLE ? "Start a voice call" : "Calls not available in Expo Go"}
              />
            )
          ) : null}

          <ChatHeaderAction
            icon="search-outline"
            size={40}
            onPress={() => setSearchOpen(true)}
            accessibilityLabel="Search messages"
          />
        </View>
      </View>

      {searchOpen ? <View style={styles.searchBar}>
        <Pressable onPress={() => { setSearchOpen(false); setSearchQuery(""); setActiveSearchHit(0); Keyboard.dismiss(); }} accessibilityRole="button" accessibilityLabel="Close message search" style={styles.searchIcon}><Ionicons name="arrow-back" size={20} color={COLORS.text} /></Pressable>
        <PopupTextInput autoFocus value={searchQuery} onChangeText={(value) => { setSearchQuery(value); setActiveSearchHit(0); }} placeholder="Search messages…" placeholderTextColor={COLORS.subtle} autoCorrect={false} accessibilityLabel="Search messages" style={styles.searchInput} />
        <Text style={styles.searchCount} accessibilityLiveRegion="polite">{searchQuery.trim() ? `${searchHits.length ? activeSearchHit + 1 : 0}/${searchHits.length}` : ""}</Text>
        <Pressable onPress={() => setActiveSearchHit((index) => (index - 1 + searchHits.length) % searchHits.length)} disabled={!searchHits.length} accessibilityRole="button" accessibilityLabel="Previous match" accessibilityState={{ disabled: !searchHits.length }} style={styles.searchIcon}><Ionicons name="chevron-up" size={18} color={searchHits.length ? COLORS.text : COLORS.subtle} /></Pressable>
        <Pressable onPress={() => setActiveSearchHit((index) => (index + 1) % searchHits.length)} disabled={!searchHits.length} accessibilityRole="button" accessibilityLabel="Next match" accessibilityState={{ disabled: !searchHits.length }} style={styles.searchIcon}><Ionicons name="chevron-down" size={18} color={searchHits.length ? COLORS.text : COLORS.subtle} /></Pressable>
      </View> : null}

      {/* The pinned bar — the web chat's bar under the header, cycling through
          every pin this thread holds. Tapping it advances; the crossed-out pin
          unpins the one on show. */}
      {activePin ? (
        <View style={styles.pinBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              pinnedMessages.length > 1 ? `Jump to pinned message, ${pinCursor % pinnedMessages.length + 1} of ${pinnedMessages.length}` : "Jump to pinned message"
            }
            onPress={jumpToNextPin}
            style={styles.pinBarMain}
          >
            <Ionicons name="pin" size={13} color={COLORS.warning} />
            <Text style={styles.pinBarText} numberOfLines={1}>
              {messagePreview(activePin)}
            </Text>
            {pinnedMessages.length > 1 ? (
              <Text style={styles.pinBarCount}>
                {(pinCursor % pinnedMessages.length) + 1}/{pinnedMessages.length}
              </Text>
            ) : null}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Unpin this message"
            onPress={() => togglePin(activePin)}
            style={styles.pinBarUnpin}
            hitSlop={6}
          >
            <Ionicons name="close" size={15} color={COLORS.warning} />
          </Pressable>
        </View>
      ) : null}

      <View style={[styles.flex, keyboardInset > 0 ? { paddingBottom: keyboardInset } : null]}>
        {/* The web chat's doodle wallpaper — the same SVG tile, behind the
        thread, never intercepting a touch. */}
        <ChatDoodleBackground />
        {brandNewChat ? (
          <>
            <ChatPrivacyNotice recipientName={name} />
            {!locked ? threadIntro : null}
          </>
        ) : null}
        <View style={styles.flex}>
        <FlatList
          ref={listRef}
          data={newestFirstRows}
          onViewableItemsChanged={onEmojiViewable}
          viewabilityConfig={emojiViewability}
          initialNumToRender={14}
          maxToRenderPerBatch={12}
          windowSize={11}
          updateCellsBatchingPeriod={16}
          /* Blanking guard: clipped-subview removal on an inverted list
             is the classic Android blank-cell source during fast
             scrolls; the memoized rows make the larger window cheap. */
          removeClippedSubviews={false}
          inverted
          keyExtractor={transcriptKeyExtractor}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          /* FlatList, deliberately (2026-10-27): the transcript used
             FlashList, which positions each row absolutely from measured
             heights — a row whose content grew after measurement (voice
             durations, meta swaps, quote wraps) left its neighbours on
             stale offsets and bubbles physically collided. Normal flow
             cannot overlap, which is why the web transcript never showed
             this. The memoized TranscriptRow comparator still decides
             whether a cell re-renders. */
          /* Inverted + threshold: the newest row holds the visual bottom
             when the reader is already there, without a JS scroll command
             per content change. In an inverted list the newest edge is the
             content's top, so the FlatList knob is autoscrollToTopThreshold;
             the onLayout stick below remains the backstop. */
          maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 120 }}
          onScroll={onListScroll}
          scrollEventThrottle={32}
          /* FULL HISTORY: in this inverted list the "end" is the chronological
             top — the oldest loaded message. Reaching it fetches the previous
             page and prepends it above the current oldest, exactly as the web
             chat's scroll-to-top paging does. */
          onStartReached={()=>{void loadNewerLocal()}}
          onStartReachedThreshold={0.3}
          onEndReached={() => {
            if (!historyError) void loadOlder();
          }}
          onEndReachedThreshold={0.5}
          /* The latest row remains at offset zero as the keyboard and typing
             indicator change the viewport; opening never retries a scroll target. */
          onLayout={() => {
            if (atBottomRef.current) scrollToLatest(false);
          }}
          onScrollToIndexFailed={(info) => {
            /* Walk to the estimate, let the rows around it measure, retry. */
            listRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false });
            setTimeout(() => {
              try {
                listRef.current?.scrollToIndex({ index: info.index, animated: true, viewPosition: 0.5 });
              } catch {
                if (scrollIndexRetries.current++ >= 3) {
                  showToast("Couldn't jump to that message. Scroll through the chat to find it.", { variant: "subtle" });
                }
              }
            }, 60);
          }}
          renderItem={renderTranscriptItem}
          /* In an inverted list the header sits beside the newest message and
             the footer occupies the chronological top of the conversation. */
          ListHeaderComponent={
            otherTyping || otherRecording ? <TypingBubble recording={otherRecording} /> : null
          }
          ListFooterComponent={
            <>
              {/* Initial and older-history loads shimmer as bubble rows in
                  the message column itself (the chronological top, where the
                  older rows will settle) instead of a centred spinner. The
                  "Loading messages" label stays on the container. */}
              {(loading || openSkeleton) && messages.length === 0 ? (
                <View style={styles.loadingOlder} accessibilityLabel="Loading messages">
                  <ChatBubbleRowsSkeleton count={3} />
                </View>
              ) : loadingOlder ? (
                <View style={styles.loadingOlder} accessibilityLabel="Loading older messages">
                  <ChatBubbleRowsSkeleton count={2} />
                </View>
              ) : hasMoreHistory || historyError ? (
                !online ? (
                  null
                ) : (
                  <Pressable
                    onPress={() => { if (historyError === "latest" || !oldestLoadedRef.current) void load(); else void loadOlder(); }}
                    accessibilityRole="button"
                    accessibilityLabel={historyError ? "Retry loading message history" : "Load older messages"}
                    style={styles.loadingOlder}
                  >
                    <Text style={styles.loadingOlderText}>{historyError ? "Couldn't load earlier messages. Tap to retry." : "Load older messages"}</Text>
                  </Pressable>
                )
              ) : null}
              {/* After the first message this is the only copy: it sits at the
                  chronological top and scrolls away, instead of pinning. */}
              {atThreadStart && !brandNewChat ? (
                <ChatPrivacyNotice recipientName={name} />
              ) : null}
              {locked && !requestLocked ? (
                <LockedBanner
                  cost={UNLOCK_CHAT_COST}
                  balance={balance}
                  busy={unlocking}
                  onUnlock={() => void unlock()}
                />
              ) : atThreadStart && !brandNewChat ? (
                threadIntro
              ) : null}
            </>
          }
        />

        {/* Jump-to-latest — appears once the reader scrolls up, with a count
            of the messages that arrived below them. */}
        {!atBottom || newBelow > 0 ? (
          <Pressable
            onPress={jumpToLatest}
            accessibilityRole="button"
            accessibilityLabel={newBelow > 0 ? `${newBelow} new, scroll to latest message` : "Scroll to latest message"}
            style={styles.jumpButton}
            hitSlop={8}
          >
            <Ionicons name="chevron-down" size={22} color={COLORS.text} />
            {newBelow > 0 ? (
              <LinearGradient colors={currentBubbleColors} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.jumpBadge}>
                <Text style={styles.jumpBadgeText}>{newBelow > 99 ? "99+" : newBelow}</Text>
              </LinearGradient>
            ) : null}
          </Pressable>
        ) : null}
        </View>

        {/* The emoji panel — the web chat's in-flow MediaPicker sibling:
            opening it shrinks the thread exactly the way the keyboard does,
            and the composer never moves. The keyboard swap lives in the two
            composer handlers (smile toggles, focusing the input closes). */}
        <MotionPresence>{!locked && !blockState.either && !requestLocked ? (
          <EmojiPanelSheet visible={emojiOpen}>
            {emojiMounted ? (
              <LazyMediaPicker
                userId={userId ?? ""}
                onPickEmoji={insertEmoji}
                onPickSticker={(sticker) => void sendSticker(sticker)}
                onSendOriginal={(photo) => {
                  /* Sticker cutout failed on-device: the untouched photo goes to
                     the ordinary photo-send preview instead of being lost. */
                  setEmojiOpen(false);
                  pendingPhotoRef.current = photo;
                  setPendingPhoto(photo);
                  setPendingPhotoCaption("");
                }}
                sendingMedia={sendingMedia}
                showToast={(message) => showToast(message)}
              />
            ) : null}
          </EmojiPanelSheet>
        ) : null}</MotionPresence>

        {blockState.either ? (
          <View style={[styles.composer, { paddingBottom: composerBottomInset }]}>
            <View style={styles.composerInner}>
              <View style={styles.blockStrip}>
                <Ionicons
                  name="ban-outline"
                  size={16}
                  color={blockState.byMe ? COLORS.danger : COLORS.muted}
                />
                <Text style={styles.blockStripText} numberOfLines={2}>
                  {blockState.byMe
                    ? "You blocked them. Messages and calls are paused."
                    : "This conversation is blocked."}
                </Text>
                {blockState.byMe ? (
                  <Pressable
                    onPress={() => void unblockHere()}
                    disabled={unblocking}
                    style={styles.blockStripButton}
                    accessibilityLabel="Unblock"
                  >
                    <Text style={styles.blockStripButtonText}>
                      {unblocking ? "…" : "Unblock"}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          </View>
        ) : null}

        {requestLocked ? (
          <View style={styles.requestCard}>
            <Text style={styles.requestTitle}>Someone wants to be your friend</Text>
            <Text style={styles.requestDescription}>Accept the request to reply. Your anonymity stays intact either way.</Text>
            <View style={styles.requestActions}>
              <Pressable accessibilityRole="button" accessibilityLabel="Accept friend request" disabled={requestBusy} onPress={() => void resolveRequest(true)} style={styles.requestAccept}>
                <Text style={styles.requestAcceptText}>{requestBusy ? "Please wait…" : "Accept"}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Decline friend request" disabled={requestBusy} onPress={() => void resolveRequest(false)} style={styles.requestDecline}>
                <Text style={styles.requestDeclineText}>Decline</Text>
              </Pressable>
            </View>
          </View>
        ) : null}
        {!locked && !blockState.either && !requestLocked && (
          /* WHATSAPP GEOMETRY.
             The bar is the last thing on screen and it sits *on* the bottom
             edge rather than floating above it: the safe-area inset is trimmed
             rather than added, so a gesture-nav phone gets an 8px gap, not a
             40px one. The surface itself is opaque — a composer is chrome, and
             a translucent one let the thread read through the field the reader
             is typing into. */
          <View style={[styles.composer, { paddingBottom: composerBottomInset }]}>
            <View style={styles.composerInner}>
              {recorder.isRecording || pendingVoice ? (
                <LazyVoiceRecorderPanel
                  normalEnabled
                  onModeChange={(viewOnce) => setPendingVoice((value) => value ? { ...value, viewOnce } : value)}
                  recorder={recorder}
                  pending={pendingVoice}
                  onSend={() => sendVoice()}
                  onDiscard={() => {
                    if(userId&&pendingVoice?.stagingId)void releaseStaging(userId,pendingVoice.stagingId).catch(()=>{});
                    setPendingVoice(null);
                    void recorder.cancel();
                  }}
                />
              ) : (
                <View>
                <ComposerRow
                  replyPreview={replyingTo ? (
                    <View style={styles.replyBar}>
                      <View style={styles.replyBarText}>
                        <Text style={styles.replyBarLabel} numberOfLines={1}>{replyingTo.sender_id === userId ? "You" : name}</Text>
                        <Text style={styles.replyBarPreview} numberOfLines={2}>{messagePreview(replyingTo)}</Text>
                      </View>
                      <Pressable onPress={() => setReplyingTo(null)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Cancel reply">
                        <Ionicons name="close" size={18} color={COLORS.muted} />
                      </Pressable>
                    </View>
                  ) : null}
                  composerInputRef={composerInputRef}
                  store={draftStore}
                  conversationId={conversationId}
                  userId={userId}
                  emojiOpen={emojiOpen}
                  onToggleEmoji={toggleEmojiPanel}
                  onInputFocus={() => setEmojiOpen(false)}
                  photoButtonRef={photoButtonRef}
                  sendButtonRef={sendButtonRef}
                  onSendPhoto={() => void sendPhoto()}
                  onPasteImage={pasteImage}
                  onCapturePhoto={() => void capturePhoto()}
                  onSend={send}
                  onStartRecording={beginRecording}
                  bubbleColors={currentBubbleColors}
                />
                </View>
              )}
            </View>

            {recorder.error ? (
              <Pressable onPress={recorder.clearError}>
                <Text style={styles.recorderError}>{recorder.error}</Text>
              </Pressable>
            ) : null}
          </View>
        )}
      </View>
      </BlurTargetView>

      <Sheet visible={Boolean(editingMessage)} onClose={() => { if (!editLock.current) setEditingMessage(null); }} title="Edit message" subtitle="You can edit sent text for 15 minutes." dismissable={!savingEdit}>
        <SparkTextInput value={editDraft} onChangeText={setEditDraft} multiline maxLength={4000} editable={!savingEdit} style={{ color: COLORS.text, backgroundColor: COLORS.card, borderRadius: 16, padding: 14, minHeight: 90 }} accessibilityLabel="Edit message text" />
        <Pressable onPress={() => void saveMessageEdit()} disabled={savingEdit || !editDraft.trim()} style={borderlessPopupStyle({ marginTop: 14 })}>
          <LinearGradient colors={GRADIENT_COLORS} style={borderlessPopupStyle({ borderRadius: 18, padding: 14, alignItems: "center" })}><Text style={{ color: COLORS.contrast, fontWeight: "700" }}>{savingEdit ? "Saving…" : "Save changes"}</Text></LinearGradient>
        </Pressable>
      </Sheet>
      <LazyMessageActionMenu
        visible={Boolean(menuMessage) && menuAnchorReady}
        blurTarget={contentBlurTarget}
        mine={menuMessage?.sender_id === userId}
        pinned={menuMessage ? pinnedIds.has(menuMessage.id) : false}
        canDelete={menuMessage?.sender_id === userId}
        onEdit={dmCapabilities && menuMessage && canEditDM(menuMessage, userId) ? () => {
          setEditingMessage(menuMessage); setEditDraft(menuMessage.content ?? ""); closeMessageMenu();
        } : undefined}
        canSaveSticker={Boolean(
          menuMessage &&
          menuMessage.sender_id !== userId &&
          menuMessage.media_kind === "sticker" &&
          isCloudinaryUrl(menuMessage.media_url)
        )}
        onSaveSticker={() => {
          const target = menuMessage;
          closeMessageMenu();
          if (!target?.media_url || !userId || !session?.access_token) {
            showToast("Sign in again to save this sticker.", { variant: "error" });
            return;
          }
          void saveReceivedSticker({
            userId,
            accessToken: session.access_token,
            messageId: target.id,
            mediaUrl: target.media_url,
            name: target.content,
          })
            .then(({ alreadySaved }) =>
              showToast(alreadySaved ? "Sticker already saved" : "Sticker saved to My stickers", { variant: "success" })
            )
            .catch((error) =>
              showToast(safeErrorMessage(error, "Couldn't save that sticker."), { variant: "error" })
            );
        }}
        anchor={menuAnchor}
        /* The sharp copy floating over the scrim — the same presentational
           bubble the row renders, replayed with the latest message data. */
        clone={
          menuMessage ? (
            <MessageBubble
              message={menuMessage}
              presentational
              previewWidth={menuAnchor?.width}
              mine={menuMessage.sender_id === userId}
              claimedPhotoUri={claimedPhotos[menuMessage.id]}
              claimedAudioUri={claimedAudio[menuMessage.id]}
              audioConsumed={playedAudio.has(menuMessage.id)}
              claiming={Boolean(claiming[menuMessage.id])}
              pinned={pinnedIds.has(menuMessage.id)}
              reactions={reactionsByMessage.get(menuMessage.id) ?? EMPTY_REACTIONS}
              replyPreview={
                menuMessage.reply_to_id
                  ? messagePreview(messagesById.get(menuMessage.reply_to_id) ?? menuMessage)
                  : null
              }
              bubbleColors={
                menuMessage.sender_id === userId ? bubbleStyleForTheme(bubbleStyleId, GLASS.paletteId).colors : undefined
              }
              onClaim={() => {}}
              onOpenPhoto={() => {}}
              onAudioConsumed={() => {}}
              onLongPress={() => {}}
            />
          ) : undefined
        }
        myEmoji={menuMyEmoji}
        bubbleStyleId={bubbleStyleId}
        ownedStyles={ownedStyles}
        onClose={closeMessageMenu}
        onExitComplete={finishMessageMenu}
        onReact={(emoji) => {
          if (menuMessage) void toggleReaction(menuMessage.id, emoji);
        }}
        onReply={() => {
          const selected = menuMessage;
          closeMessageMenu(() => { if (selected) replyToMessage(selected); });
        }}
        onForward={() => {
          const text = menuMessage?.content?.trim();
          closeMessageMenu();
          if (!text) {
            showToast("Nothing to forward.", { variant: "subtle" });
            return;
          }
          void Share.share({ message: text });
        }}
        onCopy={() => {
          const text = menuMessage?.content?.trim();
          closeMessageMenu();
          if (!text) {
            showToast("Nothing to copy.", { variant: "subtle" });
            return;
          }
          void (require("expo-clipboard") as typeof import("expo-clipboard")).setStringAsync(text).then(() => showToast("Copied", { variant: "subtle" }));
        }}
        onPin={() => {
          const target = menuMessage;
          closeMessageMenu();
          if (target) togglePin(target);
        }}
        onBubbleStyle={(id) => {
          void chooseBubbleStyle(id as BubbleStyleKey);
        }}
        onDeleteForMe={() => {
          setDeleteForMeTarget(menuMessage);
          closeMessageMenu();
        }}
        onDeleteForEveryone={() => {
          setDeleteTarget(menuMessage);
          closeMessageMenu();
        }}
        onSaveMedia={
          menuIsSticker
            ? () => {
                closeMessageMenu();
                void saveMenuSticker();
              }
            : undefined
        }
        onToggleStickerFavorite={
          menuIsSticker
            ? () => {
                closeMessageMenu();
                void toggleMenuStickerFavorite();
              }
            : undefined
        }
        stickerFavorited={
          menuMessage?.media_url ? stickerFavorites.includes(menuMessage.media_url) : false
        }
      />

      {/* The seventh mutual day, as itself: seven day-marks filling in
          sequence, the emblem the seventh one ignites, the same 4.2s ceiling
          as the web — see components/ConnectionCeremony.tsx. It renders only
          on the live false→true flip out of useCallGate. */}
      <LazyConnectionCeremony show={justUnlocked} peerName={otherId ? name : null} onDismiss={dismissCeremony} />

      <MotionPresence>{pendingPhoto ? (
        <LazyPhotoSendPreview
          photo={pendingPhoto}
          caption={pendingPhotoCaption}
          recipientLabel={name ?? null}
          onChangeCaption={setPendingPhotoCaption}
          onClose={() => {
            releasePastedFile(pendingPhotoRef.current?.uri);
            pendingPhotoRef.current = null;
            setPendingPhoto(null);
            setPendingPhotoCaption("");
          }}
          onSend={(edited) => void confirmSendPhoto(edited)}
          onNotify={(message) => showToast(message, { variant: "subtle" })}
        />
      ) : null}</MotionPresence>

      {/* ONE overlay for the whole screen, mounted once. `pointerEvents="none"`
          and rendering nothing between effects, so an idle chat carries no layer
          above the list. Triggers arrive through `playScreenEffectForMessage`, a
          module function — a realtime message fires an effect without
          re-rendering a single bubble. */}
      <ScreenEffectOverlay />

      <LazyPhotoViewer
        uri={photoViewer?.uri ?? null}
        caption={photoViewer?.caption}
        onClose={() => { releaseClaimedFile(photoViewer?.uri); setPhotoViewer(null); }}
      />

      {/* The duration pick — the web chat's pin dialog, same four choices in
          the same order. */}
      <Sheet visible={Boolean(pinDurationFor)} onClose={() => setPinDurationFor(null)} title="Pin for how long?">
        {pinDurationFor ? (
          <View style={borderlessPopupStyle({ paddingBottom: 10 })}>
            <Text style={styles.pinPreview} numberOfLines={2}>
              {messagePreview(pinDurationFor)}
            </Text>
            {PIN_DURATIONS.map((duration) => (
              <SheetRow
                key={duration.label}
                icon="time-outline"
                label={duration.label}
                onPress={() => confirmPin(pinDurationFor, duration.hours)}
              />
            ))}
          </View>
        ) : null}
      </Sheet>

      {/* Delete for everyone — the web chat's exact wording and the same
          authorized route, which also reaps unopened view-once media. Only
          the sender ever sees this option (the route enforces the same). */}
      <ConfirmSheet
        visible={Boolean(deleteTarget)}
        title="Delete message?"
        message="This will be removed for everyone."
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          const target = deleteTarget;
          setDeleteTarget(null);
          if (!target || !session?.access_token || !userId) return;

          if (!removals.begin(target.id, messagesRef.current)) return;
          setMessages(current => current.filter(message => message.id !== target.id));
          const base = apiUrl();
          void withOperationDeadline(signal => fetch(`${base}/api/chat/delete-message`, {
            signal,
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
            body: JSON.stringify({ messageId: target.id }),
          })).then(res => {
            if (!res.ok && res.status !== 404) throw new Error("delete failed");
            removals.confirm(target.id);
            void removeTranscriptMessages(userId, conversationId, [target.id]);
          }).catch(() => {
            if (!mountedRef.current || activeConversationRef.current !== conversationId) return;
            setMessages(removals.reject(target.id));
            showToast("Couldn't delete that message. It has been restored.", { variant: "error" });
          });
        }}
        onCancel={() => setDeleteTarget(null)}
      />

      {/* Delete for me — device-local tombstone (no server column exists for
          a per-user hide; lib/dms.ts documents the scope). Any message can
          carry this option, theirs included. */}
      <ConfirmSheet
        visible={Boolean(deleteForMeTarget)}
        title="Delete for me?"
        message="Only you lose this message — it stays in their chat."
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          const target = deleteForMeTarget;
          setDeleteForMeTarget(null);
          if (!target || !userId) return;
          setHiddenIds(current => new Set(current).add(target.id));
          void hideMessageForMe(userId, target.id).catch(() => {
            if (!mountedRef.current || activeConversationRef.current !== conversationId) return;
            setHiddenIds(current => { const next = new Set(current); next.delete(target.id); return next; });
            showToast("Couldn't save that change. The message has been restored.", { variant: "error" });
          });
        }}
        onCancel={() => setDeleteForMeTarget(null)}
      />

      {/* The send celebration, mounted outside the composer so an input
          clear never takes it down mid-flight (the web mounts it the same
          way, for the same reason). */}
      <LazyPaperPlaneFlight flightId={flightId} origin={flightOrigin} />
    </View>
    </ChatEmojiContext.Provider>
    </ChatMediaScopeContext.Provider>
  );
}

/* ---------------------------------------------------------------------------
 * More pieces: the emoji sheet and the bubbles
 * ------------------------------------------------------------------------ */

/**
 * The emoji panel's container — the web MediaPicker's in-flow row. The web
 * animates max-height with a spring (stiffness 480, damping 42, mass 0.7)
 * against a panel of `min(46vh, 340px)`; here the outer frame springs
 * between 0 and the same target while the inner pane keeps the panel at a
 * constant height, so the grid is revealed, not squished. The picker is not
 * prewarmed after the chat settles and stays mounted through closing so its
 * tab/search state and recents survive, and the animation can finish.
 */
function EmojiPanelSheet({ visible, children }: { visible: boolean; children: ReactNode }) {
  /* The open picker owns the lower screen: an edge swipe must not pop the
     conversation out from under it (lib/swipeBackGate.ts). */
  useSwipeBackBlock(visible);
  const styles = useStyles(makeStyles);
  const { height: windowHeight } = useWindowDimensions();
  /* Web: `height: min(46vh, 340px)`. */
  const target = Math.min(windowHeight * 0.46, 340);
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.value = withSpring(visible ? 1 : 0, MOTION.spatial.default);
  
return () => { cancelAnimation(progress); };
}, [visible, progress]);

  const style = useAnimatedStyle(() => ({
    height: Math.max(0, Math.min(1, progress.value)) * target,
    opacity: Math.max(0, Math.min(1, progress.value)),
  }));

  return (
    <Animated.View pointerEvents={visible ? "auto" : "none"} accessibilityElementsHidden={!visible} importantForAccessibility={visible ? "auto" : "no-hide-descendants"} style={[styles.emojiSheet, style]}>
      <View style={[styles.emojiSheetInner, { height: target }]}>{children}</View>
    </Animated.View>
  );
}

/* ---------------------------------------------------------------------------
 * Bubbles
 * ------------------------------------------------------------------------ */

/**
 * One message.
 *
 * Mine right-aligned on the gradient, theirs left on glass — direction is the
 * fastest thing to read in a column of text, and the gradient is what keeps
 * the brand present in a screen that is otherwise two columns of paragraphs.
 *
 * A view-once file that has not been opened is a compressed, labelled row
 * rather than an empty box, so "there is something hidden here" is legible from
 * the shape of the column alone.
 */
/** A stable empty map, so the memo below is not defeated by a fresh `{}`. */
const EMPTY_REACTIONS: ReactionChip[] = [];

/**
 * ONE TRANSCRIPT ROW, MEMOIZED.
 *
 * It takes only thread data and stable callbacks. Every handler it passes down
 * to `MessageBubble` is built inside this component from `item` and those
 * props, so none of them is a new function on a parent render — which is what
 * lets `React.memo` actually skip a row when only the composer's text changed.
 */
/* ---------------------------------------------------------------------------
   THE COMPOSER'S TEXT LIVES OUTSIDE REACT STATE.
   ---------------------------------------------------------------------------
   `draft` used to be `useState` on this screen — which is 3,700 lines and ~150
   hooks — so every single keystroke re-rendered all of it: the header, the pin
   bar, the banners, the transcript element and the composer. The transcript row
   itself is memoised, so the rows were cheap, but the list element and the whole
   screen around it were rebuilt per character, and that work lands *before* the
   character is on screen. That is what "typing feels heavy" was.

   A one-value store plus `useSyncExternalStore` gives the text to the one
   component that draws it (`ComposerRow`, below) and keeps the screen out of the
   keystroke path entirely. The screen still reads the text through the same
   `draftRef` it always used for send/emoji/photo logic, so nothing about those
   paths changed.
--------------------------------------------------------------------------- */
type DraftStore = {
  get: () => string;
  set: (next: string) => void;
  subscribe: (listener: () => void) => () => void;
};

/** `mirror` receives every accepted write. The screen passes a callback that
 *  copies the value into its own `draftRef` — the one place the send, emoji and
 *  photo-caption paths read from — so the store and that ref cannot drift. */
function createDraftStore(mirror?: (value: string) => void): DraftStore {
  let value = "";
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next) => {
      if (next === value) return;
      value = next;
      mirror?.(next);
      for (const listener of [...listeners]) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/**
 * The composer row: emoji toggle, photo, input, send/mic.
 *
 * It subscribes to the draft store itself, so a keystroke re-renders this row
 * and nothing else in the screen. Everything it needs is a stable prop or a
 * module import, so React's memo comparison holds between renders.
 */
type ComposerImagePaste = { target?: string; uri?: string; width?: number; height?: number; error?: boolean };
const ComposerRow = memo(function ComposerRow({
  replyPreview,
  composerInputRef,
  store,
  conversationId,
  userId,
  emojiOpen,
  onToggleEmoji,
  onInputFocus,
  photoButtonRef,
  sendButtonRef,
  onSendPhoto,
  onPasteImage,
  onCapturePhoto,
  onSend,
  onStartRecording,
  bubbleColors,
}: {
  replyPreview?: ReactNode;
  composerInputRef?: RefObject<TextInput | null>;
  store: DraftStore;
  conversationId?: string;
  userId: string | null;
  emojiOpen: boolean;
  onToggleEmoji: () => void;
  onInputFocus: () => void;
  photoButtonRef: RefObject<View | null>;
  sendButtonRef: RefObject<View | null>;
  onSendPhoto: () => void;
  onPasteImage: (image: ComposerImagePaste) => void;
  onCapturePhoto: () => void;
  onSend: () => void;
  onStartRecording: () => void;
  bubbleColors: [string, string];
}) {
  const styles = useStyles(makeStyles);
  const draft = useSyncExternalStore(store.subscribe, store.get, store.get);
  const localInputRef = useRef<TextInput>(null);
  const inputRef = composerInputRef ?? localInputRef;
  const pasteHandler = useRef(onPasteImage); pasteHandler.current = onPasteImage;
  useFocusEffect(useCallback(() => {
    const emitter = Platform.OS === "ios" && NativeModules.WhisperTypingCaret
      ? new NativeEventEmitter(NativeModules.WhisperTypingCaret) : DeviceEventEmitter;
    NativeModules.WhisperComposerPaste?.start?.();
    const subscription = emitter.addListener("WhisperComposerImagePaste", (image: ComposerImagePaste) => {
      if (image.target !== "whisper-dm-composer") return;
      if (inputRef.current?.isFocused()) pasteHandler.current(image);
      else if (image.uri?.startsWith("file:") && /\/whisper-paste-[^/]+$/.test(image.uri)) void FileSystem.deleteAsync(image.uri, { idempotent: true }).catch(() => {});
    });
    return () => { subscription.remove(); NativeModules.WhisperComposerPaste?.stop?.(); };
  }, []));


  /* Announce typing. The web's cadence, kept: a burst sends "typing" once and
     falls silent 1.4s after the last keystroke; an empty composer retracts
     immediately. Driven by the store's subscription rather than by a render. */
  useEffect(() => {
    if (!userId || !conversationId) return undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const announce = () => {
      if (!isOnline()) {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        return;
      }
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (!store.get().trim()) {
        void typingManager.setTyping(conversationId, userId, false).catch(() => {});
        return;
      }
      void typingManager.setTyping(conversationId, userId, true).catch(() => {});
      timer = setTimeout(() => {
        timer = null;
        void typingManager.setTyping(conversationId, userId, false).catch(() => {});
      }, 1400);
    };
    announce();
    const unsubscribe = store.subscribe(announce);
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, [conversationId, store, userId]);

  return (
    <View style={styles.composerRow}>
      {/* THE TYPING BOX IS THE SAME MATERIAL AS THE AUTH FIELDS.
          A 16px rectangle over a REAL blur of what is behind it (the thread),
          not a painted wash — the web composer is `.chat-field` with
          `backdrop-filter`, and this is its native twin. `expo-blur` ignores
          `borderRadius` on Android (see the received-bubble note below), so the
          rectangle clips a square BlurView instead of asking the blur surface
          itself to be round. */}
      <View style={styles.composerField}>
        <BlurView
          intensity={COMPOSER_BLUR_INTENSITY}
          tint={GLASS.tint}
          blurMethod={BLUR_METHOD}
          blurReductionFactor={BLUR_REDUCTION}
          style={StyleSheet.absoluteFill}
        />
        <View pointerEvents="none" style={styles.composerFieldHighlight} />
        {replyPreview}
        <View style={styles.composerInputRow}>
      <Pressable
        onPress={onToggleEmoji}
        style={styles.composerIcon}
        accessibilityLabel={emojiOpen ? "Close emoji panel" : "Open emoji panel"}
        accessibilityState={{ expanded: emojiOpen }}
      >
        <Ionicons
          name={emojiOpen ? "close" : "happy-outline"}
          size={21}
          color={emojiOpen ? COLORS.purple : COLORS.muted}
        />
      </Pressable>

      <SparkTextInput
        ref={inputRef}
        nativeID="whisper-dm-composer"
        value={draft}
        onChangeText={(value) => store.set(value)}
        /* Tapping the input hands the space back to the OS keyboard — the same
           swap the web chat's onFocus does. */
        onFocus={onInputFocus}
        placeholder="Message…"
        placeholderTextColor={COLORS.subtle}
        multiline
        keyboardAppearance={"dark"}
        style={styles.input}
      />
      <Pressable
        ref={photoButtonRef}
        onPress={onSendPhoto}
        onLongPress={onCapturePhoto}
        style={styles.composerIcon}
        accessibilityLabel="Send a photo — included with Premium and Gold, 10 coins on Free"
        accessibilityHint="Long press to take a photo with the camera"
      >
        <Ionicons name="attach-outline" size={21} color={COLORS.muted} />
      </Pressable>

      <Pressable onPress={onCapturePhoto} style={styles.composerIcon} accessibilityRole="button" accessibilityLabel="Take a photo" hitSlop={4}>
        <Ionicons name="camera-outline" size={21} color={COLORS.muted} />
      </Pressable>
        </View>
      </View>

      {draft.trim().length > 0 ? (
        <Pressable ref={sendButtonRef} onPress={onSend} accessibilityLabel="Send message">
          <LinearGradient
            colors={GRADIENT_COLORS}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.sendButton}
          >
            <Ionicons name="arrow-up" size={21} color={COLORS.brandInk} />
          </LinearGradient>
        </Pressable>
      ) : (
        <Pressable
          onPress={onStartRecording}
          style={styles.micButton}
          accessibilityRole="button"
          accessibilityHint="Tap to start recording; use the panel to stop, review, or send the voice note."
          accessibilityLabel="Start a free voice note"
        >
          <LinearGradient
            colors={GRADIENT_COLORS}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[StyleSheet.absoluteFill, { borderRadius: 24 }]}
          />
          <Ionicons name="mic" size={20} color={COLORS.brandInk} />
        </Pressable>
      )}
    </View>
  );
});

/** Bare header controls match the web, while the avatar/name remains the
 * profile entry. Hit boxes are stable; no route tree is mounted by the button. */
function ChatHeaderAction({ icon, onPress, disabled, color, accessibilityLabel, size = 40 }: { icon: keyof typeof Ionicons.glyphMap; onPress?: () => void; disabled?: boolean; color?: string; accessibilityLabel?: string; size?: number }) {
  return <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ disabled: Boolean(disabled) }} hitSlop={4} style={({ pressed }) => ({ width: size, height: size, alignItems: "center", justifyContent: "center", opacity: disabled ? .45 : pressed ? .6 : 1 })}><Ionicons name={icon} size={22} color={color ?? COLORS.muted} /></Pressable>;
}

const TranscriptRow = memo(function TranscriptRow({
  active,
  motionReadyAt,
  item,
  position = "single",
  userId,
  isFriend,
  startVoiceCall,
  callBackRestriction,
  claimedPhotoUri,
  claimedAudioUri,
  audioConsumed,
  claiming,
  pinned,
  reactions,
  replyPreview,
  onJumpToMessage,
  bubbleStyleId,
  searchActive,
  onOpenMenu,
  onClaim,
  onOpenPhoto,
  onAudioConsumed,
  onReply,
  onRetrySend,
}: {
  active: boolean;
  motionReadyAt: number;
  item: Row;
  /** Where the message sits in its sender's run — gap + corner treatment. */
  position?: BubblePosition;
  userId: string | null;
  isFriend: boolean;
  startVoiceCall: () => void;
  /** The seven-day rule's sentence while calls are locked, or null when open. */
  callBackRestriction: string | null;
  claimedPhotoUri?: string;
  claimedAudioUri?: string;
  audioConsumed: boolean;
  claiming: boolean;
  pinned: boolean;
  /** One chip per unique emoji; `mine` marks the viewer's own reaction. */
  reactions: ReactionChip[];
  replyPreview: string | null;
  onJumpToMessage?: (id: string) => void;
  bubbleStyleId: string;
  searchActive: boolean;
  onOpenMenu: (messageId: string, node: View | null, premeasured?: MenuAnchor | null) => void;
  onClaim: (message: DirectMessage) => void;
  onOpenPhoto: (uri: string, caption: string) => void;
  onAudioConsumed: (id: string) => void;
  onReply: (message: DirectMessage) => void;
  /** Puts a refused queued message back in the queue — only for `pending-` ids. */
  onRetrySend: (clientId: string) => void;
}) {
  const styles = useStyles(makeStyles);
  const nodeRef = useRef<View | null>(null);
  /* The row's frame, measured the instant the finger lands on the bubble. It is
     a ref and never state: a press that turns into a scroll costs one native
     measurement call and NO render, and by the time the 200 ms hold completes
     the rect is already in hand, which is what lets the menu open on the press
     turn instead of one measurement callback later. */
  const pressAnchorRef = useRef<MenuAnchor | null>(null);
  const measureForMenu = useCallback(() => {
    /* TOUCH-DOWN IS THE WARM-UP MOMENT. The hold lasts ≥200 ms; spend it
       fetching the reaction strip's ten loops into expo-image's disk cache so
       the menu's own frame plays them from disk instead of waiting on the
       network — the delay and the glitch on a cold cache both live there. */
    prefetchReactionEmojisLazy();
    measureTranscriptRow(nodeRef.current, (anchor) => {
      pressAnchorRef.current = anchor;
    });
  }, []);
  /* THE PRESSED ROW IS TOLD, NOT THE LIST. Every row subscribes, but only the
     one the menu is up for reads a different value — everyone else's snapshot
     stays `false`, so React bails out and they never repaint. This is what
     makes the popup appear on the frame the hold is recognised. */
  const menuOpen = useSyncExternalStore(
    subscribeMenuFocus,
    () => isMenuFocused(item.kind === "message" ? item.message.id : null),
    () => false
  );

  /* Item-bound handlers with stable identity, so the memoized MessageBubble
     can bail out when this row re-renders for a reason the bubble does not
     read (menu ghosting, search highlight, call-gate state). Inline arrows
     here minted a new handler set on every row render and defeated it. */
  const rowMessage = item.kind === "message" ? item.message : null;
  const handleClaim = useCallback(() => { if (rowMessage) onClaim(rowMessage); }, [onClaim, rowMessage]);
  const handleOpenPhoto = useCallback(
    (uri: string) => { if (rowMessage) onOpenPhoto(uri, rowMessage.content ?? ""); },
    [onOpenPhoto, rowMessage]
  );
  const handleAudioConsumed = useCallback(
    () => { if (rowMessage) onAudioConsumed(rowMessage.id); },
    [onAudioConsumed, rowMessage]
  );
  const handleReply = useCallback(() => { if (rowMessage) onReply(rowMessage); }, [onReply, rowMessage]);
  const handleRetrySend = useCallback(() => {
    if (rowMessage) onRetrySend(rowMessage.id.slice("pending-".length));
  }, [onRetrySend, rowMessage]);
  const handleLongPress = useCallback(() => {
    if (!rowMessage) return;
    vibrate("longPress");
    onOpenMenu(rowMessage.id, nodeRef.current, pressAnchorRef.current);
  }, [onOpenMenu, rowMessage]);

  if (item.kind === "divider") return <DayDivider label={item.label} />;
  if (item.kind === "unread") return <UnreadDivider count={item.count} />;
  if (item.kind === "call" && "call" in item) {
    const view = describeCallEntry(item.call, userId ?? "");
    return (
      <CallLogRow
        view={view}
        entry={item.call}
        time={clockTime(item.call.started_at)}
        showCallBack={canCallBack(item.call, userId ?? "", isFriend)}
        callBackRestriction={callBackRestriction}
        onCallBack={startVoiceCall}
      />
    );
  }

  const message = item.message;
  const mine = message.sender_id === userId;
  /* The purchased style colours only the SENDER's own bubbles - the other
     person bought theirs, not this one. */
  const bubbleColors = mine ? bubbleStyleForTheme(bubbleStyleId, GLASS.paletteId).colors : undefined;

  return (
    <>
      <MessageArrival id={`${message.conversation_id}:${message.client_id ?? message.id}`} createdAt={message.created_at} readyAt={motionReadyAt} active={active}>
      <View
        collapsable={false}
        /* The menu shows a sharp clone above the blur; the real row goes
           transparent while it's up so the two never stack. */
        style={menuOpen ? styles.menuGhost : undefined}
      >
        <View style={searchActive ? styles.searchFocused : undefined}>
          <MessageBubble
            message={message}
            mine={mine}
            position={position}
            claimedPhotoUri={claimedPhotoUri}
            claimedAudioUri={claimedAudioUri}
            audioConsumed={audioConsumed}
            claiming={claiming}
            pinned={pinned}
            reactions={reactions}
            replyPreview={replyPreview}
            onJumpToMessage={onJumpToMessage}
            bubbleColors={bubbleColors}
            onClaim={handleClaim}
            onOpenPhoto={handleOpenPhoto}
            onAudioConsumed={handleAudioConsumed}
            onReply={handleReply}
            onRetrySend={message.id.startsWith("pending-") ? handleRetrySend : undefined}
            onLongPress={handleLongPress}
            measurementRef={nodeRef}
            onHoldBegin={measureForMenu}
          />
        </View>
      </View>
      </MessageArrival>
    </>
  );
});

const MessageBubble = memo(function MessageBubble({
  message,
  mine,
  position = "single",
  claimedPhotoUri,
  claimedAudioUri,
  audioConsumed,
  claiming,
  pinned,
  reactions,
  replyPreview,
  onJumpToMessage,
  bubbleColors,
  onClaim,
  onOpenPhoto,
  onAudioConsumed,
  onLongPress,
  onHoldBegin,
  onReply,
  onRetrySend,
  presentational = false,
  measurementRef, previewWidth,
}: {
  message: DirectMessage;
  mine: boolean;
  /** Position in the sender's run: drives the vertical gap and the corners. */
  position?: BubblePosition;
  claimedPhotoUri?: string;
  claimedAudioUri?: string;
  audioConsumed: boolean;
  claiming: boolean;
  pinned: boolean;
  /** One chip per unique emoji; `mine` marks the viewer's own reaction. */
  reactions: ReactionChip[];
  replyPreview?: string | null;
  onJumpToMessage?: (id: string) => void;
  bubbleColors?: [string, string];
  onClaim: () => void;
  onOpenPhoto: (uri: string) => void;
  onAudioConsumed: () => void;
  onLongPress: () => void;
  /** Fired when the finger lands, before the hold threshold — the row measures
   *  itself here so the menu has a rect the moment the hold completes. */
  onHoldBegin?: () => void;
  onReply?: () => void;
  /** Present only on a refused queued row; absent everywhere else. */
  onRetrySend?: () => void;
  /**
   * The sharp clone the long-press menu floats over its scrim. It must LOOK
   * identical and cost nothing: no Pan/LongPress graph is attached, the swipe
   * affordance is not mounted, and nothing it contains can be tapped. The
   * handlers are still accepted so the caller can pass the same ones it passes
   * the real row without branching.
   */
  presentational?: boolean;
  measurementRef?: React.Ref<View>;
  previewWidth?: number;
}) {
  const styles = useStyles(makeStyles);
  /* A NUMERIC cap, not a percentage: Android's measure pass hands children the
     parent's available width, and a percentage maxWidth on an auto-width row
     can arrive unresolved in that pass - a finite dp cap guarantees every Text
     inside the bubble (quote included) measures against a real width, so its
     wrapped height is never missing from the laid-out bubble. */
  const { width: windowWidth } = useWindowDimensions();
  const bubbleCap = Math.min(560, Math.max(1, Math.round((windowWidth - 24) * BUBBLE_MAX_WIDTH_FRACTION)));
  /* Small-DPI phones (narrow dp widths) get proportionally smaller media so a
     photo or sticker never clutters the column; every other phone is 1. */
  const emojiCount = messageEmojiCount(message);
  const bareEmoji = emojiCount === 1;
  const bubblePaint = useMemo(() => readableBubble(bubbleColors ?? [GRADIENT_COLORS[0], GRADIENT_COLORS[1]], CHAT.canvas), [bubbleColors, styles]);
  const hasVoice = Boolean(message.audio_path) || Boolean(message.audio_viewed_at);
  const mediaOwner = currentMediaOwner();
  const [savedVoice, setSavedVoice] = useState<{ owner: string; id: string; uri: string } | null>(null);
  const reusableVoice = hasVoice && !message.is_view_once && !message.audio_viewed_at;
  useEffect(() => {
    if (presentational || !mediaOwner || !reusableVoice || claimedAudioUri) return;
    let alive = true;
    void localMedia(mediaOwner, `voice:${message.id}`).then(uri => { if (alive && uri) setSavedVoice({ owner: mediaOwner, id: message.id, uri }); }).catch(() => {});
    return () => { alive = false; };
  }, [mediaOwner, message.id, reusableVoice, claimedAudioUri, presentational]);
  const localVoiceUri = savedVoice?.owner === mediaOwner && savedVoice.id === message.id ? savedVoice.uri : undefined;
  const isSendingVoice = message.media_kind === "sending-voice";
  const sendingPhoto = message.media_kind === "sending-view-once" ? message.media_url ?? undefined : undefined;
  const hasPhoto = Boolean(message.image_path) || Boolean(message.image_viewed_at) || Boolean(sendingPhoto);
  const isSticker = message.media_kind === "sticker" || message.media_kind === "gif";
  const viewed = Boolean(message.image_viewed_at || message.audio_viewed_at);
  const isSending = message.id.startsWith("sending-");
  const pending = isSending || message.id.startsWith("pending-");
  /* A refused queued message. It is NOT pending any more: it is waiting for a
     decision, and the clock glyph would claim it still might go on its own. */
  const sendFailed = pending && message.send_state === "failed";
  const viewOncePhoto = Boolean(message.is_view_once || message.image_viewed_at);
  const onceFrame = (hasPhoto && viewOncePhoto) || (hasVoice && Boolean(message.is_view_once || message.audio_viewed_at));

  const lastingPhoto = !message.is_view_once && !isSticker ? (message.media_url ?? undefined) : undefined;
  const showPhoto = message.is_view_once ? undefined : lastingPhoto ?? (viewed ? undefined : claimedPhotoUri);
  /* A quoted reply keeps the sender's side, exactly like WhatsApp: the quote
     is an ordinary child of a content-width bubble capped at `bubbleCap`. The
     old column-width stretch "fix" for the Android crop put sent quotes on the
     partner's side at full width; the finite numeric cap is what actually
     gives the quote a real measure width, so alignment and cropping are now
     solved by different tools instead of one wrong one. */
  const hasQuote = Boolean(replyPreview && message.reply_to_id);

  /* THE METADATA LIVES WITH ITS MESSAGE. The screenshot audit's loudest
     tell against the WhatsApp reference: timestamps and ticks rendered
     OUTSIDE the bubble, floating on the wallpaper (and, for stickers, naked
     on it). Text/voice/quote bubbles carry the meta row inside their own
     padding; a bare photo wears a scrim chip on its corner; a bare sticker
     — which has no bubble at all — gets a scrim chip beneath it, so a time
     is never unreadable against the doodle wallpaper. */
  const metaContent = (onScrim: boolean) => (
    <>
      {pinned ? <Ionicons name="pin" size={10} color={COLORS.warning} /> : null}
      <Text style={[styles.meta, { color: onScrim ? "#F7FBFF" : mine && bubblePaint.ink === "#FFFFFF" ? "rgba(247,251,255,0.92)" : CHAT.meta }]}>
        {message.edited_at ? "Edited\u00a0·\u00a0" : ""}{clockTime(message.created_at).replace(/\s/g, "\u00a0")}
      </Text>
      {/* ONE TICK, TWO TICKS, OR A CLOCK.
          A queued row carries a clock — the same glyph WhatsApp uses — so
          "not sent yet" is never mistaken for "delivered": a tick means the
          server took it. An optimistic row that the server has actually
          accepted (the realtime echo can arrive before the optimistic row is
          retired) shows its ticks immediately.
          The tick ink is not the bubble's own hue: near-white (or indigo, on
          a light fill) clears every purchased colour, and the read pair is a
          warm mark so it stays distinct without disappearing into violet,
          blue, ember or mint. The shadow is the hairline that keeps a 13px
          tick readable on the lighter stop of the ramp. */}
      {mine && !pending ? (
        <Ionicons
          name={message.read_at ? "checkmark-done" : message.delivered_at ? "checkmark-done" : "checkmark"}
          size={13}
          color={message.read_at ? (bubblePaint.ink === "#FFFFFF" || onScrim ? "#FDE68A" : "#7C2D12") : (bubblePaint.ink === "#FFFFFF" || onScrim ? "#F7FBFF" : "#1E1B4B")}
          style={{
            textShadowColor: bubblePaint.ink === "#FFFFFF" || onScrim ? "rgba(0,0,0,0.9)" : "rgba(255,255,255,0.95)",
            textShadowOffset: { width: 0, height: 0 },
            textShadowRadius: 1.5,
          }}
        />
      ) : null}
      {sendFailed ? (
        <>
          <Ionicons name="alert-circle" size={12} color={onScrim ? COLORS.danger : COLORS.danger} />
          <Text style={[styles.meta, styles.metaFailed]}>Not sent</Text>
          {onRetrySend ? (
            <Pressable
              onPress={onRetrySend}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Retry sending this message"
            >
              <Text style={styles.metaRetry}>Retry</Text>
            </Pressable>
          ) : null}
        </>
      ) : pending ? (
        <>
          <Ionicons name="time-outline" size={11} accessibilityLabel="Waiting to send" color={onScrim ? "#FFFFFF" : bubblePaint.ink} />
        </>
      ) : null}
    </>
  );
  const photoVisible =
    Boolean(showPhoto) && !message.is_view_once;
  const metaPlacement: "overlay" | "chip" | "inside" =
    photoVisible && !message.content && !hasVoice
      ? "overlay"
      : bareEmoji || (isSticker && !message.content)
        ? "chip"
        : "inside";
  // Keep the receipt independent of text wrapping, anchored inside the bubble.
  const inlineTextMeta = false; // Receipts stay in the bottom-right footer for every text length.
  const compactMedia = !hasQuote && !message.content && ((hasPhoto && !photoVisible) || (hasVoice && (message.is_view_once || message.audio_viewed_at)));
  const metaInside =
    metaPlacement === "inside" && !inlineTextMeta ? (
      <View style={styles.metaInline}>{metaContent(false)}</View>
    ) : metaPlacement === "chip" ? (
      <View style={[styles.metaChip, mine && styles.metaChipMine]}>{metaContent(true)}</View>
    ) : null;
  const metaOverlay =
    metaPlacement === "overlay" ? (
      <View style={styles.metaOverlay}>{metaContent(true)}</View>
    ) : null;

  const body = (
    <BubbleBody
      message={message}
      mine={mine}
      hasPhoto={hasPhoto}
      hasVoice={hasVoice}
      isSticker={isSticker}
      viewed={viewed}
      claiming={claiming}
      photoUri={showPhoto}
      photoPersistent={Boolean(showPhoto && showPhoto === lastingPhoto && !viewed)}
      audioUri={isSendingVoice ? message.media_url ?? undefined : claimedAudioUri ?? localVoiceUri}
      audioAutoplay={Boolean(claimedAudioUri) && !presentational}
      audioConsumed={audioConsumed}
      viewOnce={!isSendingVoice && (hasVoice ? Boolean(message.is_view_once || message.audio_viewed_at) : viewOncePhoto)}
      replyPreview={replyPreview}
      emojiCount={emojiCount}
      animateEmoji={!presentational}
      foreground={mine ? bubblePaint.ink : COLORS.text}
      controlColor={mine ? bubblePaint.colors[0] : CHAT.bubbleIn}
      inlineMeta={inlineTextMeta ? metaContent(false) : undefined}
            onJumpToMessage={onJumpToMessage}
      metaOverlay={metaOverlay}
      onClaim={onClaim}
      onOpenPhoto={onOpenPhoto}
      onAudioConsumed={onAudioConsumed}
    />
  );

  const bubbleContents = compactMedia ? (
    <View style={styles.compactMediaLine}><View style={{ flexShrink: 1 }}>{body}</View>{metaInside}</View>
  ) : <>{body}{metaInside}</>;

  const reactionChips = reactions;
  /* At most three pills on the bubble; the rest becomes a "+N" person count.
     See summarizeReactionChips for why the viewer's own reaction is never
     folded away. */
  const reactionSummary = summarizeReactionChips(reactionChips, REACTION_CHIPS_VISIBLE);

  // Swipe to reply — web uses framer-motion drag x threshold 80
  const translateX = useSharedValue(0);
  const iconOpacity = useSharedValue(0);
  const iconScale = useSharedValue(0.6);

  const pan = Gesture.Pan()
    .activeOffsetX([-12, 12])
    .failOffsetY([-18, 18])
    .onUpdate((e) => {
      if (mine) {
        if (e.translationX < 0) {
          const clamped = Math.max(e.translationX, -90);
          translateX.value = clamped;
          iconOpacity.value = Math.min(Math.abs(clamped) / 60, 1);
          iconScale.value = 0.6 + Math.min(Math.abs(clamped) / 60, 1) * 0.4;
        }
      } else {
        if (e.translationX > 0) {
          const clamped = Math.min(e.translationX, 90);
          translateX.value = clamped;
          iconOpacity.value = Math.min(clamped / 60, 1);
          iconScale.value = 0.6 + Math.min(clamped / 60, 1) * 0.4;
        }
      }
    })
    .onEnd((e) => {
      const shouldReply = mine ? e.translationX < -70 : e.translationX > 70;
      if (shouldReply && onReply) {
        runOnJS(vibrate)("threshold");
        runOnJS(onReply)();
      }
    })
    .onFinalize(() => {
      /* Reset on cancellation too: a simultaneous long-press used to cancel
         the pan after it exposed the off-screen reply ring, leaving its border
         as a grey hairline at the viewport edge. */
      translateX.value = withSpring(0, MOTION.spatial.fast);
      iconOpacity.value = withTiming(0, MOTION_TIMING.default);
      iconScale.value = withSpring(0.6, MOTION.spatial.fast);
    });

  const longPress = Gesture.LongPress()
    /* 200 ms: long enough that a scroll or a swipe cannot trip it, short enough
       that the menu arrives while the finger is still pressing deliberately.
       The row has been measuring itself since touch-down, so at this threshold
       the popup is committed on the same turn as the haptic below. */
    .minDuration(200)
    /* Explicit travel budget: a finger that drifts more than 10pt is
       scrolling/swiping, not holding — do not let the platform default
       (which varies) decide when the menu fires mid-scroll. */
    .maxDistance(10)
    /* Measure on touch-down. `onBegin` runs as the finger lands, 200 ms before
       the hold is recognised, so the rect is ready and the menu never waits on
       a measurement callback. It writes to a ref, so a press that becomes a
       scroll costs no render. */
    .onBegin(() => {
      if (onHoldBegin) runOnJS(onHoldBegin)();
    })
    /* Open when the threshold is recognized, not on release: waiting for the
       finger to lift made the menu feel delayed by an entire gesture cycle. */
    .onStart(() => runOnJS(onLongPress)());

  /* A horizontal drag owns the reply gesture; a stationary hold owns the
     context menu. They must not run together or the swipe affordance can leak
     into the menu's first frame. */
  const composed = Gesture.Race(longPress, pan);

  const animatedRowStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  const animatedIconStyle = useAnimatedStyle(() => ({
    opacity: iconOpacity.value,
    /* The icon starts just beyond the viewport gutter; track the bubble's
       translation so the whole affordance slides into view during a real swipe. */
    transform: [{ translateX: translateX.value }, { scale: iconScale.value }],
  }));

  /* THE SWIPE AFFORDANCE AND THE GESTURE GRAPH ARE NOT FREE, and the clone in
     the menu has no use for either: it cannot be swiped, held or tapped. Both
     are therefore built only for the real row. (The hooks above still run for
     the clone — hook order is not negotiable — but nothing they describe is
     attached to a native gesture handler.) */
  const swipeReplyIcon = presentational ? null : (
    <Animated.View
      style={[
        styles.replySwipeIcon,
        mine ? styles.replySwipeIconMine : styles.replySwipeIconTheirs,
        animatedIconStyle,
      ]}
      pointerEvents="none"
    >
      <View style={styles.replySwipeCircle}>
        <Ionicons name="arrow-undo" size={16} color={COLORS.purple} />
      </View>
    </Animated.View>
  );

  const bubbleRow = (
    <Animated.View
      style={[
        styles.bubbleRow,
        mine && styles.bubbleRowMine,
        animatedRowStyle,
      ]}
    >
          {/* Reactions belong to the visual message. Keep the receipt chip
              after the reaction lane so stickers never anchor to the time. */}
          <View style={[styles.bubbleWrap, presentational && previewWidth != null && { width: previewWidth }, reactionSummary.total > 0 && styles.bubbleWithReactions]}>
            {bareEmoji || (isSticker && !message.content) ? (
              <View style={styles.stickerBare}>{body}</View>
            ) : mine ? (
              <LinearGradient
                colors={bubblePaint.colors}
                start={{ x: 0.5, y: 0 }}
                end={{ x: 0.5, y: 1 }}
                style={[styles.bubble, bubbleRadii(position, true), onceFrame && viewOnceCorners(true)]}
              >
                {bubbleContents}
              </LinearGradient>
            ) : (
              /* THE RECEIVED BUBBLE IS AN OPAQUE VIEW, NOT A BLURVIEW.
                 `expo-blur`'s BlurView ignores `borderRadius` on Android:
                 the renderer composes the blur layer as a square slab and
                 clips only its content, so every received bubble rendered as
                 a rectangle with square corners while the sender's gradient
                 bubble stayed rounded. The frosted glass was also the
                 reported "thick frosted" look; `CHAT.bubbleIn` is already an
                 opaque surface color. `lib/bubbleShape` keeps every incoming
                 corner fully rounded without changing outgoing geometry. The typing
                 indicator below follows the same rule. */
              <View
                style={[styles.bubble, styles.bubbleTheirs, bubbleRadii(position, false), onceFrame && viewOnceCorners(false)]}
              >
                {bubbleContents}
              </View>
            )}

            {metaPlacement === "chip" ? metaInside : null}
            {reactionSummary.total > 0 ? (
              /* Attach the compact badge to this bubble's lower edge. The
                 wallpaper-colored rim separates it from the message, and
                 reserved space keeps it clear of the following message. */
              <View
                pointerEvents="none"
                style={[styles.reactionRow, metaPlacement === "chip" && styles.reactionOnSticker, mine ? styles.reactionRowMine : styles.reactionRowTheirs]}
                accessibilityLabel={`${reactionSummary.total} ${reactionSummary.total === 1 ? "reaction" : "reactions"}`}
              >
                <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 3, maxWidth: bubbleCap }}>
                {reactionSummary.visible.map((chip) => (
                  <View key={chip.emoji} style={styles.reactionChip} accessible accessibilityLabel={`${chip.emoji} ${chip.count}${chip.mine ? ", including yours" : ""}`}>
                    <AnimatedEmojiMessage text={chip.emoji} messageKey={`reaction:${message.client_id ?? message.id}:${chip.emoji}:${chip.count}`} visibilityKey={message.id} glyphSize={16} glyphLineHeight={20} animate={!presentational} />
                    {chip.count > 1 ? <Text style={styles.reactionCount}>{chip.count}</Text> : null}
                  </View>
                ))}
                {reactionSummary.hiddenCount > 0 ? (
                  <Text
                    style={styles.reactionCount}
                    accessibilityLabel={`${reactionSummary.hiddenCount} more reactions: ${reactionSummary.hidden.map((chip) => `${chip.emoji} ${chip.count}`).join(", ")}`}
                  >
                    +{reactionSummary.hiddenCount}
                  </Text>
                ) : null}
                </View>
              </View>
            ) : null}
          </View>

    </Animated.View>
  );

  return (
    <View ref={measurementRef} collapsable={false}
      style={[
        styles.swipeOuter,
        presentational && { width: previewWidth, flexShrink: 0 },
        mine && styles.swipeOuterMine,
        /* One rhythm for the whole transcript: air where the speaker
           changes, 3dp inside a sender's run (lib/bubbleShape). */
        { maxWidth: presentational && previewWidth ? previewWidth : bubbleCap, marginBottom: presentational ? 0 : gapAbove(position) },
      ]}
    >
      {swipeReplyIcon}
      {presentational ? bubbleRow : <GestureDetector gesture={composed}>{bubbleRow}</GestureDetector>}
    </View>
  );
});

function BubbleBody({
  message,
  emojiCount = 0,
  animateEmoji = true,
  foreground,
  controlColor,
  inlineMeta,
  mine,
  hasPhoto,
  hasVoice,
  isSticker,
  viewed,
  claiming,
  photoUri,
  photoPersistent = false,
  audioUri,
  audioAutoplay = false,
  audioConsumed,
  viewOnce,
  replyPreview,
  onJumpToMessage,
  metaOverlay,
  onClaim,
  onOpenPhoto,
  onAudioConsumed,
}: {
  message: DirectMessage;
  emojiCount?: number;
  animateEmoji?: boolean;
  foreground?: string;
  controlColor?: string;
  inlineMeta?: ReactNode;
  mine: boolean;
  hasPhoto: boolean;
  hasVoice: boolean;
  isSticker: boolean;
  viewed: boolean;
  claiming: boolean;
  photoUri?: string;
  photoPersistent?: boolean;
  audioUri?: string;
  audioAutoplay?: boolean;
  audioConsumed: boolean;
  viewOnce: boolean;
  replyPreview?: string | null;
  onJumpToMessage?: (id: string) => void;
  /** Scrim chip with time+receipts, painted over a bare photo's corner. */
  metaOverlay?: ReactNode;
  onClaim: () => void;
  onOpenPhoto: (uri: string) => void;
  onAudioConsumed: () => void;
}) {
  const styles = useStyles(makeStyles);
  const mediaScale = useMediaScale();
  const mediaSize = (base: number) => Math.round(base * mediaScale);
  const accent = emojiCount === 1 ? COLORS.text : foreground ?? (mine ? "#FFFFFF" : COLORS.text);
  const photoOpened = Boolean(message.image_viewed_at);

  return (
    <>
      {replyPreview && message.reply_to_id ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Jump to original message" onPress={() => message.reply_to_id && onJumpToMessage?.(message.reply_to_id)} style={[styles.replyQuote, mine && emojiCount !== 1 && [styles.replyQuoteMine, { borderLeftColor: COLORS.purple, backgroundColor: accent === "#FFFFFF" ? "rgba(255,255,255,0.06)" : "rgba(109,63,224,0.07)" }]]}>
          <Text style={[styles.replyQuoteText, { color: accent }]} numberOfLines={2}>{replyPreview}</Text>
        </Pressable>
      ) : null}

      {hasPhoto && (
        photoUri && !message.is_view_once ? (
          <Pressable
            onPress={() => onOpenPhoto(photoUri)}
            style={[styles.photoBubble, { width: mediaSize(220), height: mediaSize(220) }]}
            accessibilityLabel="Open photo"
          >
            <FadingPhoto uri={photoUri} persistent={photoPersistent} />
            {metaOverlay}
          </Pressable>
        ) : (
          <Pressable
            onPress={onClaim}
            disabled={mine || photoOpened || claiming || message.id.startsWith("sending-")}
            style={[styles.oncePill, mine && styles.oncePillMine]}
            accessibilityLabel={photoOpened ? "Opened photo" : "View once photo"}
          >
            <ViewOnceContent kind="photo" color={accent} opened={photoOpened} loading={claiming} sending={message.id.startsWith("sending-")} />
          </Pressable>
        )
      )}

      {hasVoice && (
        <View style={styles.voiceWrap}>
          {audioUri ? (
            <VoiceNotePlayer
              messageId={message.id}
              uri={audioUri}
              autoPlay={audioAutoplay && animateEmoji && !message.id.startsWith("sending-")}
              durationMs={message.audio_duration_ms}
              peaks={message.audio_waveform}
              viewOnce={viewOnce}
              consumed={audioConsumed}
              onConsumed={onAudioConsumed}
              tone={mine ? "outgoing" : "incoming"}
              foreground={accent}
              controlColor={controlColor}
            />
          ) : !viewOnce ? (
            <Pressable onPress={onClaim} disabled={claiming} accessibilityRole="button" accessibilityLabel="Open voice note player">
              <VoiceNotePreview durationMs={message.audio_duration_ms} peaks={message.audio_waveform} foreground={accent} controlColor={controlColor} loading={claiming} />
            </Pressable>
          ) : (
            <Pressable
              onPress={onClaim}
              disabled={mine || viewed || audioConsumed || claiming}
              style={styles.mediaLocked}
              accessibilityLabel={viewed || audioConsumed ? "Voice message played once" : "Play voice message once"}
            >
              <ViewOnceContent kind="voice" color={accent} opened={viewed || audioConsumed} loading={claiming} />
            </Pressable>
          )}
        </View>
      )}

      {isSticker && message.media_url ? (
        (() => {
          const source = stickerSource(message.media_url);
          // Bundled sticker assets are already on-device. User-created or
          // remote stickers still wait for their own decode and placeholder.
          const remoteUri = source && typeof source === "object" && !Array.isArray(source) ? source.uri : undefined;
          return remoteUri ? (
            <LoadingImage
              uri={remoteUri}
              style={[styles.sticker, { width: mediaSize(132), height: mediaSize(132) }]}
              contentFit="contain"
              cachePolicy="memory-disk"
            />
          ) : source ? (
            <Image
              source={source}
              style={[styles.sticker, { width: mediaSize(132), height: mediaSize(132) }]}
              contentFit="contain"
            />
          ) : null;
        })()
      ) : null}

      {message.content ? emojiCount > 0 ? (
        /* Keyed by the id this row has had all along — the client id while a
           send is still being reconciled — so the realtime echo landing
           mid-burst swaps the row's database id without restarting,
           duplicating, or cancelling the animation. */
        <AnimatedEmojiMessage
          messageKey={message.client_id ?? message.id}
          visibilityKey={message.id}
          text={message.content}
          glyphSize={emojiCount === 1 ? 52 : 32}
          glyphLineHeight={emojiCount === 1 ? 72 : 44}
          color={accent}
          animate={animateEmoji}
        />
      ) : <><Text style={[styles.bubbleText, { color: accent }]}><LinkifiedText text={message.content} color={accent} />{inlineMeta ? <Text style={styles.inlineReceipt}>{"\u2002"}{inlineMeta}</Text> : null}</Text>{!message.is_view_once ? <WebsitePreview text={message.content} color={accent} /> : null}</> : null}
    </>
  );
}

/** Lasting photo messages use expo-image's disk cache so a thread opened on a
    train still shows them. Claimed view-once bytes deliberately stay in memory:
    a disk copy would outlive the one-time claim it belongs to. */
function FadingPhoto({ uri, persistent = false }: { uri: string; persistent?: boolean }) {
  const styles = useStyles(makeStyles);
  const opacity = useSharedValue(0);

  useEffect(() => {
    opacity.value = withTiming(1, { duration: 240, easing: Easing.out(Easing.cubic) });
  
return () => { cancelAnimation(opacity); };
}, [opacity]);

  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));

  return (
    <Animated.View style={[styles.photoWrap, style]}>
      {persistent ? (
        <LoadingImage uri={uri} style={styles.photo} contentFit="cover" cachePolicy="memory-disk" />
      ) : (
        <LoadingImage uri={uri} style={styles.photo} contentFit="cover" cachePolicy="memory" />
      )}
    </Animated.View>
  );
}

/**
 * A call-log entry in the timeline — the web chat's call card, word for word
 * and colour for colour.
 *
 * The card states four facts and invents none of them:
 *
 *   title     "Voice call" / "Video call", from the server's `call_type`.
 *   status    one word for how it ended (Missed, Declined, Cancelled…).
 *   duration  the CONNECTED interval only, as a sentence. A call that never
 *             connected has no number here, because it had no conversation.
 *   time      when it started, in the reader's own clock format.
 *
 * The body is pressable: it expands to the exact server timestamps (started,
 * answered, ended), so the compact line never has to be taken on trust. A
 * callback is offered only where the web's `canCallBack` says it can be, and
 * while the seven-day rule is closed the button carries the lock and the real
 * progress instead of dialling into a refusal.
 */
function CallLogRow({
  view,
  entry,
  time,
  showCallBack,
  callBackRestriction,
  onCallBack,
}: {
  view: ReturnType<typeof describeCallEntry>;
  entry: CallEntryInfo;
  time: string;
  showCallBack: boolean;
  /** The seven-day rule's sentence while calls are locked, or null when open. */
  callBackRestriction: string | null;
  onCallBack: () => void;
}) {
  const styles = useStyles(makeStyles);
  const [open, setOpen] = useState(false);
  const toneColor =
    view.tone === "danger" ? COLORS.danger : view.tone === "accent" ? COLORS.success : COLORS.subtle;
  const outgoing = view.direction === "outgoing";
  /* WhatsApp's card shape: the side of whoever placed the call, a glyph for
     the kind of call, the outcome, and the time. */
  const iconName: keyof typeof Ionicons.glyphMap =
    view.kind === "video" ? "videocam" : view.tone === "danger" && !outgoing ? "call" : "call-outline";
  const statusLine = [view.status, view.duration].filter(Boolean).join(" · ");
  const meta = [statusLine, time].filter(Boolean).join(" · ");

  return (
    <View style={[styles.callRow, outgoing ? styles.callRowOut : styles.callRowIn]}>
      <View style={styles.callCard}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${view.label}, ${meta}. ${open ? "Hide" : "Show"} call details`}
          accessibilityState={{ expanded: open }}
          onPress={() => {
            vibrate("tap");
            setOpen((value) => !value);
          }}
          style={styles.callMain}
        >
          <View style={[styles.callIconWrap, { backgroundColor: `${toneColor}1f` }]}>
            <Ionicons name={iconName} size={16} color={toneColor} />
            <View style={[styles.callDirection, { backgroundColor: CHAT.chrome }]}>
              <Ionicons
                name={outgoing ? "arrow-up" : "arrow-down"}
                size={8}
                color={toneColor}
                style={styles.callArrow}
              />
            </View>
          </View>
          <View style={styles.callText}>
            <Text style={styles.callLabel} numberOfLines={1}>
              {view.title}
            </Text>
            {statusLine ? (
              <Text style={[styles.callMeta, view.tone === "danger" ? { color: toneColor } : null]} numberOfLines={1}>
                {statusLine}
              </Text>
            ) : null}
            <Text style={styles.callTime} numberOfLines={1}>
              {time}
            </Text>
          </View>
        </Pressable>

        {showCallBack ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              callBackRestriction ? `Call back is locked. ${callBackRestriction}` : "Call back"
            }
            onPress={() => {
              vibrate("tap");
              onCallBack();
            }}
            hitSlop={6}
            style={[styles.callBackButton, callBackRestriction ? styles.callBackLocked : null]}
          >
            {!callBackRestriction ? <LinearGradient colors={GRADIENT_COLORS} style={[StyleSheet.absoluteFill, { borderRadius: 999 }]} /> : null}
            <Ionicons
              name={callBackRestriction ? "lock-closed" : "call"}
              size={13}
              color={callBackRestriction ? COLORS.subtle : COLORS.brandInk}
            />
            <Text style={[styles.callBack, { color: callBackRestriction ? COLORS.subtle : COLORS.brandInk }]}>
              Call back
            </Text>
          </Pressable>
        ) : <Pressable accessibilityRole="button" accessibilityLabel={open ? "Hide call details" : "Show call details"} accessibilityState={{ expanded: open }} onPress={() => setOpen(value => !value)} style={[styles.callBackButton, styles.callBackLocked]}><Text style={[styles.callBack, { color: COLORS.subtle }]}>Details</Text></Pressable>}
      </View>

      {open ? (
        <View style={styles.callDetails}>
          <CallDetailRow label="Direction" value={outgoing ? "Outgoing" : "Incoming"} />
          <CallDetailRow label="Type" value={view.title} />
          <CallDetailRow label="Outcome" value={view.status} />
          <CallDetailRow label="Started" value={longStamp(entry.started_at)} />
          {entry.answered_at ? <CallDetailRow label="Answered" value={longStamp(entry.answered_at)} /> : null}
          {entry.ended_at ? <CallDetailRow label="Ended" value={longStamp(entry.ended_at)} /> : null}
          <CallDetailRow
            label="Duration"
            value={view.duration ?? (view.connected ? "—" : "Not connected")}
          />
        </View>
      ) : null}
    </View>
  );
}

function CallDetailRow({ label, value }: { label: string; value: string }) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.callDetailRow}>
      <Text style={styles.callDetailLabel}>{label}</Text>
      <Text style={styles.callDetailValue}>
        {value}
      </Text>
    </View>
  );
}

/** The full server timestamp, for the details panel. */
function longStamp(iso: string | null | undefined): string {
  if (!iso) return "—";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "—";
  return at.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function UnreadDivider({ count }: { count: number }) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.unreadDivider} accessibilityRole="text">
      <Text style={styles.unreadDividerText}>
        {count} unread {count === 1 ? "message" : "messages"}
      </Text>
    </View>
  );
}

function DayDivider({ label }: { label: string }) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.divider}>
      <View style={styles.dividerLine} />
      <Text style={styles.dividerText}>{label}</Text>
      <View style={styles.dividerLine} />
    </View>
  );
}

function TypingBubble({ recording }: { recording: boolean }) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.typingRow}>
      {/* OPAQUE, LIKE EVERY OTHER BUBBLE ON THIS PAGE: expo-blur's BlurView
          ignores borderRadius on Android (square slab), and the frosted look
          was the reported complaint. Same radii, same border, opaque fill. */}
      <View style={styles.typingBubble}>
        {recording ? (
          <View style={styles.typingRecording}>
            <View style={styles.recordingDot} />
            <Text style={styles.typingText}>recording…</Text>
            <Ionicons name="mic" size={12} color={COLORS.cyan} />
          </View>
        ) : (
          <TypingDots />
        )}
      </View>
    </View>
  );
}

/** The 40-coin gate, as a card rather than an error. */
function LockedBanner({
  cost,
  balance,
  busy,
  onUnlock,
}: {
  cost: number;
  balance: number | null;
  busy: boolean;
  onUnlock: () => void;
}) {
  const styles = useStyles(makeStyles);
  // A low coin balance does not rule out an included plan unlock.
  // Let the existing server unlock RPC choose allowance, then coins.

  return (
    <View style={styles.locked}>
      <LinearGradient
        colors={["rgba(34,211,238,0.18)", "rgba(168,85,247,0.18)"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.lockedIcon}
      >
        <Ionicons name="lock-closed" size={26} color={COLORS.text} />
      </LinearGradient>

      <Text style={styles.lockedTitle}>Today&apos;s new chats are used</Text>
      <Text style={styles.lockedBody}>
        Free accounts open 5 new chats a day, Premium 50 and Gold 500 — the
        allowance refills at midnight UTC. Or unlock this one for {cost} coins,
        once and for good.
      </Text>

      <Pressable
        onPress={onUnlock}
        disabled={busy}
        accessibilityLabel="Unlock this chat"
      >
        <LinearGradient
          colors={GRADIENT_COLORS}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={[styles.unlockButton, busy && styles.disabled]}
        >
          <Ionicons name="logo-bitcoin" size={16} color={COLORS.contrast} />
          <Text style={styles.unlockText}>
            {busy ? "Unlocking…" : "Unlock chat"}
          </Text>
        </LinearGradient>
      </Pressable>

      {balance !== null && <Text style={styles.lockedHint}>Coin balance: {balance}. Included unlocks are checked first.</Text>}
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  callRow: { marginVertical: 10, width: 320, maxWidth: "92%", alignSelf: "center" },
  callRowOut: { alignSelf: "flex-end" },
  callRowIn: { alignSelf: "flex-start" },
  callCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    flexWrap: "nowrap",
    paddingVertical: 10,
    paddingLeft: 12,
    paddingRight: 10,
    borderRadius: 16,
    backgroundColor: COLORS.surfaceSolid,
    borderWidth: 0,
  },
  callMain: { flexDirection: "row", alignItems: "center", gap: 10, flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 },
  callIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  /* The direction is a badge on the glyph, not a second row: a card that has
     to explain itself twice is not compact. */
  callDirection: {
    position: "absolute",
    right: -2,
    bottom: -2,
    width: 14,
    height: 14,
    borderRadius: 7,
    alignItems: "center",
    justifyContent: "center",
  },
  callArrow: { transform: [{ rotate: "45deg" }] },
  callText: { flex: 1, minWidth: 0, gap: 2 },
  callLabel: { color: CHAT.bubbleText, fontSize: 13.5, fontWeight: "800" },
  callMeta: { color: CHAT.meta, fontSize: 11.5, fontWeight: "600" },
  callTime: { color: CHAT.meta, fontSize: 11.5, fontWeight: "700" },
  callBackButton: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 0,
    gap: 4,
    marginLeft: 2,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: "rgba(34,211,238,0.12)",
  },
  callBackLocked: { backgroundColor: "rgba(148,163,184,0.14)" },
  callBack: { color: COLORS.cyan, fontSize: 12.5, fontWeight: "800" },
  callDetails: {
    width: "100%",
    marginTop: 6,
    paddingVertical: 8,
    paddingHorizontal: 11,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceSolid,
    borderWidth: 1,
    borderColor: CHAT.chromeBorder,
    gap: 3,
  },
  callDetailRow: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  callDetailLabel: { color: CHAT.meta, fontSize: 11.5, fontWeight: "700", width: 68 },
  callDetailValue: { color: CHAT.bubbleText, fontSize: 11.5, fontWeight: "600", flex: 1, minWidth: 0, flexShrink: 1 },

  pinBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: "rgba(245,158,11,0.08)",
    borderBottomWidth: 1,
    borderBottomColor: "rgba(245,158,11,0.28)",
  },
  pinBarMain: { flex: 1, flexDirection: "row", alignItems: "center", gap: 7 },
  pinBarText: { flex: 1, color: COLORS.warning, fontSize: 12, fontWeight: "700" },
  pinBarCount: { color: COLORS.warning, fontSize: 11, fontWeight: "800", opacity: 0.65 },
  pinBarUnpin: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(245,158,11,0.12)",
  },
  pinPreview: {
    color: COLORS.muted,
    fontSize: 12.5,
    lineHeight: 18,
    paddingHorizontal: 4,
    paddingBottom: 8,
    fontStyle: "italic",
  },

  root: { flex: 1, backgroundColor: CHAT.canvas },
  blurTargetScreen: { flex: 1 },
  flex: { flex: 1 },

  header: { backgroundColor: CHAT.chromeSolid, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: GLASS.border, overflow: "hidden" },
  headerInner: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingBottom: 8 },
  /* minWidth 0 is what lets the name shrink instead of pushing Call and Search
     off a narrow or large-font screen. Without it the row's min width is the
     name's intrinsic width, and the buttons leave the screen. */
  headerWho: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 14 },
  headerWhoPressed: { backgroundColor: COLORS.violet + "20" },
  headerText: { flex: 1, minWidth: 0 },
  headerNameRow: { flexDirection: "row", alignItems: "center", gap: 5, minWidth: 0 },
  headerName: { ...TYPE.titleMedium, color: COLORS.text, lineHeight: emojiSafeLineHeight(TYPE.titleMedium.fontSize), flexShrink: 1, minWidth: 0 },
  headerStatus: { ...TYPE.labelSmall, color: COLORS.muted, lineHeight: emojiSafeLineHeight(TYPE.labelSmall.fontSize), marginTop: 1 },
  /* Live means "they are here, or about to be" — the web chat paints
     typing/online in the success colour and everything else in muted ink. */
  headerStatusLive: { color: COLORS.success },

  list: { paddingHorizontal: 12, paddingTop: 12, paddingBottom: 16 },
  searchFocused: { borderWidth: 1, borderColor: COLORS.violet, backgroundColor: COLORS.purple + "18", borderRadius: 14 },
  searchBar: { flexDirection: "row", alignItems: "center", minHeight: 52, paddingHorizontal: 10, gap: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: CHAT.chromeBorder, backgroundColor: CHAT.chrome },
  searchInput: { flex: 1, minWidth: 0, color: COLORS.text, fontSize: 14, lineHeight: emojiSafeLineHeight(14), paddingVertical: 8, includeFontPadding: false },
  searchCount: { color: COLORS.muted, fontSize: 11, fontWeight: "700" },
  searchIcon: { minWidth: 38, minHeight: 44, alignItems: "center", justifyContent: "center" },
  jumpButton: {
    position: "absolute",
    right: 14,
    bottom: 14,
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: CHAT.chrome,
    borderWidth: 1,
    borderColor: CHAT.chromeBorder,
    // Flat like every other control: useStyles' scrub strips glow keys at
    // runtime, so declaring them here only tripped the static audit.
  },
  jumpBadge: {
    position: "absolute",
    top: -6,
    right: -4,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 5,
    alignItems: "center",
    justifyContent: "center",
  },
  jumpBadgeText: { color: COLORS.contrast, fontSize: 11, fontWeight: "800" },
  unreadDivider: {
    alignSelf: "center",
    alignItems: "center",
    marginVertical: 10,
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: CHAT.field,
  },
  unreadDividerText: { color: COLORS.purple, fontSize: 12, fontWeight: "800" },

  requestCard: { marginHorizontal: 12, marginBottom: 10, padding: 16, borderRadius: 18, backgroundColor: CHAT.chrome, borderLeftWidth: 4, borderLeftColor: COLORS.purple },
  requestTitle: { color: COLORS.text, fontWeight: "800", fontSize: 16 },
  requestDescription: { color: COLORS.muted, marginTop: 4, fontSize: 13, lineHeight: 19 },
  requestActions: { flexDirection: "row", gap: 8, marginTop: 12 },
  requestAccept: { borderRadius: 12, backgroundColor: COLORS.purple, paddingVertical: 9, paddingHorizontal: 18 },
  requestAcceptText: { color: COLORS.contrast, fontWeight: "800" },
  requestDecline: { borderRadius: 12, backgroundColor: CHAT.ctrl, paddingVertical: 9, paddingHorizontal: 18 },
  requestDeclineText: { color: COLORS.text, fontWeight: "700" },

  intro: { alignItems: "center", gap: 8, paddingVertical: 24, paddingHorizontal: 24 },
  introNameRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  introName: { ...TYPE.headlineSmall, color: COLORS.text, fontWeight: "900" },
  introText: { color: COLORS.muted, fontSize: 13, textAlign: "center", lineHeight: 19 },

  /* The history-loading row: sits at the chronological top of the thread
     (the footer of this inverted list) while an older page is in flight. */
  loadingOlder: { alignItems: "center", gap: 8, paddingVertical: 16, paddingHorizontal: 24 },
  loadingOlderText: { color: COLORS.subtle, fontSize: 12 },

  /* The real row disappears while the menu displays its sharp clone above
     the blur backdrop — two copies stacked is a ghost, not a highlight. */
  menuGhost: { opacity: 0 },

  /* The emoji sheet: the web MediaPicker's rounded-t-2xl chrome pane, taking
     the keyboard's slot between thread and composer. */
  emojiSheet: {
    overflow: "hidden",
    backgroundColor: CHAT.chrome,
    borderTopWidth: 1,
    borderTopColor: CHAT.chromeBorder,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
  },
  emojiSheetInner: { width: "100%" },

  /* The cap is numeric and applied per-row (bubbleCap) so Android's measure
     pass always sees a finite available width. */
  swipeOuter: { position: "relative", alignSelf: "flex-start" },
  swipeOuterMine: { alignSelf: "flex-end" },
  replySwipeIcon: {
    position: "absolute",
    top: "50%",
    marginTop: -16,
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
  },
  replySwipeIconTheirs: { left: -44 },
  replySwipeIconMine: { right: -44, left: undefined },
  replySwipeCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: COLORS.cyanSoft,
    borderWidth: 1,
    borderColor: GLASS.border,
    alignItems: "center",
    justifyContent: "center",
  },
  bubbleRow: { alignItems: "flex-start", maxWidth: "100%" },
  bubbleRowMine: { alignSelf: "flex-end", alignItems: "flex-end" },
  /* NO overflow:hidden: the production crop proved Android can hand a bubble
     a height a few dp short of its wrapped content, and overflow:hidden turns
     that shortfall into clipped text. Every child sits inside the padding and
     carries its own rounding (photo, quote), so nothing needs clipping. */
  /* Radii come from lib/bubbleShape per group position — one system for
     every bubble instead of a fixed radius plus a tail on all of them. */
  bubble: {
    paddingHorizontal: BUBBLE_PAD_H,
    paddingVertical: BUBBLE_PAD_V,
    borderWidth: 0,
  },
  bubbleMine: { borderWidth: 0 },
  bubbleTheirs: {
    borderWidth: 0,
    backgroundColor: CHAT.bubbleIn,
  },
  bubbleText: {
    ...TYPE.bodyMedium,
    lineHeight: emojiSafeLineHeight(TYPE.bodyMedium.fontSize),
    /* Keep Android's system emoji fallback even when a parent provides a
       custom text style. The line box is 1.5× the font so a color emoji in a
       sentence — including one sitting under a voice note — is not shaved on
       a large font or a high-density face. */
    fontFamily: Platform.OS === "android" ? "sans-serif" : undefined,
    includeFontPadding: false,
  },
  inlineReceipt: { fontSize: 10, lineHeight: emojiSafeLineHeight(14) },
  compactMediaLine: { minWidth: 128, maxWidth: "100%", gap: 2 },

  /* WhatsApp-style quoted reply: fully inside the parent bubble, its own
     rounded panel, a slim accent strip on the sender's edge, and a hard
     maxWidth so a long preview can never push the bubble past its cap. */
  replyQuote: {
    borderLeftWidth: QUOTE_STRIP,
    borderLeftColor: COLORS.purple,
    backgroundColor: "rgba(255,255,255,0.06)",
    borderRadius: QUOTE_RADIUS,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: 8,
    maxWidth: "100%",
    alignSelf: "stretch",
  },
  replyQuoteMine: { borderLeftColor: COLORS.contrast, backgroundColor: "rgba(255,255,255,0.16)" },
  replyQuoteText: { fontSize: 12, lineHeight: emojiSafeLineHeight(12), fontWeight: "400", opacity: 0.9 },

  media: { borderRadius: RADIUS.md, overflow: "hidden", marginBottom: 8 },
  mediaTint: { backgroundColor: "rgba(0,0,0,0.14)" },
  mediaLocked: { flexDirection: "row", alignItems: "center", gap: 7, minHeight: 24 },
  mediaText: { fontSize: 13, fontWeight: "700" },
  oncePill: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 24,
    borderRadius: 12,
    backgroundColor: "transparent",
  },
  oncePillMine: {},
  onceText: { fontSize: 13, fontWeight: "800" },
  photoBubble: { borderRadius: 16, overflow: "hidden", marginBottom: 6 },
  photoWrap: { width: 220, height: 220, borderRadius: 16, overflow: "hidden" },
  photo: { width: 220, height: 220 },
  bubbleWrap: { position: "relative" },
  bubbleWithReactions: { minWidth: 48 },
  /* Flow layout reserves the real chip height, including accessibility text
     scaling. Only the rim overlaps the bubble; receipts keep their own lane. */
  reactionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    minHeight: 28,
    marginTop: -3,
    marginHorizontal: 8,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 18,
    borderWidth: 2,
    borderColor: CHAT.canvas,
    backgroundColor: CHAT.bubbleIn,
    maxWidth: "100%",
  },
  reactionOnSticker: { marginTop: -3 },
  reactionRowTheirs: { alignSelf: "flex-start" },
  reactionRowMine: { alignSelf: "flex-end" },
  /* The badge chip: artwork plus its count, on one baseline. */
  reactionChip: { flexDirection: "row", alignItems: "center", gap: 2 },
  reactionEmoji: {
    fontSize: 16,
    lineHeight: 20,
    fontFamily: Platform.OS === "android" ? "sans-serif" : undefined,
    includeFontPadding: true,
  },
  /* Flat-controls policy: no painted shadow, even for legibility. The
     theme-aware subtle ink reads on both wallpapers; the emoji carry their
     own colour. */
  reactionCount: { color: COLORS.subtle, fontSize: 11, lineHeight: emojiSafeLineHeight(11), fontWeight: "700" },
  replyBar: {
    flexDirection: "row", alignItems: "flex-start", gap: 8,
    borderLeftWidth: 4, borderLeftColor: COLORS.purple,
    borderRadius: 10, backgroundColor: "#252632",
    marginHorizontal: 3, marginTop: 3, paddingHorizontal: 10, paddingVertical: 7,
  },
  replyBarText: { flex: 1, minWidth: 0 },
  replyBarLabel: { color: COLORS.purple, fontSize: 12, fontWeight: "800" },
  replyBarPreview: { color: COLORS.muted, fontSize: 13, marginTop: 2 },
  /* One height for the locked pill AND the loaded player, so a voice row
     never resizes after mount (a resize in an inverted list is exactly
     the jump readers feel as "squeezed"). */
  voiceWrap: { justifyContent: "center" },
  sticker: { width: 132, height: 132, marginBottom: 2 },
  stickerBare: { paddingVertical: 2 },

  /* Inside the bubble, hugging its bottom-right corner — the WhatsApp
     placement: the time belongs to the message, not to the wallpaper. */
  metaInline: { flexDirection: "row", alignItems: "center", gap: 3, alignSelf: "flex-end", marginTop: 0 },
  metaMine: { color: "rgba(255,255,255,0.82)" },
  metaOnScrim: { color: "rgba(255,255,255,0.92)" },
  /* Bare stickers and bare photos: a scrim chip keeps the time readable
     over the doodle wallpaper without inventing a bubble around a sticker. */
  metaChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    alignSelf: "flex-end",
    marginTop: 8,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
    backgroundColor: "#686B73",
  },
  metaChipMine: { alignSelf: "flex-end" },
  metaOverlay: {
    position: "absolute",
    bottom: 6,
    right: 6,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
    backgroundColor: "rgba(0,0,0,0.45)",
  },
  meta: { color: CHAT.meta, fontSize: 10, fontWeight: "400" },
  metaFailed: { color: COLORS.danger },
  metaRetry: { color: COLORS.cyan, fontSize: 10.5, fontWeight: "700", textDecorationLine: "underline" },

  divider: { flexDirection: "row", alignItems: "center", gap: 10, marginVertical: 14, paddingHorizontal: 20 },
  dividerLine: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: GLASS.border },
  dividerText: { color: COLORS.subtle, fontSize: 11, fontWeight: "700" },

  composer: { paddingHorizontal: 10, paddingTop: 6 },
  /* The field owns its opaque surface; the separate commit circle sits beside
     it, matching web. The review/recording panels keep their own surfaces. */
  composerInner: {
    backgroundColor: "transparent",
    padding: 0,
  },
  /* Wraps on a narrow window (large display size) so the send control stays on
     screen instead of being pushed off the edge. */
  composerRow: { flexDirection: "row", alignItems: "flex-end", flexWrap: "wrap", gap: 8 },
  /* 16px, clipped, and FILM rather than solid: the BlurView behind it does the
     defocus, so the fill only has to keep the text legible (web: `.chat-field`). */
  composerField: {
    flex: 1,
    flexBasis: 160,
    minWidth: 140,
    minHeight: 50,
    flexDirection: "column",
    alignItems: "stretch",
    borderRadius: 16,
    padding: 4,
    borderWidth: 1,
    borderColor: CHAT.chromeBorder,
    backgroundColor: CHAT.chrome,
    overflow: "hidden",
  },
  /* The inset top edge — one point of light, the same hairline the auth fields
     carry. Clipped by the rectangle's own radius. */
  composerFieldHighlight: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: "rgba(255,255,255,0.10)",
  },
  composerInputRow: { flexDirection: "row", alignItems: "flex-end" },
  composerIcon: { width: 36, height: 40, alignItems: "center", justifyContent: "center" },
  input: {
    ...TYPE.titleMedium,
    flex: 1,
    color: COLORS.text,
    fontWeight: "400",
    lineHeight: emojiSafeLineHeight(TYPE.titleMedium.fontSize),
    minWidth: 0,
    /* Grows with the font, then scrolls. A fixed height here is what cut an
       emoji off the first line on a large system font. */
    maxHeight: 160,
    paddingHorizontal: 6,
    paddingTop: 10,
    paddingBottom: 10,
    includeFontPadding: false,
  },
  sendButton: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  micButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: CHAT.ctrl,
    overflow: "hidden",
  },
  recorderError: { color: COLORS.danger, fontSize: 12, marginTop: 6, paddingHorizontal: 6 },
  blockStrip: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4 },
  blockStripText: { flex: 1, color: COLORS.muted, fontSize: 12.5, lineHeight: 17 },
  blockStripButton: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: CHAT.chromeBorder,
    backgroundColor: CHAT.ctrl,
  },
  blockStripButtonText: { color: COLORS.text, fontSize: 12, fontWeight: "800" },

  locked: { alignItems: "center", gap: 10, paddingVertical: 40, paddingHorizontal: 28 },
  lockedIcon: { width: 76, height: 76, borderRadius: 38, alignItems: "center", justifyContent: "center" },
  lockedTitle: { color: COLORS.text, fontSize: 18, fontWeight: "900" },
  lockedBody: { color: COLORS.muted, fontSize: 13.5, textAlign: "center", lineHeight: 20 },
  unlockButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 22,
    paddingVertical: 13,
    borderRadius: RADIUS.pill,
    marginTop: 6,
  },
  unlockText: { color: COLORS.contrast, fontSize: 15, fontWeight: "900" },
  lockedHint: { color: COLORS.subtle, fontSize: 12 },
  disabled: { opacity: 0.55 },

  // Typing / recording in-thread bubble — web shows 3 bouncing dots
  typingRow: { alignSelf: "flex-start", marginTop: 6, marginBottom: 8, maxWidth: "86%" },
  typingBubble: {
    borderRadius: RADIUS.lg,
    borderBottomLeftRadius: RADIUS.sm,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderWidth: 0,
    backgroundColor: CHAT.bubbleIn,
    overflow: "hidden",
  },
  typingDots: { flexDirection: "row", alignItems: "center", gap: 5 },
  typingDot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: COLORS.subtle },
  typingRecording: { flexDirection: "row", alignItems: "center", gap: 8 },
  recordingDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: COLORS.danger },
  typingText: { color: COLORS.muted, fontSize: 12.5, fontWeight: "700" },
});

