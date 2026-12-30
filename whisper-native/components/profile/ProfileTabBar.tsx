import { useLocalePreferences } from "@/lib/localePreferences";
import { detectLanguage } from "../../../shared/language";
import { readableLanguage } from "../../../shared/localePreferences";
import { openAiForPost } from "../../../shared/aiContext";
import { ProfileSurface } from "@/components/profile/ProfileSurface";
import LinkifiedText from "@/components/LinkifiedText";
import { translatePublicPost } from "@/lib/feedTranslation";
import { PostActionIcon } from "@/components/feed/PostActionIcon";
import { PhotoWhisper } from "@/components/feed/PhotoWhisper";
import { useSessionIdentity } from "@/lib/session";
import { publicFeedPhotoUrl } from "@/lib/feed";
import { LinearGradient } from "expo-linear-gradient";
import { usePostViewCount } from "@/lib/useFeedImpressions";
import React from "react";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { LikeBurst, LikeBurstLayer, LikeBurstProvider } from "@/components/feed/LikeBurst";
import { Avatar } from "@/components/Avatar";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { TimelineImage } from "@/components/TimelineImage";
import { StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";

import { FrostPanel } from "@/components/glass/FrostPanel";
import { formatCount, timeAgo } from "@/lib/format";
import { vibrate } from "@/lib/haptics";
import { COLORS, GRADIENT_COLORS, useStyles, SPRINGS } from "@/lib/theme";
import { useAnonName } from "@/lib/identity";
import type { FeedPost } from "@/lib/types";


/**
 * The profile content chrome: the tab bar and the compact card the tabs render.
 *
 * THE TAB BAR — a single pill with four segments (Whispers / Replies / Saved /
 * Media). Switching is a press, not a navigation, so content swaps in place
 * under the same scroll position root. The active segment is a brand-cyan
 * wash with a brand-cyan hairline and the theme's own ink — the same
 * wash-plus-accent treatment the public profile's tabs wear on the web.
 *
 * THE GRID CARD — the profile's compact rendering of a whisper: the body at
 * four lines maximum, a footer of the two counts that matter (reactions and
 * replies), and two gestures:
 *
 *   tap          → the whisper's thread (`/whisper-detail`)
 *   long-press   → the owner's menu (share, delete) on your own profile
 *
 * Replies render the same card under a reply attribution header with a native
 * return icon, so a reply is recognisable without opening it. Media renders as a three-column cell
 * that opens the same thread, where the photo's claim/unlock flow lives.
 */

export type ProfileTabKey = "whispers" | "replies" | "saved" | "media";

export const PROFILE_TABS: { key: ProfileTabKey; label: string }[] = [
  { key: "whispers", label: "Whispers" },
  { key: "replies", label: "Replies" },
  { key: "saved", label: "Saved" },
  { key: "media", label: "Media" },
];

/** How long after press-out a press-in switch may still be cancelled. RN
 * dispatches onPress immediately after onPressOut for a completed tap, so a
 * switch with no onPress inside this window was a scroll/drag-off cancel. */
const PRESS_CANCEL_WINDOW_MS = 60;

export const ProfileTabBar = React.memo(function ProfileTabBar({
  active,
  appearance = "default",
  tabs = PROFILE_TABS,
  onChange,
  onPressInTab,
}: {
  active: ProfileTabKey;
  appearance?: "own" | "default";
  tabs?: { key: ProfileTabKey; label: string }[];
  onChange: (key: ProfileTabKey) => void;
  /** Fired the moment a finger lands on a tab (and on accessibility
   * activation), before the switch paints — the screen warms that tab's
   * content here, e.g. media-grid thumbnails. */
  onPressInTab?: (key: ProfileTabKey) => void;
}) {
  const styles = useStyles(makeStyles);
  /* SWITCH ON PRESS-IN, CANCEL ON SCROLL. Waiting for press-out made every
     tab change feel a finger-lift late; switching on press-in paints the new
     tab under the finger. The one unsafe case is a touch that turns into a
     scroll (or drags off the segment): RN then terminates the press —
     onPressOut fires, onPress never does — so a switch that sees press-out
     without a following onPress reverts to the tab it came from. A completed
     tap dispatches onPress right after onPressOut and keeps the switch.
     Accessibility activation (VoiceOver/TalkBack) fires onPress with no
     press-in at all, so onPress remains a full switch path of its own. */
  const activeRef = React.useRef(active);
  activeRef.current = active;
  const pressRef = React.useRef<{ key: ProfileTabKey; from: ProfileTabKey; switched: boolean; completed: boolean } | null>(null);
  const cancelTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(() => () => { if (cancelTimer.current) clearTimeout(cancelTimer.current); }, []);
  const clearCancelTimer = () => {
    if (cancelTimer.current) { clearTimeout(cancelTimer.current); cancelTimer.current = null; }
  };
  const switchTo = (key: ProfileTabKey) => {
    vibrate("tap");
    onPressInTab?.(key);
    onChange(key);
  };
  const handlePressIn = (key: ProfileTabKey) => {
    clearCancelTimer();
    const from = activeRef.current;
    pressRef.current = { key, from, switched: false, completed: false };
    if (key === from) return;
    pressRef.current.switched = true;
    switchTo(key);
  };
  const handlePressOut = (key: ProfileTabKey) => {
    const press = pressRef.current;
    if (!press || press.key !== key || !press.switched || press.completed) return;
    clearCancelTimer();
    cancelTimer.current = setTimeout(() => {
      cancelTimer.current = null;
      /* Only revert a switch that is still the visible one: a newer press or
         a programmatic change has already taken the screen elsewhere. */
      if (pressRef.current === press && !press.completed && activeRef.current === press.key) {
        pressRef.current = null;
        onChange(press.from);
      }
    }, PRESS_CANCEL_WINDOW_MS);
  };
  const handlePress = (key: ProfileTabKey) => {
    const press = pressRef.current;
    if (press && press.key === key && press.switched) {
      /* The press-in already switched; this onPress is the tap completing,
         which is what keeps the switch from being cancelled above. */
      press.completed = true;
      clearCancelTimer();
      pressRef.current = null;
      return;
    }
    pressRef.current = null;
    if (key === activeRef.current) return;
    switchTo(key);
  };

  return (
    <ProfileSurface radius={18} enabled={appearance === "own"}>
    <View style={[styles.wrap, appearance === "own" && { borderRadius: 18, borderWidth: 0, backgroundColor: COLORS.surfaceSolid }]}>
      {appearance !== "own" ? <FrostPanel variant="subtle" pointerEvents="none" style={StyleSheet.absoluteFill} /> : null}
      {tabs.map((tab) => {
        const isActive = tab.key === active;
        return (
          <Pressable
            key={tab.key}
            onPressIn={() => handlePressIn(tab.key)}
            onPressOut={() => handlePressOut(tab.key)}
            onPress={() => handlePress(tab.key)}
            style={[styles.tab, isActive && appearance !== "own" && styles.tabActive, appearance === "own" && { minHeight: 40, borderRadius: 18, borderWidth: 0, backgroundColor: "transparent", overflow: "hidden" }]}
            accessibilityRole="tab"
            accessibilityState={{ selected: isActive }}
            accessibilityLabel={tab.label}
          >
            {isActive && appearance === "own" ? <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} pointerEvents="none" /> : null}
            <Text style={[styles.tabText, isActive && styles.tabTextActive, appearance === "own" && { fontSize: 14, fontWeight: "700" }, isActive && appearance === "own" && { color: COLORS.contrast }]} numberOfLines={1}>
              {tab.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
    </ProfileSurface>
  );
});

/**
 * THE PROFILE TIMELINE ROW — one whisper, full width, X's silhouette in
 * Whisper's materials.
 *
 * The old grid card was a gallery tile: four clamped lines, two counts, no
 * author, no actions, and a neighbour whose height it could not match. A
 * profile is a reading surface, so a row is:
 *
 *   pinned / reply attribution line (when either applies)
 *   header   avatar · display name · verified badge · @username · time · ⋯
 *   body     the whisper in full, "Show more" past eight lines — never a
 *            fixed height that cuts a sentence in half
 *   media    a compact photo tag row when the whisper carries a photo (the
 *            pixels themselves live behind the thread's claim/unlock flow)
 *   actions  reply · repost · like · views · bookmark · share, real counts
 *            and real viewer states, each a 44dp-class touch target
 *
 * A hairline under the row separates posts; nothing wraps the row in a
 * heavy rectangle, so a timeline scans as one column of writing.
 */
export const ProfilePostRow = React.memo(function ProfilePostRow({
  postId,
  body,
  quotedPost,
  onOpenQuote,
  created_at,
  likeCount = 0,
  replyCount = 0,
  repostCount = 0,
  viewCount = null,
  liked = false,
  reposted = false,
  saved = null,
  hasMedia = false,
  mediaPreview = null,
  ordinaryPhoto = false,
  header,
  headerIcon,
  pinned = false,
  avatarUrl,
  authorId,
  displayName,
  username,
  verified = false,
  expanded = false,
  onToggleExpanded,
  onPress,
  onMenu,
  onLike,
  onRepost,
  onBookmark,
  onShare,
}: {
  postId?: string;
  body: string;
  quotedPost?: FeedPost["quoted_post"];
  onOpenQuote?: () => void;
  created_at: string;
  likeCount?: number | null;
  replyCount?: number | null;
  repostCount?: number | null;
  /** Null where the deployment has no view counting — the slot hides. */
  viewCount?: number | null;
  liked?: boolean;
  reposted?: boolean;
  /** Null when the saves feature is absent — the bookmark hides. */
  saved?: boolean | null;
  hasMedia?: boolean;
  mediaPreview?: string | null;
  ordinaryPhoto?: boolean;
  /** Attribution line above the body ("Reply to @name"). */
  header?: string | null;
  headerIcon?: keyof typeof Ionicons.glyphMap;
  pinned?: boolean;
  avatarUrl?: string | null;
  authorId?: string | null;
  displayName?: string | null;
  username?: string | null;
  verified?: boolean;
  expanded?: boolean;
  onToggleExpanded?: () => void;
  onPress: () => void;
  onMenu?: () => void;
  onLike?: () => void;
  onRepost?: () => void;
  onBookmark?: () => void;
  onShare?: () => void;
}) {
  const liveViewCount = usePostViewCount(postId ?? "", viewCount ?? 0);
  const styles = useStyles(makeStyles);
  const burstHost = React.useRef<View>(null);
  const scale = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  const {locale:language,owner:translationOwner} = useLocalePreferences();
  const translationKey = JSON.stringify([translationOwner,postId, body, language]);
  const translationScope = React.useRef<string | null>(translationKey);
  translationScope.current = translationKey;
  React.useEffect(() => {
    setTranslation(null); setTranslationVisible(false); setTranslationFailed(false); setTranslating(false);
    return () => { if (translationScope.current === translationKey) translationScope.current = null; };
  }, [translationKey]);
  const [translation, setTranslation] = React.useState<string | null>(null);
  const [translating, setTranslating] = React.useState(false);
  const [translationFailed, setTranslationFailed] = React.useState(false);
  const [translationVisible, setTranslationVisible] = React.useState(false);
  const detected=React.useMemo(()=>detectLanguage(body),[body]);
  const showTranslation = !detected || !readableLanguage(detected,[language]);
  const translate = async () => {
    if (translating || !postId) return;
    if (translation) { setTranslationVisible(value => !value); return; }
    setTranslating(true); setTranslationFailed(false);
    const scope = translationKey;
    try { const text = await translatePublicPost(postId, body, language); if (translationScope.current === scope) { setTranslation(text); setTranslationVisible(true); } }
    catch { if (translationScope.current === scope) setTranslationFailed(true); }
    finally { if (translationScope.current === scope) setTranslating(false); }
  };
  const longBody = body.length > 280 || body.split("\n").length > 8;
  const { userId: viewerId } = useSessionIdentity();
  const name = useAnonName(authorId);
  const quotedName=useAnonName(quotedPost?.author_id);

  const action = (
    icon: keyof typeof Ionicons.glyphMap,
    count: number | null,
    active: boolean,
    activeColor: string,
    label: string,
    handler?: () => void
  ) =>
    handler ? (
      <Pressable
        key={label}
        onPress={() => {
          vibrate("tap");
          handler();
        }}
        hitSlop={{ top: 10, bottom: 10, left: 6, right: 10 }}
        style={styles.action}
        accessibilityRole="button"
        accessibilityLabel={label}
        springLike={label === "Like" ? active : undefined}
      >
        <View style={styles.heartWrap}>
          {label === "Like" ? <LikeBurst active={active} /> : null}
          <PostActionIcon name={icon} size={18} color={active ? activeColor : COLORS.subtle} />
        </View>
        {count !== null && count > 0 ? (
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={[styles.actionCount, active && { color: activeColor }]}>
            {formatCount(count)}
          </Text>
        ) : null}
      </Pressable>
    ) : count !== null ? (
      <View key={label} style={styles.action} accessibilityLabel={`${label}: ${count}`}>
        <PostActionIcon name={icon} size={18} color={active ? activeColor : COLORS.subtle} />
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={[styles.actionCount, active && { color: activeColor }]}>{formatCount(count)}</Text>
      </View>
    ) : null;

  return (
    <LikeBurstProvider hostRef={burstHost}>
    <View style={styles.row}>
    <View ref={burstHost} collapsable={false} style={styles.burstHost}>
      <Pressable
        onPress={() => {
          vibrate("tap");
          onPress();
        }}
        onPressIn={() => {  }}
        onPressOut={() => {  }}
        accessibilityRole="button"
        accessibilityLabel={[pinned ? "Pinned" : null, header, body].filter(Boolean).join(". ")}
      >
      <Animated.View style={[styles.rowInner, animatedStyle]}>
        {pinned ? (
          <View style={styles.pinnedRow}>
            <Ionicons name="pin" size={11} color={COLORS.cyan} />
            <Text style={styles.pinnedText} numberOfLines={1}>Pinned</Text>
          </View>
        ) : null}
        {header ? (
          <View style={styles.replyHeaderRow}>
            {headerIcon ? <Ionicons name={headerIcon} size={12} color={COLORS.cyan} /> : null}
            <Text style={styles.replyHeader} numberOfLines={1}>{header}</Text>
          </View>
        ) : null}

        {/* ── header ── */}
        <View style={styles.rowHeader}>
          <Avatar authorId={authorId} imageUrl={avatarUrl ?? undefined} size={42} ring />
          <View style={styles.rowHeaderText}>
            <View style={styles.rowHeaderLine}>
              <Text style={styles.rowName} numberOfLines={1}>{name}</Text>
              {verified ? <VerifiedBadge size={13} userId={authorId} /> : null}
              {Date.now() - Date.parse(created_at) < 86400000 ? <Text style={styles.rowMeta} numberOfLines={1}> · {timeAgo(created_at)}</Text> : null}
            </View>
          </View>
          {onMenu ? (
            <Pressable
              onPress={() => {
                vibrate("tap");
                onMenu();
              }}
              hitSlop={10}
              style={styles.rowMenu}
              accessibilityRole="button"
              accessibilityLabel="Post options"
            >
              <Ionicons name="ellipsis-horizontal" size={15} color={COLORS.subtle} />
            </Pressable>
          ) : null}
        </View>

        {/* ── body ── */}
        <Text style={styles.rowBody} numberOfLines={expanded || !longBody ? undefined : 8}>
          <LinkifiedText text={body} color={COLORS.text} />
        </Text>
        {longBody ? (
          <Pressable
            onPress={() => {
              vibrate("tap");
              onToggleExpanded?.();
            }}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={expanded ? "Show less" : "Show more"}
          >
            <Text style={styles.showMore}>{expanded ? "Show less" : "Show more"}</Text>
          </Pressable>
        ) : null}

        {showTranslation ? <Pressable onPress={() => void translate()} disabled={translating} accessibilityRole="button" accessibilityLabel="Translate post" style={styles.translateAction}>
          <Text style={styles.translateText}>{translating ? "Translating…" : translationFailed ? "Couldn't translate. Retry" : translationVisible ? "Hide translation" : "Translate post"}</Text>
        </Pressable> : null}
        {translationVisible && translation ? <Text style={styles.rowBody}>{translation}</Text> : null}
        {quotedPost ? <Pressable onPress={onOpenQuote} accessibilityRole="button" accessibilityLabel="Open quoted whisper"
          style={{marginLeft:54,backgroundColor:COLORS.card,borderRadius:12,padding:12,marginVertical:10}}>
          <Text style={{color:COLORS.muted,fontWeight:"700"}}>{quotedName}</Text>
          <Text numberOfLines={4} style={{color:COLORS.text,marginTop:5}}>{quotedPost.body}</Text>
        </Pressable> : null}
        {hasMedia && postId ? <View style={styles.postMedia}>
          <PhotoWhisper postId={postId} preview={mediaPreview} state="locked"
            isAuthor={viewerId === authorId} onOpen={onPress} onDoubleTapLike={onLike && !liked ? onLike : undefined}
            timelineUri={ordinaryPhoto ? publicFeedPhotoUrl(postId, 0, "feed") : null}
            ordinaryUri={ordinaryPhoto ? publicFeedPhotoUrl(postId) : null} />
        </View> : null}
      </Animated.View>
      </Pressable>

      {/* Actions sit outside the press scale so a like cannot squeeze the
          body text. The fountain still measures against the row host. */}
      <View style={styles.rowActions}>
        {postId && action("sparkles-outline", null, false, COLORS.cyan, "Ask Whisper AI about this post", () => openAiForPost(postId, body))}
        {action("chatbubble-outline", replyCount ?? 0, false, COLORS.cyan, "Replies", onPress)}
        {action("repeat", repostCount ?? 0, reposted, COLORS.success, "Repost", onRepost)}
        {action(liked ? "heart" : "heart-outline", likeCount, liked, COLORS.info, "Like", onLike)}
        {viewCount !== null && viewCount !== undefined
          ? action("bar-chart-outline", liveViewCount, false, COLORS.cyan, "Views")
          : null}
        {saved !== null
          ? action(saved ? "bookmark" : "bookmark-outline", null, saved, COLORS.cyan, "Save", onBookmark)
          : null}
        {action("share-social-outline", null, false, COLORS.cyan, "Share", onShare)}
      </View>
      <LikeBurstLayer />
    </View>
    </View>
    </LikeBurstProvider>
  );
});

/* Row styles live in makeStyles below (row, rowInner, rowHeader, ...). */

/** The media tab's three-column cell. Opens the thread, where the photo's
    view-once claim and unlock flow already live. */
export const MediaCell = React.memo(function MediaCell({ uri, fallbackUri, preview, onPress }: { uri: string | null; fallbackUri?: string; preview?: string | null; onPress: () => void }) {
  const styles = useStyles(makeStyles);
  const [failedUri, setFailedUri] = React.useState<string | null>(null);
  const source = failedUri === uri && fallbackUri ? fallbackUri : uri;

  return (
    <Pressable
      style={styles.mediaCell}
      onPress={() => {
        vibrate("tap");
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel="Open whisper"
    >
      <View style={{ flex: 1 }}>
        {uri ? (
          /* TimelineImage, not the LoadingImage decode gate: a grid cell is a
             recycled thumbnail, and the gate's per-cell skeleton pulse and
             display callback are JS work on the switch frame. The post's own
             image_preview rides as the placeholder, so the cell paints its
             blurred preview instantly while the grid thumbnail decodes. */
          <TimelineImage uri={source!} preview={preview && preview !== source ? preview : null} onError={() => { if (fallbackUri && source !== fallbackUri) setFailedUri(uri); }} style={styles.mediaImage} cachePolicy="memory-disk" contentFit="cover" />
        ) : (
          <View style={styles.mediaFallback}>
            <Ionicons name="image-outline" size={18} color={COLORS.subtle} />
          </View>
        )}
      </View>
    </Pressable>
  );
});

const makeStyles = () =>
  StyleSheet.create({
    wrap: {
      flexDirection: "row",
      backgroundColor: "transparent",
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 14,
      overflow: "hidden",
      padding: 4,
    },
    tab: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 7,
      paddingHorizontal: 2,
      borderRadius: 9,
      borderWidth: 1,
      borderColor: "transparent",
    },
    tabActive: {
      backgroundColor: COLORS.cyanSoft,
      borderColor: COLORS.cyan,
    },
    tabText: {
      color: COLORS.subtle,
      fontSize: 11,
      fontWeight: "600",
    },
    // The active chip keeps the theme's own ink and only gains weight — the web
    // never paints a tab label with the ramp.
    tabTextActive: {
      fontWeight: "800",
      color: COLORS.text,
    },

    /* THE TIMELINE ROW: full width, hairline under, nothing around. */
    row: {
      backgroundColor: "transparent",
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: COLORS.border,
      paddingHorizontal: 14,
      paddingVertical: 12,
      gap: 6,
      overflow: "visible",
    },
    burstHost: { overflow: "visible" },
    rowInner: { gap: 8 },
    rowHeader: { flexDirection: "row", alignItems: "center", gap: 12 },
    rowHeaderText: { flex: 1, minWidth: 0 },
    rowHeaderLine: { flexDirection: "row", alignItems: "center", flexWrap: "wrap" },
    rowName: {
      color: COLORS.text,
      fontSize: 14.5,
      fontWeight: "800",
      letterSpacing: -0.2,
      maxWidth: 180,
    },
    rowMeta: {
      color: COLORS.subtle,
      fontSize: 11.5,
      fontWeight: "500",
      flexShrink: 1,
    },
    rowMenu: {
      width: 30,
      height: 30,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 15,
    },
    rowBody: {
      marginLeft: 54,
      color: COLORS.text,
      fontSize: 15,
      lineHeight: 23,
      letterSpacing: -0.1,
    },
    showMore: {
      marginLeft: 54,
      color: COLORS.cyan,
      fontSize: 12,
      fontWeight: "700",
      marginTop: -2,
      alignSelf: "flex-start",
    },
    mediaTag: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      alignSelf: "flex-start",
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 9,
      paddingHorizontal: 8,
      paddingVertical: 4,
      backgroundColor: COLORS.cyanSoft,
    },
    mediaTagText: { color: COLORS.cyan, fontSize: 10.5, fontWeight: "700" },
    translateAction: { marginLeft: 54, paddingVertical: 6 },
    translateText: { color: COLORS.muted, fontSize: 12, fontWeight: "600" },
    postMedia: { marginLeft: 54, marginTop: 4 },
    rowActions: {
      flexWrap: "wrap",
      marginLeft: 54,
      minHeight: 36,
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      marginTop: 2,
      /* Spread the six slots across the row the way X does, so counts sit
         under the body's left edge and share lands at the right. */
      justifyContent: "space-between",
      paddingRight: 6,
    },
    action: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingVertical: 4,
      paddingHorizontal: 0,
      borderRadius: 0,
      backgroundColor: "transparent",
      minWidth: 0,
      overflow: "visible",
    },
    heartWrap: { width: 20, height: 20, alignItems: "center", justifyContent: "center", overflow: "visible" },
    actionCount: {
      color: COLORS.subtle,
      fontSize: 12,
      fontWeight: "600",
      fontVariant: ["tabular-nums"],
    },
    pinnedRow: { flexDirection: "row", alignItems: "center", gap: 4 },
    pinnedText: {
      color: COLORS.cyan,
      opacity: 0.85,
      fontSize: 10.5,
      fontWeight: "700",
      letterSpacing: 0.3,
    },
    replyHeaderRow: { flexDirection: "row", alignItems: "center", gap: 4, minWidth: 0 },
    replyHeader: {
      flex: 1,
      color: COLORS.cyan,
      opacity: 0.75,
      fontSize: 10.5,
      fontWeight: "600",
    },

    mediaCell: {
      flex: 1,
      aspectRatio: 1,
      borderRadius: 12,
      overflow: "hidden",
      backgroundColor: COLORS.card,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    mediaImage: {
      ...StyleSheet.absoluteFill,
    },
    mediaFallback: {
      ...StyleSheet.absoluteFill,
      alignItems: "center",
      justifyContent: "center",
    },
  });
