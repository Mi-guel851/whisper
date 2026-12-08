import { borderlessPopupStyle } from "@/lib/popupChrome";
import { MorphSheet } from "@/components/MorphSheet";
import { usePopupFade } from "@/lib/popupAnim";
import { cancelAnimation } from "react-native-reanimated";
import { MotionPresence } from "@/components/SpringModal";
import { PopupBackdrop } from "@/components/PopupBackdrop";
import { router } from "expo-router";
import { AI_DESTINATIONS, type AiPostContext, type AiAction, type AiSource } from "../../shared/aiContext";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { AiPostSources } from "@/components/AiPostSources";
import { aiChatViewport } from "../../shared/aiChatLayout";
import { claimKeyboardLift } from "@/lib/keyboardLift";
import { SparkTextInput } from "@/components/ui/SparkTextInput";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { LinearGradient } from "expo-linear-gradient";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Keyboard, Platform, useWindowDimensions, StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { SpringModal as Modal } from "@/components/SpringModal";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { COLORS, FILLS, GLASS, GRADIENT_COLORS, PALETTE_ID, RADIUS, useStyles } from "@/lib/theme";
import { WhispersAiLauncher } from "@/components/WhispersAiLauncher";
import { vibrate } from "@/lib/haptics";
import { safeErrorMessage } from "@/lib/errors";
import {
  AI_LIMITS,
  QUICK_QUESTIONS,
  askWhispersAi,
  type AiTurn,
} from "@/lib/whispersAi";

type Bubble = AiTurn & { id: string; failed?: boolean; actions?: AiAction[]; sources?: AiSource[] };

let bubbleSeq = 0;
const nextId = () => `ai-${++bubbleSeq}`;

export function parseAIMarkdown(
  text: string,
  strongStyle?: any,
  italicStyle?: any,
): ReactNode {
  if (!text) return null;
  const parts = text.split(/(\*\*[\s\S]+?\*\*|\*(?!\*)[^*\n]+?\*(?!\*))/g).filter(Boolean);
  return parts.map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return <Text key={`bold-${index}`} style={strongStyle}>{part.slice(2, -2)}</Text>;
    }
    if (part.startsWith("*") && part.endsWith("*") && !part.startsWith("**")) {
      return <Text key={`italic-${index}`} style={italicStyle}>{part.slice(1, -1)}</Text>;
    }
    return part;
  });
}

function MarkdownishText({
  content,
  style,
  strongStyle,
  italicStyle,
}: {
  content: string;
  style: any;
  strongStyle: any;
  italicStyle: any;
}) {
  return (
    <Text style={style}>
      {parseAIMarkdown(content, strongStyle, italicStyle)}
    </Text>
  );
}

/**
 * Whispers AI — the assistant, as a panel that grows out of its button.
 *
 * Shares the presentation and request contract of the web app's `components/ai/WhispersAiAssistant.tsx`. The
 * transcript stays in memory for the current signed-in session. Its surface
 * morphs from the initiating launcher or post action and reverses to that same
 * frozen origin; keyboard changes only resize the destination panel.
 */
