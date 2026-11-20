import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { LinearGradient } from "expo-linear-gradient";
import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";

import Svg, { Defs, RadialGradient, Rect, Stop } from "react-native-svg";

import { SPRINGS, useStyles } from "@/lib/theme";
import { formatVerifiedUntil, isLiveExpiry, type VerificationStatus } from "@/lib/verification";
import {
  WALLET_ACTION_GRADIENT,
  walletCard,
  WALLET_DIAGONAL_END,
  WALLET_DIAGONAL_START,
  WALLET_ON_GRADIENT,
  accentLine,
  accentWash,
  cardLine,
  heroFill,
  sectionAccent,
  walletInk,
  walletMuted,
} from "@/lib/walletTheme";
import { canApplyForAnyVerification } from "../../../shared/member-verification";

/**
 * THE PREMIUM / VERIFIED CARD.
 *
 * Same four parts as `app/premium/page.tsx`: a gradient badge well, the state in
 * words, the expiry date, and one gradient pill. What the review flow owns —
 * paying, the queue, the verdict — stays in that flow; this card never claims a
 * badge a purchase bought, which is the rule the web modal carries too ("paying
 * buys a review, not a badge").
 *
 * WHY IT READS `lib/verification.ts` AND NOTHING ELSE
 * `profiles.is_verified` is not client-readable and no policy would let this
 * screen decide it, so the card renders exactly what `fetchMyVerificationStatus`
 * returns and re-checks `isLiveExpiry` itself — an expired sweep must not leave a
 * live-looking badge on a wallet screen.
 *
 * WHY THE CTA HANDS OFF
 * The card never applies, charges or renews by itself. `onPress` opens the
 * client's one verification flow — `screens/profile/VerificationSheet.tsx`, the
 * pitch → pay → pending → verdict machine — and on web the same button opens
 * `components/verification/VerificationModal.tsx`. A card that owned its own
 * payment would be a second paywall wearing the first one's clothes.
 */
export function CoinPremiumCard({
  status,
  onPress,
  ctaLabel,
}: {
  status: VerificationStatus | null;
  onPress?: () => void;
  ctaLabel?: string;
}) {
  const styles = useStyles(makeStyles);
  const scale = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  const live = Boolean(status?.verified && isLiveExpiry(status.expires_at));
  const pending = status?.latest?.status === "pending";
  const eligible = canApplyForAnyVerification(status?.member);
  const canInteract = live || pending || eligible;
  const resolvedLabel =
    ctaLabel ??
    (live
      ? "View verification"
      : pending
        ? "View application"
        : eligible
          ? "Apply for verification"
          : "Requirements not met");
  const title = live ? "Verified" : pending ? "In review" : "Verification";

  return (
    <View style={styles.shell}>
      {/* `.coins-premium::before` — one radial bloom of the brand purple in the
          top-left corner. It is what makes the card read as a premium surface
          without a gradient rim; the rim belonged to an earlier design and is
          gone from the web card too. */}
      <Svg style={StyleSheet.absoluteFill} pointerEvents="none" width="100%" height="100%">
        <Defs>
          <RadialGradient id="premium-wash" cx="8%" cy="50%" r="62%">
            <Stop offset="0" stopColor={sectionAccent()} stopOpacity={0.22} />
            <Stop offset="1" stopColor={sectionAccent()} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill="url(#premium-wash)" />
      </Svg>
      <View style={styles.card}>
        <View style={styles.top}>
          <View style={styles.badge}>
            <Text allowFontScaling={false} style={styles.badgeCheck}>✓</Text>
          </View>
          <View style={styles.copy}>
            <Text style={styles.title} numberOfLines={2} maxFontSizeMultiplier={1.05}>
              {title}
            </Text>
            {live && status?.expires_at ? (
              <View style={styles.expiry}>
                <Ionicons name="time-outline" size={12} color={walletInk()} />
                <Text style={styles.expiryText}>Verified until {formatVerifiedUntil(status.expires_at)}</Text>
              </View>
            ) : null}
          </View>
        </View>

        <View style={styles.benefits}>
          <Benefit icon="ribbon-outline" text="Blue with Premium or Gold · White with Gold" />
          <Benefit icon="search-outline" text="Genuine activity and a separate human review" />
          <Benefit icon="ban-outline" text="No badge purchase or automatic badge renewal" />
          <Benefit icon="archive-outline" text="Your posts and conversations stay if eligibility ends" />
        </View>

        {onPress ? (
          <Animated.View style={[styles.ctaWrap, animatedStyle]}>
            <Pressable
              disabled={!canInteract}
              onPress={() => {
                if (!canInteract) return;
                onPress();
              }}
              onPressIn={() => {
                if (!canInteract) return;
                scale.value = withSpring(0.965, SPRINGS.snappy);
              }}
              onPressOut={() => {
                if (!canInteract) return;
                scale.value = withSpring(1, SPRINGS.snappy);
              }}
              accessibilityRole="button"
              accessibilityState={{ disabled: !canInteract }}
              accessibilityLabel={resolvedLabel}
              style={({ pressed }) => [
                styles.cta,
                !canInteract && styles.ctaDisabled,
                canInteract && pressed && styles.ctaPressed,
              ]}
            >
              {canInteract ? (
                <LinearGradient
                  colors={WALLET_ACTION_GRADIENT}
                  start={WALLET_DIAGONAL_START}
                  end={WALLET_DIAGONAL_END}
                  style={StyleSheet.absoluteFill}
                  pointerEvents="none"
                />
              ) : null}
              {/* No chevron: `.coins-premium-cta` on web is one gradient pill
                  carrying a sentence. An arrow in a 40dp pill is a second
                  thing to read on the smallest control on the card. */}
              <Text style={[styles.ctaText, !canInteract && styles.ctaTextDisabled]}>{resolvedLabel}</Text>
            </Pressable>
          </Animated.View>
        ) : null}
      </View>
    </View>
  );
}

