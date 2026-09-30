import { Image, Linking, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { router, usePathname } from "expo-router";
import { useEffect, useRef, useState } from "react";
import Animated from "react-native-reanimated";

import { POPUP_BLUR_METHOD, popupScrim } from "@/lib/blur";
import { usePopupFade } from "@/lib/popupAnim";
import { useAnnouncements, type Announcement } from "@/lib/announcements";
import { vibrate } from "@/lib/haptics";
import { COLORS, FILLS, GLASS, GLASS_LEVELS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, RADIUS, useStyles } from "@/lib/theme";
import { isIntroPromptPending, subscribePromptState } from "@/lib/promptBus";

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

const KIND_META: Record<
  Announcement["kind"],
  { icon: keyof typeof Ionicons.glyphMap; label: string; color: string }
> = {
  info: { icon: "information-circle", label: "Whisper update", color: COLORS.info },
  cta: { icon: "megaphone", label: "New on Whisper", color: COLORS.violet },
  poll: { icon: "bar-chart", label: "Your vote", color: COLORS.cyan },
  maintenance: { icon: "construct", label: "Scheduled maintenance", color: COLORS.warning },
};

export default function AnnouncementPrompt() {
  const styles = useStyles(makeStyles);
  const pathname = usePathname();
  const { current: queued, voting, dismiss, vote } = useAnnouncements();
  const [error, setError] = useState<string | null>(null);
  const [introPending, setIntroPending] = useState(isIntroPromptPending());

  useEffect(() => subscribePromptState(() => setIntroPending(isIntroPromptPending())), []);

  /* A ban route is a hard stop. Keep the queued announcement in memory so it
     can be offered after an allowed return, but never stack it over the ban
     explanation or its support actions. */
  const fadeVisible = !!queued && !introPending && pathname !== "/banned";
  const { mounted, backdropStyle, popStyle } = usePopupFade(fadeVisible);
  /* The 90ms fade-out renders after the queue has already moved on — hold
     the last announcement so the closing frame never goes blank. */
  const staleRef = useRef<Announcement | null>(null);
  if (queued) staleRef.current = queued;
  const shown = queued ?? staleRef.current;
  if (!mounted || !shown) return null;

  const meta = KIND_META[shown.kind] ?? KIND_META.info;
  const voted = shown.my_vote !== null && shown.my_vote !== undefined;
  const total = Math.max(shown.total_votes ?? 0, 0);

  const handleCta = () => {
    const href = shown.cta_href;
    dismiss(shown.id);
    if (!href) return;
    if (href.startsWith("/")) {
      router.push(href as never);
      return;
    }
    void Linking.openURL(href);
  };

  const handleVote = async (optionIndex: number) => {
    setError(null);
    vibrate("tap");
    const result = await vote(shown.id, optionIndex);
    if (!result.ok) setError(result.error ?? "Couldn't record that vote.");
  };

  return (
    <Modal transparent visible={mounted} animationType="none" onRequestClose={() => dismiss(shown.id)}>
      <View style={styles.scrim}>
        <Animated.View style={[styles.backdrop, backdropStyle]}>
          <BlurView intensity={36} tint={GLASS.tint} experimentalBlurMethod={POPUP_BLUR_METHOD} style={StyleSheet.absoluteFill} />
          <Pressable style={StyleSheet.absoluteFill} onPress={() => dismiss(shown.id)} accessibilityRole="button" accessibilityLabel="Dismiss announcement" />
        </Animated.View>
        <Animated.View style={[styles.card, popStyle]}>
          <BlurView
            intensity={80}
            tint={GLASS.tint}
            experimentalBlurMethod={POPUP_BLUR_METHOD}
            style={styles.glass}
          />
          <View style={styles.accentHead}>
            <View style={[styles.accentMark, { backgroundColor: `${meta.color}22` }]}>
              <Ionicons name={meta.icon} size={20} color={meta.color} />
            </View>
            <Text style={[styles.accentLabel, { color: meta.color }]}>{meta.label}</Text>
          </View>

          <Text style={styles.title}>{shown.title}</Text>
          <Text style={styles.body}>{shown.body}</Text>

          {shown.image_url ? (
            <Image source={{ uri: shown.image_url }} style={styles.image} resizeMode="cover" />
          ) : null}

          {shown.kind === "poll" && shown.poll_options.length > 0 ? (
            <View style={styles.poll}>
              {shown.poll_options.map((option, index) => {
                const count = shown.vote_counts?.[index] ?? 0;
                const share = total > 0 ? count / total : 0;
                const mine = shown.my_vote === index;
                return (
                  <Pressable
                    key={index}
                    disabled={voting}
                    onPress={() => void handleVote(index)}
                    style={({ pressed }) => [styles.pollRow, pressed && { opacity: 0.85 }]}
                    accessibilityRole="button"
                    accessibilityLabel={`Vote: ${option}`}
                  >
                    {voted ? (
                      <View style={styles.pollBarTrack}>
                        <View style={[styles.pollBar, { width: `${Math.round(share * 100)}%`, backgroundColor: mine ? COLORS.violet : FILLS[3] }]} />
                        <View style={styles.pollRowInner}>
                          <Ionicons
                            name={mine ? "checkmark-circle" : "ellipse-outline"}
                            size={15}
                            color={mine ? COLORS.violet : COLORS.subtle}
                          />
                          <Text style={[styles.pollText, mine && { color: COLORS.text, fontWeight: "800" }]} numberOfLines={1}>
                            {option}
                          </Text>
                          <Text style={styles.pollCount}>{total > 0 ? `${Math.round(share * 100)}%` : "—"}</Text>
                        </View>
                      </View>
                    ) : (
                      <View style={styles.pollRowInner}>
                        <Ionicons name="ellipse-outline" size={15} color={COLORS.subtle} />
                        <Text style={styles.pollText} numberOfLines={1}>
                          {option}
                        </Text>
                      </View>
                    )}
                  </Pressable>
                );
              })}
              {voted ? (
                <Text style={styles.pollMeta}>
                  {total} {total === 1 ? "vote" : "votes"}
                </Text>
              ) : (
                <Text style={styles.pollMeta}>Tap an option to vote</Text>
              )}
            </View>
          ) : null}

          {error ? <Text style={styles.error}>{error}</Text> : null}

          <View style={styles.actions}>
            {shown.kind === "cta" && shown.cta_label ? (
              <Pressable
                onPress={() => {
                  vibrate("tap");
                  handleCta();
                }}
                style={({ pressed }) => [styles.cta, pressed && { opacity: 0.9 }]}
                accessibilityRole="button"
                accessibilityLabel={shown.cta_label}
              >
                <LinearGradient pointerEvents="none" colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={StyleSheet.absoluteFill} />
                <Text style={styles.ctaText}>{shown.cta_label}</Text>
                <Ionicons name="arrow-forward" size={15} color={COLORS.contrast} />
              </Pressable>
            ) : (
              <View style={styles.ctaSpacer} />
            )}
            <Pressable
              onPress={() => {
                vibrate("tap");
                dismiss(shown.id);
              }}
              style={({ pressed }) => [styles.dismiss, pressed && { opacity: 0.85 }]}
              accessibilityRole="button"
              accessibilityLabel="Dismiss announcement"
            >
              <Text style={styles.dismissText}>Got it</Text>
            </Pressable>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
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
      ...StyleSheet.absoluteFillObject,
      backgroundColor: popupScrim(GLASS.tint === "dark"),
    },
    card: {
      width: "100%",
      maxWidth: 360,
      borderRadius: RADIUS.xl,
      borderWidth: 1,
      borderColor: COLORS.border,
      /* Opaque on purpose: blur is off app-wide, so an 86% "glass" modal
         is simply see-through. */
      backgroundColor: COLORS.surfaceSolid,
      padding: 16,
      gap: 10,
      overflow: "hidden",
    },
    glass: {
      ...StyleSheet.absoluteFillObject,
      borderRadius: RADIUS.xl,
    },
    accentHead: { flexDirection: "row", alignItems: "center", gap: 9 },
    accentMark: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: "center",
      justifyContent: "center",
    },
    accentLabel: { fontSize: 11.5, fontWeight: "900", textTransform: "uppercase", letterSpacing: 1 },
    title: { color: COLORS.text, fontSize: 18, fontWeight: "900", lineHeight: 24 },
    body: { color: COLORS.muted, fontSize: 14, lineHeight: 21 },
    image: { width: "100%", aspectRatio: 16 / 9, borderRadius: RADIUS.md },

    poll: { gap: 8 },
    pollRow: { borderRadius: RADIUS.md, overflow: "hidden" },
    pollBarTrack: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: "transparent",
    },
    pollBar: { position: "absolute", left: 0, top: 0, bottom: 0, opacity: 0.55 },
    pollRowInner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: RADIUS.md,
      backgroundColor: FILLS[1],
    },
    pollText: { flex: 1, color: COLORS.muted, fontSize: 13.5, fontWeight: "700" },
    pollCount: { color: COLORS.subtle, fontSize: 12, fontWeight: "800" },
    pollMeta: { color: COLORS.subtle, fontSize: 11.5, fontWeight: "700" },

    error: { color: COLORS.danger, fontSize: 12.5, fontWeight: "700" },

    actions: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 2 },
    cta: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      flex: 1,
      height: 44,
      borderRadius: RADIUS.pill,
      overflow: "hidden",
    },
    ctaText: { color: COLORS.contrast, fontSize: 14, fontWeight: "900" },
    ctaSpacer: { flex: 1 },
    dismiss: {
      height: 44,
      paddingHorizontal: 20,
      borderRadius: RADIUS.pill,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: FILLS[2],
    },
    dismissText: { color: COLORS.muted, fontSize: 14, fontWeight: "800" },
  });