export function WhispersAi({
  bottomOffset = 0,
  centered = false,
  showLauncher = true,
  open: openProp,
  onOpenChange,
  contextPage,
  postContext,
  onRemovePostContext,
}: {
  bottomOffset?: number;
  /** Center the launcher over the native dock (used by Activity). */
  centered?: boolean;
  /** Render the floating sparkle launcher (default true — the feed's corner button). */
  showLauncher?: boolean;
  /** Controlled open state. When omitted the panel manages itself, exactly as before. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Fixed, non-identifying route label. Unknown routes send no page context. */
  contextPage?: string;
  postContext?: AiPostContext | null;
  onRemovePostContext?: () => void;
}) {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const [keyboardTop, setKeyboardTop] = useState<number | null>(null);
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const { mounted, progress, finishExit } = usePopupFade(open, true);
  const setOpen = useCallback(
    (value: boolean) => {
      setOpenState(value);
      onOpenChange?.(value);
    },
    [onOpenChange]
  );
  const openSource = useCallback((postId: string) => {
    setOpen(false);
    router.push({ pathname: "/whisper-detail", params: { postId } });
  }, [setOpen]);
  useEffect(() => {
    if (!open && !mounted) { setKeyboardTop(null); return; }
    const release = claimKeyboardLift();
    const metrics = Keyboard.metrics?.();
    if (metrics?.screenY) setKeyboardTop(metrics.screenY);
    const show = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillChangeFrame" : "keyboardDidShow", event => {
      const top = event.endCoordinates.screenY;
      setKeyboardTop(top > 0 ? top : Math.max(0, windowHeight - event.endCoordinates.height));
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => setKeyboardTop(null));
    return () => { show.remove(); hide.remove(); release(); };
  }, [open, mounted, windowHeight]);
  const viewport = aiChatViewport(windowHeight, insets.top, insets.bottom, keyboardTop);
  const [draft, setDraft] = useState(postContext ? "Help me understand this post" : "");
  const inFlight = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{ message: string; retryable: boolean } | null>(null);

  const listRef = useRef<FlashListRef<Bubble>>(null);
  const retryRef = useRef<string | null>(null);
  const bubblesRef = useRef<Bubble[]>([]);

  useEffect(() => {
    bubblesRef.current = bubbles;
  }, [bubbles]);
  useEffect(() => {
    const index = bubbles.length - 1;
    if (index < 0) return;
    if (bubbles[index].role === "assistant") {
      void listRef.current?.scrollToIndex({ index, viewPosition: 0, animated: true }).catch(() => {});
    } else listRef.current?.scrollToEnd({ animated: true });
  }, [bubbles]);

  /* The assistant is a centered native glass dialog, not a bottom sheet. */
  const backdropStyle = useAnimatedStyle(() => ({ opacity: progress.value * 0.9 }));


  /* Three dots breathing while the answer is in flight. */
  const pulse = useSharedValue(0.35);
  useEffect(() => {
    if (!pending) return;
    pulse.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 520, easing: Easing.inOut(Easing.quad) }),
        withTiming(0.35, { duration: 520, easing: Easing.inOut(Easing.quad) })
      ),
      -1
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  
return () => { cancelAnimation(pulse); };
}, [pending]);

  const pulseStyle = useAnimatedStyle(() => ({ opacity: pulse.value }));

  const ask = useCallback(
    async (question: string) => {
      const trimmed = question.trim();
      if (!trimmed || inFlight.current) return;
      inFlight.current = true;

      const history = bubblesRef.current
        .filter((bubble) => !bubble.failed)
        .map(({ role, content }) => ({ role, content }));

      setBubbles((current) => [...current, { id: nextId(), role: "user", content: trimmed }]);
      setDraft("");
      setError(null);
      setPending(true);
      retryRef.current = trimmed;
      vibrate("tap");

      const result = await askWhispersAi({ message: trimmed, history, context: { ...(contextPage ? { page: contextPage } : {}), ...(postContext ? { postId: postContext.postId } : {}) } });

      if (!alive.current) return;
      inFlight.current = false;
      setPending(false);

      if (result.ok) {
        retryRef.current = null;
        setBubbles((current) => [
          ...current,
          { id: nextId(), role: "assistant", content: result.reply, actions: result.actions, sources: result.sources },
        ]);
        return;
      }

      setError({ message: result.message, retryable: result.retryable });
      if (!result.retryable) retryRef.current = null;
      vibrate("warning");
    },
    [contextPage, postContext]
  );

  const retry = () => {
    const question = retryRef.current;
    if (!question) return;
    /* The failed question is already in the transcript; asking again without
       removing it would leave the model with the same question twice. */
    setBubbles((current) => {
      const last = current[current.length - 1];
      return last && last.role === "user" ? current.slice(0, -1) : current;
    });
    void ask(question);
  };

  return <MotionPresence>{(
    <>
      {showLauncher ? (
        <WhispersAiLauncher bottomOffset={bottomOffset} centered={centered} onOpen={() => setOpen(true)} />
      ) : null}

      <Modal motion="none" backdrop={false} transparent visible={mounted} animationType="none" onRequestClose={() => setOpen(false)} statusBarTranslucent>
        <View pointerEvents={open ? "auto" : "none"} accessibilityElementsHidden={!open} importantForAccessibility={open ? "auto" : "no-hide-descendants"} style={borderlessPopupStyle([styles.root, { paddingTop: viewport.paddingTop, paddingBottom: viewport.paddingBottom }])}>
        <PopupBackdrop active={open} />
          <Animated.View style={borderlessPopupStyle([styles.backdrop, backdropStyle])}>
            <Pressable style={borderlessPopupStyle(StyleSheet.absoluteFill)} onPress={() => setOpen(false)} accessibilityLabel="Close" />
          </Animated.View>

          <View style={borderlessPopupStyle(styles.avoider)}>
            <MorphSheet visible={open} onExitComplete={finishExit} fill radius={RADIUS.xxl} style={{ width: "100%", maxWidth: 400, height: viewport.panelHeight }}>
            <View style={borderlessPopupStyle([styles.panel, { flex: 1, paddingBottom: 12 }])}>
              <View style={borderlessPopupStyle(styles.header)}>
                <LinearGradient
                  colors={GRADIENT_COLORS}
                  start={{ x: 0, y: 0.5 }}
                  end={{ x: 1, y: 0.5 }}
                  style={borderlessPopupStyle(styles.headerMark)}
                >
                  <Ionicons name="sparkles" size={17} color={COLORS.contrast} />
                </LinearGradient>

                <View style={borderlessPopupStyle(styles.headerText)}>
                  <Text style={styles.title}>Whispers AI</Text>
                  <Text style={styles.subtitle}>Your anonymous companion</Text>
                </View>

                <Pressable
                  onPress={() => setOpen(false)}
                  hitSlop={12}
                  accessibilityLabel="Close Whispers AI"
                >
                  <Ionicons name="close" size={22} color={COLORS.muted} />
                </Pressable>
              </View>

              {postContext && <View style={borderlessPopupStyle(styles.contextCard)}>
                <View style={borderlessPopupStyle({ flexDirection: "row", alignItems: "center", justifyContent: "space-between" })}><Text style={styles.quickText}>Discussing a public post</Text><Pressable onPress={onRemovePostContext} hitSlop={10} accessibilityRole="button" accessibilityLabel="Remove post context"><Ionicons name="close" size={18} color={COLORS.muted} /></Pressable></View>
                <Text style={styles.contextExcerpt} numberOfLines={2}>{postContext.excerpt || "Post without text"}</Text>
                <Pressable onPress={() => { setOpen(false); router.push({ pathname: "/whisper-detail", params: { postId: postContext.postId } }); }} accessibilityRole="button"><Text style={styles.retryText}>View post ↗</Text></Pressable>
              </View>}
              <FlashList

                drawDistance={600}
                ref={listRef}
                data={bubbles}
                keyExtractor={(item) => item.id}
                style={styles.transcriptList}
                contentContainerStyle={styles.transcript}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
                ItemSeparatorComponent={AiTurnSeparator}
                getItemType={item => item.role}
                maintainVisibleContentPosition={{ disabled: false }}
                ListEmptyComponent={
                  <View style={borderlessPopupStyle(styles.empty)}>
                    <Text style={styles.emptyTitle}>What can I help with?</Text>
                    <Text style={styles.emptyBody}>
                      Ask about a public post or find your way around Whisper ✨ Your private messages and account details stay private.
                    </Text>

                    <View style={borderlessPopupStyle(styles.quickRow)}>
                      {(postContext ? ["Summarize this post", "What do the replies say?", "Explain the main point"] : QUICK_QUESTIONS).map((question) => (
                        <Pressable
                          key={question}
                          onPress={() => void ask(question)}
                          style={borderlessPopupStyle(styles.quickChip)}
                          accessibilityRole="button"
                        >
                          <Text style={styles.quickText}>{question}</Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                }
                renderItem={({ item }) =>
                  item.role === "user" ? (
                    <View style={borderlessPopupStyle(styles.userRow)}>
                      <LinearGradient
                        colors={GRADIENT_COLORS}
                        start={{ x: 0, y: 0.5 }}
                        end={{ x: 1, y: 0.5 }}
                        style={borderlessPopupStyle(styles.userBubble)}
                      >
                        <Text style={styles.userText}>{item.content}</Text>
                      </LinearGradient>
                    </View>
                  ) : (
                    <View style={borderlessPopupStyle(styles.aiRow)}>
                      <View style={borderlessPopupStyle(styles.aiBubble)}>
                        <MarkdownishText
                          content={item.content}
                          style={styles.aiText}
                          strongStyle={styles.aiTextStrong}
                          italicStyle={styles.aiTextItalic}
                        />


                      </View>
                      <AiPostSources key={item.id} sources={item.sources ?? []} onOpen={openSource} />
                        {Boolean(item.actions?.length) && <View style={borderlessPopupStyle(styles.quickRow)}>{item.actions?.map(action => <Pressable key={action.destination} style={borderlessPopupStyle(styles.quickChip)} accessibilityRole="button" onPress={() => { setOpen(false); router.push(AI_DESTINATIONS[action.destination].native); }}><Text style={styles.quickText}>{AI_DESTINATIONS[action.destination].label} ↗</Text></Pressable>)}</View>}
                    </View>
                  )
                }
                ListFooterComponent={
                  pending ? (
                    <View style={borderlessPopupStyle(styles.aiRow)}>
                      <Animated.View style={borderlessPopupStyle([styles.aiBubble, styles.thinking, pulseStyle])}>
                        <Text style={styles.thinkingText}>Thinking…</Text>
                      </Animated.View>
                    </View>
                  ) : error ? (
                    <View style={borderlessPopupStyle(styles.errorRow)}>
                      <Ionicons name="alert-circle-outline" size={16} color={COLORS.warning} />
                      <Text style={styles.errorText}>{safeErrorMessage(error, "Whisper AI could not answer. Try again.")}</Text>
                      {error.retryable && retryRef.current && (
                        <Pressable onPress={retry} hitSlop={8} accessibilityRole="button">
                          <Text style={styles.retryText}>Retry</Text>
                        </Pressable>
                      )}
                    </View>
                  ) : null
                }
              />

              <View style={borderlessPopupStyle(styles.composer)}>
                <SparkTextInput
                  value={draft}
                  onChangeText={(value) => setDraft(value.slice(0, AI_LIMITS.MAX_QUESTION_CHARS))}
                  placeholder="Ask a question…"
                  placeholderTextColor={COLORS.subtle}
                  keyboardAppearance={GLASS.tint === "light" ? "light" : "dark"}
                  multiline
                  style={styles.input}
                />

                <Pressable
                  onPress={() => void ask(draft)}
                  disabled={!draft.trim() || pending}
                  style={borderlessPopupStyle([styles.send, (!draft.trim() || pending) && styles.sendOff])}
                  accessibilityLabel="Send"
                >
                  <LinearGradient
                    colors={GRADIENT_COLORS}
                    start={{ x: 0, y: 0.5 }}
                    end={{ x: 1, y: 0.5 }}
                    style={borderlessPopupStyle(styles.sendGradient)}
                  >
                    <Ionicons name="arrow-up" size={18} color={COLORS.contrast} />
                  </LinearGradient>
                </Pressable>
              </View>
            </View>
            </MorphSheet>
          </View>
        </View>
      </Modal>
    </>
  )}</MotionPresence>;
}

function AiTurnSeparator() { return <View style={{ height: 14 }} />; }

const makeStyles = () => StyleSheet.create({
  contextCard: { marginHorizontal: 16, marginBottom: 8, padding: 12, borderRadius: 16, backgroundColor: FILLS[1], gap: 6 },
  contextExcerpt: { color: COLORS.muted, fontSize: 12, lineHeight: 17 },
  root: { flex: 1, justifyContent: "center", alignItems: "center", paddingHorizontal: 18 },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: "transparent" },
  avoider: { flex: 1, width: "100%", justifyContent: "center", alignItems: "center" },
  panel: {
    width: "100%",
    maxWidth: 400,
    minHeight: 0,
    borderRadius: RADIUS.xxl,
    borderWidth: 1,
    borderColor: GLASS.border,
    overflow: "hidden",
    backgroundColor: PALETTE_ID === "mono" ? "#000000" : GLASS.tint === "dark" ? COLORS.surfaceSolid : "#ffffff",
  },

  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  headerMark: { width: 36, height: 36, borderRadius: RADIUS.sm, alignItems: "center", justifyContent: "center" },
  headerText: { flex: 1 },
  title: { color: COLORS.text, fontSize: 15, fontWeight: "800" },
  subtitle: { color: COLORS.muted, fontSize: 12, marginTop: 2 },

  transcriptList: { flex: 1, minHeight: 0 },
  transcript: { paddingHorizontal: 16, paddingVertical: 16 },
  empty: { paddingTop: 6 },
  emptyTitle: { color: COLORS.text, fontSize: 16, fontWeight: "800" },
  emptyBody: { color: COLORS.muted, fontSize: 13, lineHeight: 19, marginTop: 6 },
  quickRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 14 },
  quickChip: {
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: FILLS[1],
    borderRadius: RADIUS.pill,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  quickText: { color: COLORS.text, fontSize: 12.5, fontWeight: "600" },

  userRow: { width: "100%", alignItems: "flex-end" },
  userBubble: { maxWidth: "86%", borderRadius: 18, borderBottomRightRadius: 6, paddingHorizontal: 14, paddingVertical: 10 },
  userText: { color: COLORS.contrast, fontSize: 14, fontWeight: "700", lineHeight: 20 },

  aiRow: { width: "100%", alignItems: "flex-start" },
  aiBubble: {
    maxWidth: "92%",
    borderRadius: 18,
    borderBottomLeftRadius: 6,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: PALETTE_ID === "mono" ? "#16181c" : GLASS.tint === "dark" ? "#251a31" : "#f8f9fd",
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  aiText: { color: COLORS.text, fontSize: 14, lineHeight: 21 },
  aiTextStrong: { color: COLORS.text, fontWeight: "800" },
  aiTextItalic: { fontStyle: "italic" },
  thinking: { opacity: 0.7, marginTop: 14 },
  thinkingText: { color: COLORS.muted, fontSize: 13, fontStyle: "italic" },

  errorRow: { marginTop: 14, flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4 },
  errorText: { color: COLORS.warning, fontSize: 12.5, flex: 1, lineHeight: 18 },
  retryText: { color: COLORS.cyan, fontSize: 12.5, fontWeight: "800" },

  composer: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 10,
    paddingHorizontal: 14,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  input: {
    flex: 1,
    maxHeight: 110,
    color: COLORS.text,
    fontSize: 14.5,
    lineHeight: 20,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: FILLS[1],
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  send: { borderRadius: 22, overflow: "hidden", marginBottom: 2 },
  sendOff: { opacity: 0.45 },
  sendGradient: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
});


