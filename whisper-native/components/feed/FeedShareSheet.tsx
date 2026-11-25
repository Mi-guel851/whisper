import { borderlessPopupStyle } from "@/lib/popupChrome";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { Sheet } from "@/components/Sheet";
import { SocialChip, SOCIAL_LABELS } from "@/components/SocialIcon";
import { LinearGradient } from "expo-linear-gradient";
import * as Clipboard from "expo-clipboard";
import { useRef } from "react";
import { Linking, Share, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import { apiBase } from "@/lib/feed";
import { vibrate } from "@/lib/haptics";
import { useToast } from "@/lib/toast";
import { COLORS, FILLS, GLASS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, RADIUS, useStyles } from "@/lib/theme";
import type { FeedPost } from "@/lib/types";

const TARGETS = ["whatsapp", "x", "facebook"] as const;
type Target = typeof TARGETS[number];

function excerpt(body: string, limit = 160): string {
  const text = body.replace(/\s+/g, " ").trim();
  return text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text;
}

function targetUrl(target: Target, text: string, url: string): string {
  switch (target) {
    case "whatsapp": return `https://wa.me/?text=${encodeURIComponent(`${text}\n\n${url}`)}`;
    case "x": return `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
    case "facebook": return `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`;
  }
}

/** Premium share card for the public feed, thread and saved posts. The OS share
 * sheet cannot be styled, so it is an action INSIDE this card. Only post text
 * and its permalink travel out: never a private/view-once photo or storage key. */
export function FeedShareSheet({ post, onClose, onQuote }: {
  post: FeedPost | null;
  onClose: () => void;
  onQuote?: (post: FeedPost) => void;
}) {
  const styles = useStyles(makeStyles);
  const { width } = useWindowDimensions();
  const { showToast } = useToast();
  /* The last post remains in place for Sheet's 90ms exit animation. */
  const shownRef = useRef(post);
  if (post) shownRef.current = post;
  const shown = post ?? shownRef.current;
  const url = shown ? `${apiBase()}/post/${encodeURIComponent(shown.id)}` : "";
  const text = shown ? `"${excerpt(shown.body)}" — on Whisper 👻` : "";

  const shareVia = () => {
    if (!shown) return;
    vibrate("tap");
    onClose();
    /* An OS share sheet over a still-closing RN Modal is blocked on Android. */
    setTimeout(() => {
      void Share.share({ title: "Whisper", message: `${text}\n\n${url}`, url })
        .catch(() => showToast("Couldn't open sharing.", { variant: "error" }));
    }, 160);
  };

  const copy = async (value: string, success: string) => {
    vibrate("tap");
    try {
      await Clipboard.setStringAsync(value);
      onClose();
      showToast(success, { variant: "subtle" });
    } catch {
      showToast("Couldn't copy that.", { variant: "error" });
    }
  };

  const openTarget = async (target: Target) => {
    vibrate("tap");
    try {
      await Linking.openURL(targetUrl(target, text, url));
      onClose();
    } catch {
      showToast(`Couldn't open ${SOCIAL_LABELS[target]}.`, { variant: "error" });
    }
  };

  return (
    <Sheet visible={Boolean(post)} onClose={onClose} title="Share this whisper" scroll maxHeightRatio={0.88}>
      {shown ? (
        <View style={borderlessPopupStyle(styles.body)}>
          <View style={borderlessPopupStyle(styles.quote)}>
            <Text style={styles.quoteText} numberOfLines={3}>{excerpt(shown.body, 220)}</Text>
          </View>

          <Text style={styles.heading}>Share this post</Text>
          <Pressable style={borderlessPopupStyle(({ pressed }) => [styles.main, pressed && styles.pressed])} accessibilityRole="button" accessibilityLabel="Share via another app" onPress={shareVia}>
            <LinearGradient pointerEvents="none" colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={borderlessPopupStyle(StyleSheet.absoluteFill)} />
            <View style={borderlessPopupStyle(styles.mainIcon)}><Ionicons name="share-social-outline" size={18} color={COLORS.contrast} /></View>
            <Text style={styles.mainText}>Share via…</Text>
          </Pressable>

          <View style={borderlessPopupStyle([styles.utilities, width < 360 && styles.utilitiesNarrow])}>
            <Pressable style={borderlessPopupStyle(({ pressed }) => [styles.utility, pressed && styles.pressed])} accessibilityRole="button" accessibilityLabel="Copy link" onPress={() => void copy(url, "Link copied")}>
              <View style={borderlessPopupStyle(styles.utilityIcon)}><Ionicons name="copy-outline" size={17} color={COLORS.violet} /></View>
              <Text style={styles.utilityText}>Copy link</Text>
            </Pressable>
            <Pressable style={borderlessPopupStyle(({ pressed }) => [styles.utility, pressed && styles.pressed])} accessibilityRole="button" accessibilityLabel="Copy post text" onPress={() => void copy(shown.body, "Post text copied")}>
              <View style={borderlessPopupStyle(styles.utilityIcon)}><Ionicons name="text-outline" size={17} color={COLORS.violet} /></View>
              <Text style={styles.utilityText}>Copy post text</Text>
            </Pressable>
          </View>

          {onQuote ? (
            <Pressable
              style={borderlessPopupStyle(({ pressed }) => [styles.quoteAction, pressed && styles.pressed])}
              accessibilityRole="button"
              accessibilityLabel="Quote this whisper"
              onPress={() => {
                vibrate("tap");
                onClose();
                const target = shown;
                setTimeout(() => onQuote(target), 160);
              }}
            >
              <View style={borderlessPopupStyle(styles.utilityIcon)}><Ionicons name="create-outline" size={17} color={COLORS.violet} /></View>
              <Text style={styles.utilityText}>Quote this whisper</Text>
            </Pressable>
          ) : null}

          <Text style={styles.headingTargets}>Send to</Text>
          <View style={borderlessPopupStyle(styles.targets)}>
            {TARGETS.map((target) => (
              <Pressable key={target} style={borderlessPopupStyle(({ pressed }) => [styles.target, pressed && styles.pressed])} accessibilityRole="button" accessibilityLabel={`Share to ${SOCIAL_LABELS[target]}`} onPress={() => void openTarget(target)}>
                <SocialChip platform={target} size={34} radius={11} iconSize={18} />
                <Text style={styles.targetLabel} numberOfLines={1} adjustsFontSizeToFit>{SOCIAL_LABELS[target]}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}
    </Sheet>
  );
}

const makeStyles = () => StyleSheet.create({
  body: { paddingTop: 2, paddingBottom: 4 },
  quote: {
    paddingHorizontal: 14, paddingVertical: 12, borderRadius: RADIUS.lg,
    backgroundColor: FILLS[1], borderWidth: 1, borderColor: COLORS.border,
  },
  quoteText: { color: COLORS.muted, fontSize: 12.5, lineHeight: 18.5 },
  heading: { color: COLORS.subtle, fontSize: 10.5, fontWeight: "900", letterSpacing: 1.1, textTransform: "uppercase", marginTop: 16, marginBottom: 9 },
  main: { height: 52, borderRadius: RADIUS.lg, flexDirection: "row", alignItems: "center", gap: 11, overflow: "hidden", paddingHorizontal: 14, marginBottom: 10 },
  mainIcon: { width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: GLASS.paletteId === "mono" ? "rgba(15,20,25,0.12)" : "rgba(255,255,255,0.18)" },
  mainText: { color: COLORS.contrast, fontSize: 14.5, fontWeight: "800" },
  utilities: { flexDirection: "row", gap: 9 },
  utilitiesNarrow: { flexDirection: "column" },
  utility: { flex: 1, minWidth: 0, minHeight: 52, borderRadius: RADIUS.lg, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, backgroundColor: FILLS[1], borderColor: COLORS.border, borderWidth: 1 },
  utilityIcon: { width: 29, height: 29, flexShrink: 0, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: FILLS[2] },
  utilityText: { flexShrink: 1, color: COLORS.text, fontSize: 12.5, lineHeight: 17, fontWeight: "700" },
  quoteAction: { minHeight: 52, marginTop: 10, borderRadius: RADIUS.lg, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 11, borderWidth: 1, borderColor: COLORS.border, backgroundColor: FILLS[1] },
  headingTargets: { color: COLORS.subtle, fontSize: 10.5, fontWeight: "900", letterSpacing: 1.1, textTransform: "uppercase", marginTop: 19, paddingTop: 14, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: COLORS.border, marginBottom: 9 },
  targets: { flexDirection: "row", gap: 9 },
  target: { flex: 1, minWidth: 0, minHeight: 78, alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 2, borderRadius: RADIUS.lg, backgroundColor: FILLS[1], borderColor: COLORS.border, borderWidth: 1 },
  targetLabel: { width: "100%", textAlign: "center", color: COLORS.muted, fontSize: 11, fontWeight: "800" },
  pressed: { opacity: 0.82, transform: [{ scale: 0.985 }] },
});
