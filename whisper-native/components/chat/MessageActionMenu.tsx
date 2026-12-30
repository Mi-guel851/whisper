import { useReducedMotion } from "@/lib/reducedMotion";
import { MOTION_DISTANCE } from "@/lib/springs";
import { usePopupFade } from "@/lib/popupAnim";
import { readableBubble } from "@/lib/bubbleContrast";
import { bubbleStyleForTheme } from "@/lib/bubbleStyleCore";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { BlurView } from "@/lib/safeBlur";
import { BLUR_METHOD } from "@/lib/blur";
import type { BlurTargetRef } from "@/lib/blurTargetContext";
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { BackHandler, Platform, ScrollView, StyleSheet, Text, View, useWindowDimensions, type ViewStyle } from "react-native";
import { Image } from "expo-image";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import Animated, { type SharedValue, useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { vibrate } from "@/lib/haptics";
import AnimatedEmoji from "@/components/chat/AnimatedEmoji";
import { notoEmojiGifUrl } from "../../../shared/notoEmoji";
import { CHAT, COLORS, FILLS, GLASS, RADIUS, useStyles } from "@/lib/theme";
import { calculateMessageMenuLayout, PILL_HEIGHT, type MenuAnchor } from "@/lib/messageMenuLayout";
import { BUBBLE_STYLES as MARKET_BUBBLE_STYLES, type BubbleStyleKey } from "@/lib/bubbleStyle";

export type { MenuAnchor } from "@/lib/messageMenuLayout";

/** WhatsApp / TikTok-style reaction strip. Extra glyphs scroll off the right. */
export const REACTION_EMOJIS = ["😂", "❤️", "😭", "👍", "😠", "🤔", "😮", "🙏", "😍", "🔥"];

/* THE STRIP'S ARTWORK, WARMED BEFORE THE MENU EXISTS.
   Ten animated WebPs fetched while the menu opens is what once delayed the
   popup (and, on a cold cache, glitched it). The conversation screen calls
   this the instant the finger lands — measureForMenu, on hold-begin — so the
   ≥200 ms hold is spent downloading into expo-image's disk cache, and the
   loops start from disk on the menu's own frame. Memoized: one prefetch per
   session, not one per press; a failed attempt clears so the next press can
   try again. */
let reactionArtwork: Promise<unknown> | null = null;
export function prefetchReactionEmojis(): void {
  const urls = REACTION_EMOJIS
    .map((emoji) => notoEmojiGifUrl(emoji, 256))
    .filter((url): url is string => Boolean(url));
  reactionArtwork ??= Image
    .prefetch(urls, { cachePolicy: "disk" })
    .catch(() => {
      reactionArtwork = null;
    });
}

/* The bubble-style market (202610180004): the catalogue lives in
   lib/bubbleStyle.ts with the server's own ids, so a purchase means the same
   product on web and native. Re-exported for the conversation screen, which
   renders the gradient and validates the stored id against the same list. */
export const BUBBLE_STYLES = MARKET_BUBBLE_STYLES;
export type { BubbleStyleKey };

/* Where the picked palette lives between launches. It sits next to
   BUBBLE_STYLES because the two only make sense together: the stored value is
   an id from that list, and the conversation screen validates it against the
   list before applying it. Versioned like the other local keys so a future
   change to the ids cannot resurrect a stale choice. */
export const BUBBLE_STYLE_KEY = "whisper:bubble-style:v1";

type Action = {
  key: string;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  danger?: boolean;
  onPress: () => void;
};

/* Popover sizes, in dp. Placement/clamping lives in the pure geometry helper
   so invalid first-frame measurements can be regression-tested without a view. */
const CARD_WIDTH = 252;
const ROW_HEIGHT = 48;
const BACKDROP_LONG_PRESS_GUARD_MS = 100;
/**
 * THE ENTRANCE, WHICH IS DELIBERATELY ALMOST NOTHING.
 *
 * The menu is committed on the press turn — the row measured itself while the
 * finger was going down — so the animation is no longer covering any work. A long
 * ease would only add the impression of lag back. The card fades in over
 * `OPEN_DURATION_MS` and travels `OPEN_TRAVEL_PX`, and the clone of the pressed
 * bubble does not move at all: it is drawn at the row's exact frame, so the swap
 * from the real bubble to its copy is invisible rather than a 2% pop.
 */
const OPEN_SCALE_FROM = MOTION_DISTANCE.modal;
const OPEN_TRAVEL_PX = 4;
/**
 * THE MENU'S PRESENTATION SPRING (2026-12-16: "come up immediately, like
 * Google RCS"). The shared dialog spring settles over ~300 ms — correct for a
 * sheet you summoned across the screen, but the chat menu is already committed
 * on the press turn, so every visible layer easing for 300 ms after the hold
 * was recognised just reads as waiting. Same family physics (energy-bounded
 * settle, a whisper of overshoot), tuned to land in ~130 ms: ω ≈ 35.6 rad/s,
 * ζ ≈ 0.84. Still a spring, so a re-open mid-flight retargets instead of
 * restarting — a timed fade cannot do that.
 */
const MENU_PRESENT_SPRING = {
  energyThreshold: 0.002,
  mass: 0.6,
  overshootClamping: false,
  damping: 36,
  stiffness: 760,
  restDisplacementThreshold: 0.01,
  restSpeedThreshold: 0.01,
} as const;

/**
 * How hard the chat behind the menu is frosted. Matches the shared popup
 * backdrop so every overlay reads the same; the scrim carries the dim, and the
 * pill and card stay opaque so there is no second blur pass.
 */
const CONTEXT_BLUR_INTENSITY = 12;

/**
 * The chat's long-press context menu — the native take on the web chat's
 * `.chat-context-active` frame. Everything behind it is a full-bleed frosted
 * defocus of the conversation (a real BlurView over the chat, iOS-style) plus
 * a themed dim wash; a sharp copy of the pressed bubble floats above it at the
 * exact coordinates the real row occupies, scaled 1.02 like the web's
 * `.chat-msg-focused`. The reaction pill sits just above the bubble (the
 * web's -top-16 pill) and the action card just below it, flipping upward
 * when the bottom edge would clip.
 *
 * WHY THIS IS NOT A `Modal` (it used to be): a native Modal is its own
 * window, and the Android blur engine can only sample the window it lives
 * in — behind a transparent Modal there is nothing to frost, so the "blur"
 * could only ever be a flat dim. Rendered in-tree as an absolute-fill overlay
 * (the conversation screen mounts it as a direct child of its root, OUTSIDE
 * the screen's own `BlurTargetView` wrap), the BlurView samples the real
 * chat through that explicit target — which is what makes the backdrop an
 * actual iOS-style defocus instead of a frost of the static canvas. Android's
 * hardware back is handled here because there is no Modal `onRequestClose`
 * to inherit it.
 */
function MessageActionMenuContent({
  visible,
  mine,
  pinned,
  canDelete,
  canSaveSticker,
  myEmoji,
  bubbleStyleId,
  ownedStyles,
  anchor,
  clone,
  onClose,
  onExitComplete,
  onReact,
  onReply,
  onForward,
  onCopy,
  onEdit,
  onPin,
  onBubbleStyle,
  onDeleteForMe,
  onDeleteForEveryone,
  onSaveSticker,
  onSaveMedia,
  onToggleStickerFavorite,
  stickerFavorited = false,
  blurTarget,
}: {
  /** SDK 57's Android blur engine only frosts what an explicit
      `BlurTargetView` contains. The conversation screen wraps its own
      content in one and hands the ref over, so the backdrop defocuses the
      REAL chat; the app's ambient target is just the static themed canvas,
      which on Android used to frost into a flat wall. Ignored on iOS,
      where the blur samples the live backdrop natively. */
  blurTarget?: BlurTargetRef;
  visible: boolean;
  mine: boolean;
  pinned: boolean;
  /** Sender-only: whether "Delete for everyone" is offered. */
  canDelete: boolean;
  /** A received custom sticker can be copied into this user's collection. */
  canSaveSticker: boolean;
  onSaveSticker: () => void;
  myEmoji?: string | null;
  bubbleStyleId: string;
  /** Which styles this account owns (the default always). Unowned styles are
   * offered at the market price; owned ones are free restores. Null while the
   * account state is loading — the price badge is simply not shown yet. */
  ownedStyles?: Set<BubbleStyleKey> | null;
  /** Where the real bubble sits, in window coordinates. */
  anchor?: MenuAnchor | null;
  /** A static copy of the pressed bubble, rendered sharp above the scrim. */
  clone?: ReactNode;
  onClose: () => void;
  onExitComplete?: () => void;
  onReact: (emoji: string) => void;
  onReply: () => void;
  onForward: () => void;
  onCopy: () => void;
  onEdit?: () => void;
  onPin: () => void;
  onBubbleStyle: (id: string) => void;
  /** Works for any message: hides it on this device only. */
  onDeleteForMe: () => void;
  /** The message leaves the conversation for both participants. */
  onDeleteForEveryone: () => void;
  /** Stickers/photos only: writes the media into the device gallery. */
  onSaveMedia?: () => void;
  /** Stickers only: the WhatsApp-style favourite tray. */
  onToggleStickerFavorite?: () => void;
  stickerFavorited?: boolean;
}) {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { width: screenW, height: screenH } = useWindowDimensions();
  const { progress, mounted } = usePopupFade(visible, false, onExitComplete);
  /* The visible layers ride `present`, not `progress`: usePopupFade keeps the
     mount/exit lifecycle (and its slow dialog spring), while `present` is the
     fast spring above — backdrop, strip and card all land together in ~130 ms
     of the hold being recognised. */
  const present = useSharedValue(0);
  useEffect(() => {
    present.value = withSpring(visible ? 1 : 0, MENU_PRESENT_SPRING);
  }, [visible, present]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [previewHeight, setPreviewHeight] = useState(0);
  /* Derived, not effect-set: the loops autoplay on the menu's first frame
     (artwork was prefetched on chat mount / hold-begin), instead of waiting
     for a post-mount effect to flip state and re-render the strip. */
  const reactionsReady = visible;
  const [backdropReady, setBackdropReady] = useState(false);
  const ignoreBackdropUntilRef = useRef(0);

  /* The menu's first frame is the scrim, the sharp clone and the controls.
     The reaction loops join ON THAT FRAME: their ten files were prefetched the
     moment the finger landed (prefetchReactionEmojis), so there is no network
     or cache-cold work left to keep out of the opening — waiting another
     140 ms only read as a delay. The full-window native capture still gets
     one frame to itself. */
  useEffect(() => {
    if (!visible) { setBackdropReady(false); return; }
    const backdrop = setTimeout(() => setBackdropReady(true), 32);
    return () => clearTimeout(backdrop);
  }, [visible]);

  useLayoutEffect(() => {
    /* Lock before the Modal receives a native touch; passive effects can run
       after Android has already delivered the opening gesture's release. */
    ignoreBackdropUntilRef.current = visible ? Date.now() + BACKDROP_LONG_PRESS_GUARD_MS : 0;

    if (visible) { setPaletteOpen(false); setPreviewHeight(0); }
  }, [visible, progress]);

  const dismissBackdrop = useCallback(() => {
    if (Date.now() < ignoreBackdropUntilRef.current) return;
    onClose();
  }, [onClose]);

  /* The Modal's `onRequestClose` no longer exists to inherit: Android's
     hardware back must close the menu itself while it is up, and must not
     leak to the navigator (which would pop the conversation underneath). */
  useEffect(() => {
    if (!visible || Platform.OS !== "android") return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      return true;
    });
    return () => subscription.remove();
  }, [visible, onClose]);

  const backdropStyle = useAnimatedStyle(() => ({ opacity: present.value }));

  const popStyle = useAnimatedStyle(() => ({
    opacity: present.value,
    transform: [
      { scale: OPEN_SCALE_FROM + present.value * (1 - OPEN_SCALE_FROM) },
      { translateY: (1 - present.value) * OPEN_TRAVEL_PX },
    ],
  }));


  const actions: Action[] = [
    ...(onEdit ? [{ key: "edit", label: "Edit", icon: "create-outline" as const, onPress: onEdit }] : []),
    { key: "reply", label: "Reply", icon: "arrow-undo-outline", onPress: onReply },
    { key: "forward", label: "Forward", icon: "arrow-redo-outline", onPress: onForward },
    ...(canSaveSticker
      ? [{ key: "save-sticker", label: "Save sticker", icon: "bookmark-outline" as const, onPress: onSaveSticker }]
      : []),
    { key: "copy", label: "Copy", icon: "copy-outline", onPress: onCopy },
    /* Sticker rows appear only when the pressed bubble is a sticker — the
       WhatsApp long-press set (save / favourite) without crowding text. */
    ...(onSaveMedia
      ? [{ key: "save", label: "Save to photos", icon: "download-outline" as const, onPress: onSaveMedia }]
      : []),
    ...(onToggleStickerFavorite
      ? [
          {
            key: "favorite",
            label: stickerFavorited ? "Remove favourite" : "Add to favourites",
            icon: (stickerFavorited ? "heart" : "heart-outline") as keyof typeof Ionicons.glyphMap,
            onPress: onToggleStickerFavorite,
          },
        ]
      : []),
    { key: "pin", label: pinned ? "Unpin message" : "Pin message", icon: pinned ? "pin" : "pin-outline", onPress: onPin },
    { key: "bubble", label: "Bubble style", icon: "color-palette-outline", onPress: () => setPaletteOpen(true) },
    { key: "delete-me", label: "Delete for me", icon: "trash-outline", danger: true, onPress: onDeleteForMe },
    ...(canDelete
      ? [{ key: "delete-everyone", label: "Delete for everyone", icon: "trash-bin-outline" as const, danger: true, onPress: onDeleteForEveryone }]
      : []),
  ];

  const cardContentHeight = (paletteOpen ? 114 : actions.length * ROW_HEIGHT + 2);
  const proposedLayout = calculateMessageMenuLayout({
    screenWidth: screenW,
    screenHeight: screenH,
    safeTop: insets.top,
    safeBottom: insets.bottom,
    anchor: anchor ? { ...anchor, height: Math.max(anchor.height, previewHeight) } : anchor,
    mine,
    cardContentHeight,
  });
  const retainedLayout = useRef(proposedLayout);
  if (visible) retainedLayout.current = proposedLayout;
  const layout = visible ? proposedLayout : retainedLayout.current;
  const anchored = Boolean(layout && clone);
  const cloneFrame: ViewStyle = layout?.clone ?? {};
  const pillFrame: ViewStyle = layout?.pill ?? {};
  const cardFrame: ViewStyle = layout?.card ?? {};
  const fallbackPillWidth = Math.max(1, Math.min(414, screenW - 24));
  const fallbackCardWidth = Math.max(1, Math.min(CARD_WIDTH, screenW - 24));
  const fallbackStackWidth = Math.max(fallbackPillWidth, fallbackCardWidth);
  const fallbackPaddingBottom = Math.max(insets.bottom, 12) + 8;
  const fallbackCardMaxHeight = Math.max(
    0,
    Math.min(cardContentHeight, screenH - fallbackPaddingBottom - PILL_HEIGHT - 10 - (Math.max(0, insets.top) + 6)),
  );
  const cardMenuStyle: ViewStyle = layout
    ? { width: layout.card.width, maxHeight: layout.card.height }
    : {
        width: fallbackCardWidth,
        maxHeight: fallbackCardMaxHeight,
        alignSelf: mine ? "flex-end" : "flex-start",
      };

  /* The reaction strip and the action card are OPAQUE. A live blur behind
     every glyph cost a second full-window pass on top of the backdrop and made
     the menu's first frame wait for it; a solid surface is both faster and more
     legible over the defocused chat. The blur layer is therefore disabled, not
     merely covered. */
  const pill = (
    <View style={[styles.emojiPill, { width: layout?.pill.width ?? fallbackPillWidth }]}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.emojiRow} bounces={false}>
        {REACTION_EMOJIS.map((emoji) => {
          const selected = myEmoji === emoji;
          return (
            <Pressable
              key={emoji}
              onPress={() => {
                vibrate("tap");
                onReact(emoji);
              }}
              style={[styles.emojiHit, selected && styles.emojiSelected]}
              accessibilityRole="button"
              accessibilityLabel={`React ${emoji}`}
            >
              {/* RCS-style: the strip's glyphs are Noto's own artwork, looping
                  while the bar is open. It is a control, not a message, so the
                  loop is the point — and `expo-image` keeps it on the decoding
                  thread and in the disk cache (`components/chat/AnimatedEmoji`). */}
              <AnimatedEmoji emoji={emoji} size={30} autoPlay={reactionsReady} loop enableTapToReplay={false} />
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );

  const card = (
    <View style={[styles.card, cardMenuStyle]}>
      {paletteOpen ? (
        <View>
          <Pressable onPress={() => setPaletteOpen(false)} style={styles.action} accessibilityRole="button">
            <Ionicons name="chevron-back" size={20} color={COLORS.text} />
            <Text style={styles.actionLabel}>Bubble style</Text>
          </Pressable>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.paletteRow} bounces={false}>
            {BUBBLE_STYLES.map((entry) => {
              /* The market's truth per style: free default, owned restore, or
                 the one-time price. A null owned-set (still loading) shows no
                 badge rather than a wrong one. */
              const owned = ownedStyles ? ownedStyles.has(entry.key) || entry.free : null;
              const surface = readableBubble(bubbleStyleForTheme(entry.key, GLASS.paletteId).colors, CHAT.canvas);
              return (
                <Pressable
                  key={entry.key}
                  onPress={() => {
                    vibrate("tap");
                    onBubbleStyle(entry.key);
                  }}
                  style={[styles.swatchWrap, bubbleStyleId === entry.key && styles.swatchOn]}
                  accessibilityLabel={
                    entry.free || owned === true
                      ? `${entry.label}${bubbleStyleId === entry.key ? ", current style" : ""}`
                      : `${entry.label}, included with Premium and Gold`
                  }
                >
                  <View style={[styles.swatch, { backgroundColor: surface.colors[0], borderWidth: 0, borderColor: "transparent" }]} />
                  <Text style={styles.swatchLabel} numberOfLines={1}>{entry.label}</Text>
                  {owned === false ? (
                    <Text style={styles.swatchPrice}>{"Premium"}</Text>
                  ) : owned === true && bubbleStyleId !== entry.key ? (
                    <Ionicons name="checkmark" size={11} color={COLORS.success} />
                  ) : null}
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      ) : (
        <ScrollView
          style={[styles.actionList, { maxHeight: Math.max(0, (layout?.card.height ?? fallbackCardMaxHeight) - 2) }]}
          showsVerticalScrollIndicator={false}
          bounces={false}
          nestedScrollEnabled
        >
          {actions.map((action, index) => (
            <Pressable
              key={action.key}
              onPress={() => {
                vibrate("tap");
                action.onPress();
              }}
              style={[styles.action, index < actions.length - 1 && styles.actionRule]}
              accessibilityRole="button"
              accessibilityLabel={action.label}
            >
              <Ionicons name={action.icon} size={20} color={action.danger ? COLORS.danger : COLORS.text} />
              <Text style={[styles.actionLabel, action.danger && styles.danger]}>{action.label}</Text>
            </Pressable>
          ))}
        </ScrollView>
      )}
    </View>
  );

  if (!mounted) return null;
  return (
    <View testID="message-action-menu"
      style={[StyleSheet.absoluteFill, styles.root, styles.overlayZ]}
      pointerEvents={visible ? "auto" : "none"}
    >
      {/* The context backdrop: a real frost of the chat behind (in-tree, so
          the blur engine can actually sample it) under a subtle themed dim.
          Everything underneath is inert until the menu closes. */}
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, backdropStyle]}>
        {backdropReady ? <BlurView
          allowLiveBlur
          intensity={CONTEXT_BLUR_INTENSITY}
          /* The frost must show the CONVERSATION, so it samples the screen's
             own BlurTargetView. On Android the tint doubles as a veil whose
             alpha scales with intensity (`default` = white x0.44, `dark` =
             near-black x0.69 — that pairing was the black wall, and a plain
             `default` in the light theme was the white one). Over a real
             capture the gentle members read as frost, not as paint: the
             ultra-thin dark material at night, `default` by day. iOS samples
             live and keeps the themed glass tint. */
          tint={
            Platform.OS === "android"
              ? GLASS.tint === "dark"
                ? "systemUltraThinMaterialDark"
                : "default"
              : GLASS.tint
          }
          /* The transcript is static while the menu is open. Re-capturing the
             whole window on every frame (the looping emoji keeps drawing)
             would turn the backdrop into a per-frame full-screen blur. */
          blurTarget={blurTarget}
          blurMethod={BLUR_METHOD}
          autoUpdate={false}
          style={StyleSheet.absoluteFill}
        /> : null}
        <View style={[StyleSheet.absoluteFill, styles.scrimTint]} />
      </Animated.View>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={dismissBackdrop}
          accessibilityLabel="Close message menu"
        />

        {anchored && layout ? (
          <>
            {/* The sharp bubble stays in focus over the dimmed conversation.
                The real row hides itself while this copy is up, so there is
                never a ghost under the clone. */}
            {/* Not animated on purpose: the clone is the pressed row's own
                frame and content, so any transform on it would be a visible
                jump between the bubble and its copy. */}
            <ContextSurface testID="message-menu-preview" frame={cloneFrame} origin={anchor!} progress={progress} bubble>
              <ScrollView scrollEnabled={layout.cloneScrollable} bounces={false} showsVerticalScrollIndicator={layout.cloneScrollable} style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 0 }} accessibilityLabel="Selected message">
                <View pointerEvents="none" onLayout={event => { const next = event.nativeEvent.layout.height; setPreviewHeight(current => Math.abs(current - next) > .5 ? next : current); }} style={{ flexShrink: 0, width: layout.clone.width }}>{clone}</View>
              </ScrollView>
            </ContextSurface>
            <ContextSurface testID="message-menu-reactions" frame={pillFrame} origin={anchor!} progress={present}>{pill}</ContextSurface>
            <ContextSurface testID="message-menu-actions" frame={cardFrame} origin={anchor!} progress={present}>{card}</ContextSurface>
          </>
        ) : (
          /* No measurement (e.g. an off-screen pin-bar tap): the pre-anchor
             bottom sheet behaviour is still a perfectly good menu. */
          <Animated.View
            style={[
              styles.stack,
              popStyle,
              {
                width: fallbackStackWidth,
                marginHorizontal: 12,
                alignSelf: mine ? "flex-end" : "flex-start",
                paddingBottom: fallbackPaddingBottom,
              },
            ]}
          >
            {pill}
            {card}
          </Animated.View>
        )}
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    root: { flex: 1, justifyContent: "flex-end" },
    /* The dim wash UNDER the menu: subtler than the old modal scrim because
       the real backdrop blur now carries the defocus (iOS context-menu read).
       Chrome-tier reduction: one full-window frost while the menu is up. */
    scrimTint: { backgroundColor: GLASS.tint === "dark" ? "rgba(2,2,10,0.16)" : "rgba(22,23,44,0.06)" },
    /* Above the chat, the header and the composer — it covers the screen.
       zIndex only: the flat-control policy bans painted shadows, and RN
       honours zIndex for sibling order on both platforms. */
    overlayZ: { zIndex: 900 },
    stack: { gap: 10, zIndex: 2 },
    clone: { position: "absolute" },
    pillAnchored: { position: "absolute" },
    cardAnchored: { position: "absolute" },
    emojiPill: {
      borderRadius: RADIUS.pill,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: "transparent",
      backgroundColor: COLORS.surfaceSolid,
    },
    emojiRow: { paddingHorizontal: 12, paddingVertical: 8, gap: 4, alignItems: "center", flexGrow: 1 },
    /* No fixed box. The glyph sizes itself from the font scale; a 36dp hit
       clipped that square on a large font and on a high-density face. */
    emojiHit: {
      minWidth: 36,
      minHeight: 36,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
    },
    emojiSelected: { backgroundColor: FILLS[2] },
    emoji: {
      fontSize: 22,
      fontFamily: Platform.OS === "android" ? "sans-serif" : undefined,
      includeFontPadding: true,
    },
    card: {
      borderRadius: 22,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: "transparent",
      backgroundColor: COLORS.surfaceSolid,
    },
    actionList: { flexGrow: 0 },
    action: {
      minHeight: ROW_HEIGHT,
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      paddingHorizontal: 16,
    },
    actionRule: {},
    actionLabel: { color: COLORS.text, fontSize: 16, fontWeight: "600" },
    danger: { color: COLORS.danger },
    paletteRow: { flexDirection: "row", gap: 12, paddingHorizontal: 16, paddingBottom: 16, paddingTop: 8, alignItems: "center" },
    swatchWrap: { padding: 3, borderRadius: 18, borderWidth: 2, borderColor: "transparent", alignItems: "center", gap: 4, minWidth: 48 },
    swatchOn: { backgroundColor: COLORS.cyanSoft },
    swatch: { width: 32, height: 32, borderRadius: 16 },
    swatchLabel: { color: COLORS.muted, fontSize: 10, fontWeight: "600", textAlign: "center", marginTop: 2 },
    /* The one-time price badge on an unowned style: a small coin-count chip,
       amber like every other price in the app. */
    swatchPrice: {
      color: "#F59E0B",
      fontSize: 9,
      fontWeight: "800",
      marginTop: 1,
    },
  });

export function MessageActionMenu(props: React.ComponentProps<typeof MessageActionMenuContent>) {
  const frame = useRef(props);
  if (props.visible) frame.current = props;
  return <MessageActionMenuContent {...(props.visible ? props : frame.current)} visible={props.visible} onClose={props.onClose} onExitComplete={props.onExitComplete} />;
}

function ContextSurface({ frame, origin, progress, bubble = false, children, testID }: { testID?: string; frame: ViewStyle; origin: MenuAnchor; progress: SharedValue<number>; bubble?: boolean; children: ReactNode }) {
 const reduced = useReducedMotion();
 const left = Number(frame.left), top = Number(frame.top), width = Number(frame.width), height = Number(frame.height);
 const animation = useAnimatedStyle(() => {
  const p = progress.value, clamped = Math.max(0, Math.min(1, p));
  const dx = bubble ? origin.x - left : origin.x + origin.width/2 - left - width/2;
  const dy = bubble ? origin.y - top : origin.y + origin.height/2 - top - height/2;
  return { opacity: bubble ? 1 : Math.min(1, clamped / .12), transform: reduced ? [] : [{translateX:dx*(1-p)},{translateY:dy*(1-p)}, {scaleX:bubble?1:Math.min(1,origin.width/Math.max(1,width))*(1-p)+p}, {scaleY:bubble?1:Math.min(1,origin.height/Math.max(1,height))*(1-p)+p}] };
 });
 return <Animated.View testID={testID} style={[{position:'absolute'},frame,animation]}>{children}</Animated.View>;
}
