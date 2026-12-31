import { nativeRouteForWhisperUrl } from "../../shared/appLinkRouting";
import { MorphSheet } from "@/components/MorphSheet";
import { borderlessPopupStyle } from "@/lib/popupChrome";
import { MotionPresence } from "@/components/SpringModal";
import { PopupBackdrop } from "@/components/PopupBackdrop";
import { useCallPriority } from "@/lib/useCallPriority";
import { Linking, useWindowDimensions, ScrollView, StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { SpringModal as Modal } from "@/components/SpringModal";
import { LoadingImage } from "@/components/LoadingImage";
import { LinearGradient } from "expo-linear-gradient";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { router, usePathname } from "expo-router";
import { useEffect, useRef, useState } from "react";
import Animated from "react-native-reanimated";

import { usePopupFade } from "@/lib/popupAnim";
import { useAnnouncements, type Announcement } from "@/lib/announcements";
import { vibrate } from "@/lib/haptics";
import { COLORS, FILLS, GLASS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, RADIUS, useStyles, type ThemeColors } from "@/lib/theme";
import { isTermsPromptOpen, isIntroPromptPending, setAnnouncementPromptOpen, subscribePromptState } from "@/lib/promptBus";
import { safeErrorMessage } from "@/lib/errors";

/**
 * The announcement prompt — the native port of the web app's
 * `components/AnnouncementPrompt.tsx`, mounted in the root layout.
 *
 * One at a time (the queue in `useAnnouncements`), a small modal that names
 * its kind, carries the message — and for a poll, the voting UI with the
 * viewer's option highlighted and live counts. A CTA opens its destination
 * (internal routes navigate; web links open in the browser). Dismiss is the
 * button or a backdrop tap, like every other popup, over the global scrim.
 */

/**
 * Per-kind presentation. The accent is stored as a THEME TOKEN KEY, not a
 * colour: a module-scope `COLORS.info` is read once at import — before the
 * palette has been applied — and freezes the dark values into the light theme
 * (the 2026-10-06 white-theme bug: cyan icons on a white card). Resolving
 * `COLORS[meta.colorKey]` inside render picks up whichever palette is live.
 */
const KIND_META: Record<
  Announcement["kind"],
  { icon: keyof typeof Ionicons.glyphMap; label: string; colorKey: keyof ThemeColors }
> = {
  info: { icon: "information-circle", label: "Whisper update", colorKey: "info" },
  cta: { icon: "megaphone", label: "New on Whisper", colorKey: "violet" },
  poll: { icon: "bar-chart", label: "Your vote", colorKey: "cyan" },
  maintenance: { icon: "construct", label: "Scheduled maintenance", colorKey: "warning" },
};

export default function AnnouncementPrompt() {
  const callBusy = useCallPriority();
  const styles = useStyles(makeStyles);
  const viewport = useWindowDimensions();
  const pathname = usePathname();
  const { current: queued, voting, dismiss, vote } = useAnnouncements();
  const [voteError, setVoteError] = useState<{ id: string; text: string } | null>(null);
  const [introPending, setIntroPending] = useState(isIntroPromptPending() || isTermsPromptOpen());

  useEffect(() => subscribePromptState(() => setIntroPending(isIntroPromptPending() || isTermsPromptOpen())), []);

  /* A ban route is a hard stop. Keep the queued announcement in memory so it
     can be offered after an allowed return, but never stack it over the ban
     explanation or its support actions. */
  const fadeVisible = !!queued && !introPending && !callBusy && pathname !== "/banned";
  useEffect(() => {
    setAnnouncementPromptOpen(fadeVisible);
    return () => setAnnouncementPromptOpen(false);
  }, [fadeVisible]);
  const { mounted, backdropStyle, finishExit } = usePopupFade(fadeVisible, true);
  /* The 90ms fade-out renders after the queue has already moved on — hold
     the last announcement so the closing frame never goes blank. */
  const staleRef = useRef<Announcement | null>(null);
  if (queued) staleRef.current = queued;
  const shown = queued ?? staleRef.current;
  if (!mounted || !shown) return <MotionPresence>{null}</MotionPresence>;

  const meta = KIND_META[shown.kind] ?? KIND_META.info;
  const metaColor = COLORS[meta.colorKey];
  const voted = shown.my_vote !== null && shown.my_vote !== undefined;
  const total = Math.max(shown.total_votes ?? 0, 0);
  const hasCta = Boolean(shown.cta_label && shown.cta_href);

  const handleCta = () => {
    const href = shown.cta_href;
    dismiss(shown.id);
    if (!href) return;
    /* Server-authored hrefs are untrusted navigation: map internal paths
       through the same translator as deep links (web-vocabulary paths like
       /people/<id> become native routes), allowlist known native prefixes,
       and only ever open https externally. */
    if (href.startsWith("/")) {
      const mapped = nativeRouteForWhisperUrl(`https://whi-sper.me${href}`);
      if (mapped) { router.push(mapped as never); return; }
      const allowed = ["/coins", "/settings", "/friends", "/inbox", "/notifications", "/discover", "/profile", "/help", "/premium"];
      if (allowed.some((prefix) => href === prefix || href.startsWith(`${prefix}?`) || href.startsWith(`${prefix}/`))) {
        router.push(href as never);
      }
      return;
    }
    const route = nativeRouteForWhisperUrl(href);
    if (route) {
      router.push(route as never);
      return;
    }
    if (href.startsWith("https://")) void Linking.openURL(href).catch(() => {});
  };

  const handleVote = async (optionIndex: number) => {
    setVoteError(null);
    vibrate("tap");
    const result = await vote(shown.id, optionIndex);
    if (!result.ok) setVoteError({ id: shown.id, text: safeErrorMessage(result.error, "Couldn't record that vote.") });
  };

  return <MotionPresence>{(
    <Modal motion="none" backdrop={false} transparent visible={mounted} animationType="none" onRequestClose={() => dismiss(shown.id)}>
      <View style={borderlessPopupStyle(styles.scrim)}>
        <PopupBackdrop active={fadeVisible} />
        <Animated.View style={borderlessPopupStyle([styles.backdrop, backdropStyle])}>

          <Pressable style={borderlessPopupStyle(StyleSheet.absoluteFill)} onPress={() => dismiss(shown.id)} accessibilityRole="button" accessibilityLabel="Dismiss announcement" />
        </Animated.View>
        <MorphSheet visible={fadeVisible} onExitComplete={finishExit} style={{ width: "100%", maxWidth: 440 }}>
        <View style={borderlessPopupStyle([styles.card, { maxHeight: viewport.height * .8 }])}>

          <ScrollView contentContainerStyle={styles.cardContent} showsVerticalScrollIndicator={false} bounces={false}>
          {shown.image_url ? (
            <View style={borderlessPopupStyle(styles.imageFrame)}>
              <LoadingImage uri={shown.image_url} style={styles.image} contentFit="contain" accessible={false} accessibilityIgnoresInvertColors />
            </View>
          ) : null}

          <View style={borderlessPopupStyle(styles.accentHead)}>
            <View style={borderlessPopupStyle([styles.accentMark, { backgroundColor: `${metaColor}1f` }])}>
              <Ionicons name={meta.icon} size={18} color={metaColor} />
            </View>
            <Text style={[styles.accentLabel, { color: metaColor }]}>{meta.label}</Text>
          </View>

          <Text style={styles.title}>{shown.title}</Text>
          <Text style={styles.body}>{shown.body}</Text>

          {shown.kind === "poll" && shown.poll_options.length > 0 ? (
            <View style={borderlessPopupStyle(styles.poll)}>
              {shown.poll_options.map((option, index) => {
                const count = shown.vote_counts?.[index] ?? 0;
                const pct = total > 0 ? Math.round((count / total) * 100) : 0;
                const mine = shown.my_vote === index;
                return (
                  <Pressable
                    key={index}
                    disabled={voting || voted}
                    onPress={() => void handleVote(index)}
                    style={borderlessPopupStyle(({ pressed }) => [styles.pollRow, mine && styles.pollRowMine, pressed && { opacity: 0.85 }])}
                    accessibilityRole={voted ? "text" : "radio"}
                    accessibilityState={{ disabled: voted || voting, selected: mine }}
                    accessibilityLabel={voted ? `${option}, ${pct} percent${mine ? ", your vote" : ""}` : `Vote for ${option}`}
                  >
                    {voted && <View pointerEvents="none" style={borderlessPopupStyle([styles.pollBar, { width: `${pct}%`, backgroundColor: mine ? COLORS.violet : FILLS[3] }])} />}
                    <View style={borderlessPopupStyle(styles.pollRowInner)}>
                      {mine ? (
                        <LinearGradient colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={borderlessPopupStyle(styles.selectedMark)}>
                          <Ionicons name="checkmark" size={14} color={COLORS.contrast} />
                        </LinearGradient>
                      ) : (
                        <View style={borderlessPopupStyle(styles.emptyMark)} />
                      )}
                      <View style={borderlessPopupStyle(styles.pollTextGroup)}>
                        <Text style={[styles.pollText, mine && styles.pollTextMine]}>{option}</Text>
                        {mine && <Text style={styles.yourVote}>Your vote</Text>}
                      </View>
                      {voted && <Text style={styles.pollCount}>{pct}%</Text>}
                    </View>
                  </Pressable>
                );
              })}
              <Text style={styles.pollMeta}>
                {voted ? `${total} ${total === 1 ? "vote" : "votes"}` : voting ? "Recording…" : "One vote per person"}
              </Text>
            </View>
          ) : null}

          {voteError?.id === shown.id ? <Text style={styles.error}>{voteError.text}</Text> : null}

          {/* Actions stack instead of splitting the row: the old layout was a
              half-width gradient CTA fighting a right-aligned "Got it" pill,
              with an invisible spacer when there was no CTA — the scattered
              bottom edge the 2026-10-06 note complained about. A CTA gets the
              full width, with the acknowledgement as a quiet text button
              underneath; a plain announcement gets one full-width "Got it". */}
          {hasCta ? (
            <View style={borderlessPopupStyle(styles.actions)}>
              <Pressable
                onPress={() => {
                  vibrate("tap");
                  handleCta();
                }}
                style={borderlessPopupStyle(({ pressed }) => [styles.cta, pressed && { opacity: 0.9 }])}
                accessibilityRole="button"
                accessibilityLabel={shown.cta_label ?? "Open"}
              >
                <LinearGradient pointerEvents="none" colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={borderlessPopupStyle(StyleSheet.absoluteFill)} />
                <Text style={styles.ctaText}>{shown.cta_label}</Text>
                <Ionicons name="arrow-forward" size={15} color={COLORS.contrast} />
              </Pressable>
              <Pressable
                onPress={() => {
                  vibrate("tap");
                  dismiss(shown.id);
                }}
                hitSlop={8}
                style={borderlessPopupStyle(({ pressed }) => [styles.dismissRow, pressed && { opacity: 0.7 }])}
                accessibilityRole="button"
                accessibilityLabel="Dismiss announcement"
              >
                <LinearGradient pointerEvents="none" colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={borderlessPopupStyle(StyleSheet.absoluteFill)} />
                <Text style={styles.dismissLabel}>Maybe later</Text>
              </Pressable>
            </View>
          ) : (
            <Pressable
              onPress={() => {
                vibrate("tap");
                dismiss(shown.id);
              }}
              style={borderlessPopupStyle(({ pressed }) => [styles.dismiss, pressed && { opacity: 0.85 }])}
              accessibilityRole="button"
              accessibilityLabel="Dismiss announcement"
            >
              <Text style={styles.dismissText}>Got it</Text>
            </Pressable>
          )}
          </ScrollView>
        </View></MorphSheet>
      </View>
    </Modal>
  )}</MotionPresence>;
}

const makeStyles = () =>
  StyleSheet.create({
    scrim: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      padding: 24,
    },
    backdrop: {
      ...StyleSheet.absoluteFill,
      backgroundColor: "transparent",
    },
    card: {
      width: "100%",
      maxWidth: 440,
      maxHeight: "85%",
      borderRadius: RADIUS.xl,
      borderWidth: 1,
      borderColor: COLORS.border,
      /* Keep labels on one opaque card; only the page behind it is blurred. */
      backgroundColor: COLORS.surfaceSolid,
      overflow: "hidden",
    },
    cardContent: { padding: 20, gap: 14 },
    glass: {
      ...StyleSheet.absoluteFill,
      borderRadius: RADIUS.xl,
    },
    accentHead: { flexDirection: "row", alignItems: "center", gap: 9 },
    accentMark: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
    },
    accentLabel: { fontSize: 11, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.9 },
    title: { color: COLORS.text, fontSize: 17.5, fontWeight: "900", lineHeight: 23 },
    body: { color: COLORS.muted, fontSize: 13.5, lineHeight: 20 },
    /* A bounded, padded canvas for square icons and wide logos alike. A cover
       crop cut off the square ghost in a 16:9 box on small phones. */
    imageFrame: {
      width: "100%", height: 172, maxWidth: 360, alignSelf: "center",
      padding: 12, borderRadius: RADIUS.md, overflow: "hidden",
      backgroundColor: FILLS[1], borderWidth: 1, borderColor: COLORS.border,
    },
    image: { width: "100%", height: "100%" },

    poll: { gap: 9, paddingTop: 2 },
    pollRow: {
      minHeight: 50, borderRadius: RADIUS.md, overflow: "hidden",
      borderWidth: 1, borderColor: COLORS.border, backgroundColor: FILLS[1],
    },
    pollRowMine: { borderColor: COLORS.violet },
    pollBar: { position: "absolute", left: 0, top: 0, bottom: 0, opacity: 0.18 },
    pollRowInner: {
      flexDirection: "row", alignItems: "center", gap: 11,
      paddingVertical: 11, paddingHorizontal: 12,
    },
    selectedMark: {
      width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center",
      overflow: "hidden",
    },
    emptyMark: {
      width: 24, height: 24, borderRadius: 12,
      borderWidth: 1, borderColor: COLORS.border, backgroundColor: FILLS[1],
    },
    pollTextGroup: { flex: 1, minWidth: 0, gap: 2 },
    pollText: { color: COLORS.text, fontSize: 13, fontWeight: "700", lineHeight: 18 },
    pollTextMine: { fontWeight: "800" },
    yourVote: { color: COLORS.violet, fontSize: 10, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.75 },
    /* Fixed width and tabular figures align totals even on long options. */
    pollCount: { color: COLORS.muted, fontSize: 12, fontWeight: "800", fontVariant: ["tabular-nums"], width: 42, textAlign: "right" },
    pollMeta: { color: COLORS.subtle, fontSize: 11.5, fontWeight: "700", textAlign: "center", paddingTop: 3 },

    error: { color: COLORS.danger, fontSize: 12.5, fontWeight: "700" },

    actions: { gap: 6 },
    cta: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      width: "100%",
      height: 46,
      borderRadius: RADIUS.pill,
      overflow: "hidden",
    },
    ctaText: { color: COLORS.contrast, fontSize: 14, fontWeight: "900" },
    dismiss: {
      width: "100%",
      height: 44,
      borderRadius: RADIUS.pill,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: FILLS[2],
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    dismissText: { color: COLORS.text, fontSize: 14, fontWeight: "800" },
    dismissRow: { alignSelf: "stretch", minHeight: 44, borderRadius: 999, overflow: "hidden", alignItems: "center", justifyContent: "center", paddingVertical: 10, paddingHorizontal: 16 },
    dismissLabel: { color: COLORS.contrast, fontSize: 13, fontWeight: "700" },
  });
