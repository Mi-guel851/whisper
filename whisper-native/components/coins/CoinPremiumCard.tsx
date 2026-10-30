import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { LinearGradient } from "expo-linear-gradient";
import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";

import Svg, { Defs, RadialGradient, Rect, Stop } from "react-native-svg";

import { COIN_UNIT } from "@/lib/coins";
import { formatCoins } from "@/lib/format";
import { SPRINGS, useStyles } from "@/lib/theme";
import { VERIFICATION_COST, VERIFICATION_PERIOD, formatVerifiedUntil, isLiveExpiry, type VerificationStatus } from "@/lib/verification";
import {
  WALLET_ACTION_GRADIENT,
  walletCard,
  WALLET_DIAGONAL_END,
  WALLET_DIAGONAL_START,
  WALLET_ON_GRADIENT,
  accentLine,
  accentWash,
  cardLine,
  sectionAccent,
  walletInk,
  walletMuted,
} from "@/lib/walletTheme";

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

  const live = Boolean(status?.verified && isLiveExpiry(status.latest?.expires_at));
  const pending = status?.latest?.status === "pending";
  const title = live ? "Verified badge is live" : pending ? "Review in progress" : "Get the verified badge";
  const sub = live
    ? "Renew before it lapses — a human Whisper Official re-checks every application."
    : `${formatCoins(VERIFICATION_COST)} ${COIN_UNIT} for ${VERIFICATION_PERIOD}, reviewed by a person.`;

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
            <LinearGradient
              colors={WALLET_ACTION_GRADIENT}
              start={WALLET_DIAGONAL_START}
              end={WALLET_DIAGONAL_END}
              style={StyleSheet.absoluteFill}
              pointerEvents="none"
            />
            {/* `.coins-premium-badge svg { width: 20px; height: 20px }` */}
            <Ionicons name={live ? "checkmark-circle" : "shield-checkmark-outline"} size={20} color={WALLET_ON_GRADIENT} />
          </View>
          <View style={styles.copy}>
            <Text style={styles.title} numberOfLines={2} maxFontSizeMultiplier={1.05}>
              {title}
            </Text>
            <Text style={styles.sub} numberOfLines={2}>{sub}</Text>
            {live && status?.latest?.expires_at ? (
              <View style={styles.expiry}>
                <Ionicons name="time-outline" size={12} color={walletInk()} />
                <Text style={styles.expiryText}>Verified until {formatVerifiedUntil(status.latest.expires_at)}</Text>
              </View>
            ) : null}
          </View>
        </View>

        <View style={styles.benefits}>
          <Benefit text="A checkmark on your profile, posts and replies" />
          <Benefit text={`${VERIFICATION_PERIOD} per approval, renewable from here`} />
          <Benefit text="Auto-renew only if you switch it on in the review sheet" />
          {/* Mirrors the review sheet's closing line: the list is not the whole
              list, and that is the part that sells the badge. */}
          <Benefit text="and lots more…" />
        </View>

        {onPress ? (
          <Animated.View style={[styles.ctaWrap, animatedStyle]}>
            <Pressable
              onPress={onPress}
              onPressIn={() => {
                scale.value = withSpring(0.965, SPRINGS.snappy);
              }}
              onPressOut={() => {
                scale.value = withSpring(1, SPRINGS.snappy);
              }}
              accessibilityRole="button"
              accessibilityLabel={ctaLabel ?? (live ? "Renew verified badge" : "Apply for verification")}
              style={({ pressed }) => [styles.cta, pressed && styles.ctaPressed]}
            >
              <LinearGradient
                colors={WALLET_ACTION_GRADIENT}
                start={WALLET_DIAGONAL_START}
                end={WALLET_DIAGONAL_END}
                style={StyleSheet.absoluteFill}
                pointerEvents="none"
              />
              {/* No chevron: `.coins-premium-cta` on web is one gradient pill
                  carrying a sentence. An arrow in a 40dp pill is a second
                  thing to read on the smallest control on the card. */}
              <Text style={styles.ctaText}>{ctaLabel ?? (live ? "Renew badge" : "Apply for verification")}</Text>
            </Pressable>
          </Animated.View>
        ) : null}
      </View>
    </View>
  );
}

function Benefit({ text }: { text: string }) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.benefit}>
      <View style={styles.inlineIcon}><Ionicons name="checkmark" size={14} color={sectionAccent()} /></View>
      <Text style={styles.benefitText}>{text}</Text>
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
    badge: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", overflow: "hidden", flexShrink: 0 },
    copy: { flex: 1, minWidth: 0, gap: 3 },
    /* `.coins-premium-title { font-size: 15px; line-height: 20px; font-weight: 700 }` */
    title: { color: walletInk(), fontSize: 15, lineHeight: 20, fontWeight: "700" },
    sub: { color: walletMuted(), fontSize: 11.5, lineHeight: 17 },
    expiry: { flexDirection: "row", alignItems: "center", gap: 8, alignSelf: "flex-start", marginTop: 8, paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999, borderWidth: 1, borderColor: accentLine(), backgroundColor: accentWash(true) },
    expiryText: { color: sectionAccent(), fontSize: 11, fontWeight: "700", fontVariant: ["tabular-nums"] },
    benefits: { gap: 8, marginTop: 14 },
    benefit: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
    inlineIcon: { width: 18, height: 18, flexShrink: 0, alignItems: "center", justifyContent: "center" },
    /* `.coins-premium-benefits li { color: var(--wallet-muted) }` */
    benefitText: { flex: 1, color: walletMuted(), fontSize: 12, lineHeight: 17 },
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
    ctaText: { color: WALLET_ON_GRADIENT, fontSize: 13, fontWeight: "700" },
  });
