import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { CoinsGlyph } from "@/components/CoinsGlyph";
import { FrostPanel } from "@/components/glass/FrostPanel";
import { LinearGradient } from "expo-linear-gradient";
import React, { type ComponentProps } from "react";
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle, useWindowDimensions } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import Svg, { Defs, RadialGradient, Rect, Stop } from "react-native-svg";

import { formatCoins } from "@/lib/format";
import { GRADIENT_COLORS, RADIUS, SPRINGS, useStyles } from "@/lib/theme";
import { WALLET_ON_GRADIENT } from "@/lib/walletTheme";

/**
 * THE COIN PILL — the balance as it rides a header.
 *
 * Mark on the left, grouped number, `COINS` on the right, on the brand ramp,
 * with a soft glow behind it, and it opens the coin store. `components/wallet/`
 * `CoinPill.tsx` on web is the same object; `lib/walletTheme.ts` and
 * `whisper-native/tests/brand-gradient.test.mjs` are what keep them honest.
 *
 * WHY THE GLOW IS AN SVG AND NOT A SHADOW
 * `lib/theme.ts` retires every shadow in the app (`scrubGlow`, and the
 * `FLAT_CONTROL`/`FLAT_TEXT` escape hatches) because an iOS view shadow can
 * re-render a whole subtree behind the text. A glow behind a pill is not a
 * drop shadow of the view — it is a light source — so it is painted as a
 * static radial gradient one level below, which costs one Skia/Picture pass at
 * layout time and nothing per frame.
 *
 * WHY THE PILL DOES NOT FETCH
 * Same rule as the web primitive: a header that issues its own wallet query per
 * mount puts a round trip in front of paint on every screen. Callers pass the
 * number they already have (`screens/profile/ProfileScreen.tsx` reads the wallet
 * for its own chip; the store keeps it live over realtime).
 */
export function CoinPill({
  balance,
  loading = false,
  variant = "compact",
  onPress,
  style,
  frost = true,
  /** What the tap actually does here, for the screen-reader. Defaults to the
   *  store; the store itself re-points it at the packs, because a pill on the
   *  store cannot sensibly navigate to the store. */
  hint,
  walletHeader = false,
}: {
  balance: number | null | undefined;
  loading?: boolean;
  /** `compact` rides a header; `prominent` is the settings/profile statement. */
  variant?: "compact" | "prominent";
  /** Tappable when given: a balance you cannot act on is a number. Left
   *  undefined the pill is a read-out — `accessibilityRole="text"`, no press
   *  handler, no navigation. That distinction matters inside a sheet (the tip
   *  sheet shows your balance in its header; tapping it must not walk you out of
   *  the tip you were writing). */
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  /** The frost layer under the gradient. Off inside another frosted surface, so
   *  two BlurViews never sample the same window region. */
  frost?: boolean;
  hint?: string;
  walletHeader?: boolean;
}) {
  const styles = useStyles(makeStyles);
  const scale = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  const { width } = useWindowDimensions();
  const prominent = variant === "prominent";
  const amount = Number(balance) || 0;
  const label = loading ? "—" : formatCoins(amount);
  const interactive = Boolean(onPress);

  return (
    <View style={[styles.shell, style]}>
      {!walletHeader && <CoinGlow size={prominent ? 150 : 96} />}
      <Animated.View style={[styles.inner, animatedStyle]}>
        <Pressable
          onPress={onPress}
          disabled={!interactive}
          onPressIn={() => {
            scale.value = withSpring(0.955, SPRINGS.snappy);
          }}
          onPressOut={() => {
            scale.value = withSpring(1, SPRINGS.snappy);
          }}
          accessibilityRole={interactive ? "button" : "text"}
          accessibilityLabel={
            loading
              ? "Loading Whisper Coins balance"
              : `${label} Whisper Coins${
                  interactive ? `. ${hint ?? "Open the coin store."}` : hint ? `. ${hint}` : ""
                }`
          }
          hitSlop={6}
          style={[styles.pill, prominent && styles.pillProminent, walletHeader && styles.walletPill, walletHeader && width <= 360 && styles.walletSmallPill]}
        >
          {frost ? <FrostPanel variant="regular" pointerEvents="none" style={StyleSheet.absoluteFill} /> : null}
          <LinearGradient
            colors={GRADIENT_COLORS}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          />
          <View style={[styles.well, prominent && styles.wellProminent, walletHeader && styles.walletWell]}>
            <CoinsGlyph size={prominent ? 15 : 12} color={WALLET_ON_GRADIENT} strokeWidth={2.2} />
          </View>
          <Text style={[styles.amount, prominent && styles.amountProminent, walletHeader && styles.walletAmount, walletHeader && width <= 360 && { fontSize: 10 }]} numberOfLines={1} maxFontSizeMultiplier={1.1}>
            {label}
          </Text>
          <Text style={[styles.unit, prominent && styles.unitProminent, walletHeader && styles.walletUnit, walletHeader && width <= 360 && { fontSize: 7.5 }]}>COINS</Text>
        </Pressable>
      </Animated.View>
    </View>
  );
}