function Benefit({ icon, text }: { icon: React.ComponentProps<typeof Ionicons>["name"]; text: string }) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.benefit}>
      <View style={styles.benefitIcon}>
        <Ionicons name={icon} size={16} color={sectionAccent()} />
      </View>
      <Text style={styles.benefitText}>{text}</Text>
      <View style={styles.tick}>
        <Text allowFontScaling={false} style={styles.tickCheck}>✓</Text>
      </View>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    /* `.coins-premium { position: relative; overflow: hidden; padding: 16px;
       border-radius: 16px; background: var(--wallet-card); border: 1px solid
       var(--wallet-card-line) }` — a flat card, washed by the bloom above. */
    shell: {
      marginTop: 24,
      borderRadius: 16,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: cardLine(),
      backgroundColor: walletCard(),
    },
    card: { padding: 16, borderRadius: 16 },
    top: { flexDirection: "row", gap: 12 },
    badge: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", overflow: "hidden", flexShrink: 0, backgroundColor: "#1d9bf0" },
    badgeCheck: { color: "#ffffff", fontSize: 22, lineHeight: 26, fontWeight: "800", textAlign: "center" },
    copy: { flex: 1, minWidth: 0, gap: 2 },
    /* `.coins-premium-title { font-size: 15px; line-height: 19px; font-weight: 700 }` */
    title: { color: walletInk(), fontSize: 15, lineHeight: 19, fontWeight: "700" },
    sub: { color: walletMuted(), fontSize: 11.5, lineHeight: 16 },
    expiry: { flexDirection: "row", alignItems: "center", gap: 8, alignSelf: "flex-start", marginTop: 8, paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999, borderWidth: 1, borderColor: accentLine(), backgroundColor: accentWash(true) },
    expiryText: { color: sectionAccent(), fontSize: 11, fontWeight: "700", fontVariant: ["tabular-nums"] },
    benefits: { gap: 2, marginTop: 14 },
    benefit: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44 },
    benefitIcon: { width: 32, height: 32, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: accentWash(true), flexShrink: 0 },
    benefitText: { flex: 1, color: walletInk(), fontSize: 13, lineHeight: 18 },
    tick: { width: 18, height: 18, borderRadius: 9, alignItems: "center", justifyContent: "center", backgroundColor: "#1d9bf0", flexShrink: 0 },
    tickCheck: { color: "#ffffff", fontSize: 11, lineHeight: 14, fontWeight: "800", textAlign: "center" },
    ctaWrap: { marginTop: 16 },
    cta: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      minHeight: 40,
      borderRadius: 999,
      overflow: "hidden",
    },
    ctaPressed: { opacity: 0.9 },
    ctaDisabled: {
      backgroundColor: heroFill(),
      borderWidth: 1,
      borderColor: cardLine(),
      opacity: 0.72,
    },
    ctaText: { color: WALLET_ON_GRADIENT, fontSize: 13, fontWeight: "700" },
    ctaTextDisabled: { color: walletMuted() },
  });