/**
 * The light behind a pill. `pointerEvents="none"`, absolutely positioned, drawn
 * once — it is decoration, so it never takes a hit and never re-renders.
 */
export function CoinGlow({ size = 96, opacity = 0.5 }: { size?: number; opacity?: number }) {
  return (
    <Svg
      width={size}
      height={size}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, { width: "140%", height: "220%", left: "-20%", top: "-60%", opacity }]}
    >
      <Defs>
        <RadialGradient id="coin-pill-glow" cx="50%" cy="50%" rx="50%" ry="50%">
          <Stop offset="0%" stopColor={GRADIENT_COLORS[1]} stopOpacity={0.55} />
          <Stop offset="60%" stopColor={GRADIENT_COLORS[GRADIENT_COLORS.length - 1]} stopOpacity={0.22} />
          <Stop offset="100%" stopColor={GRADIENT_COLORS[GRADIENT_COLORS.length - 1]} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#coin-pill-glow)" rx={size / 2} />
    </Svg>
  );
}

/** A gradient well for a lone glyph — the small rounded square the reference
 *  wallets put behind every action icon. Exported because the action rail, the
 *  unlock grid and the premium card all wear one. */
export function GradientWell({
  name,
  size = 38,
  glyph = 17,
  quiet = false,
}: {
  name: ComponentProps<typeof Ionicons>["name"];
  size?: number;
  glyph?: number;
  quiet?: boolean;
}) {
  const styles = useStyles(makeStyles);
  return (
    <View style={[styles.wellShell, { width: size, height: size, borderRadius: size * 0.34 }]}>
      {quiet ? (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(255,255,255,0.14)", borderRadius: size * 0.34 }]} />
      ) : (
        <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 1 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} pointerEvents="none" />
      )}
      <Ionicons name={name} size={glyph} color={WALLET_ON_GRADIENT} />
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    shell: { alignSelf: "flex-start" },
    inner: { overflow: "visible" },
    pill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 7,
      minHeight: 34,
      paddingLeft: 9,
      paddingRight: 13,
      borderRadius: RADIUS.pill,
      overflow: "hidden",
    },
    /* `.coins-header .coin-pill` on web: 34dp tall, 9dp of side padding, 5dp
       between mark and number, capped at 148 so a six-figure balance truncates
       instead of pushing the back control off the row. */
    walletPill: { minHeight: 34, paddingLeft: 9, paddingRight: 9, gap: 5, maxWidth: 148 },
    walletSmallPill: { paddingLeft: 6, paddingRight: 6, gap: 3, maxWidth: 124 },
    walletWell: { width: 18, height: 18, flexShrink: 0 },
    walletAmount: { fontSize: 11, flexShrink: 1, minWidth: 0 },
    walletUnit: { fontSize: 8, letterSpacing: .2, flexShrink: 0 },
    pillProminent: { minHeight: 54, paddingLeft: 14, paddingRight: 22, gap: 10 },
    well: {
      width: 21,
      height: 21,
      borderRadius: 11,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(255,255,255,0.22)",
    },
    wellProminent: { width: 34, height: 34, borderRadius: 17 },
    amount: { color: WALLET_ON_GRADIENT, fontSize: 13.5, fontWeight: "900", letterSpacing: -0.2, fontVariant: ["tabular-nums"] },
    amountProminent: { fontSize: 24, letterSpacing: -0.6 },
    unit: { color: WALLET_ON_GRADIENT, opacity: 0.78, fontSize: 9, fontWeight: "900", letterSpacing: 0.9 },
    unitProminent: { fontSize: 11, letterSpacing: 1.2 },
    wellShell: { alignItems: "center", justifyContent: "center", overflow: "hidden" },
  });
