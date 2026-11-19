import React, { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import Animated, {
  Extrapolation,
  FadeInDown,
  LinearTransition,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { AnimatedDisclosure } from "@/components/membership/AnimatedDisclosure";
import { Sheet } from "@/components/Sheet";
import { useReducedMotion } from "@/components/ui/useReducedMotion";
import { vibrate } from "@/lib/haptics";
import { purchaseMembership } from "@/lib/membership";
import { COLORS, MEMBERSHIP_TIER_TOKENS, useStyles } from "@/lib/theme";
import { useTheme } from "@/lib/ThemeProvider";
import {
  WALLET_ACTION_GRADIENT,
  WALLET_DIAGONAL_END,
  WALLET_DIAGONAL_START,
  WALLET_ON_GRADIENT,
  accentLine,
  accentWash,
  cardLine,
  sectionAccent,
  walletCard,
  walletInk,
  walletMuted,
} from "@/lib/walletTheme";
import {
  MEMBERSHIP_HEADLINE,
  MEMBERSHIP_POLICY,
  MEMBERSHIP_TIERS,
  MESSAGE_PRIVACY_CARD_COPY,
  isPaidTier,
  membershipActionLabel,
  membershipPurchaseCopy,
  newRequestKey,
  type MembershipState,
  type MembershipTier,
} from "../../../shared/membership";

function planActionLabel(current: MembershipTier, target: "premium" | "gold", scheduled: boolean) {
  const existing = membershipActionLabel(current, target, scheduled);
  if (current === target) return scheduled ? existing : "Renew";
  if (current === "gold" && target === "premium") return existing;
  return target === "premium" ? "Get Premium" : "Get Gold";
}

function formatPurchaseDetail(detail: string, goldPrice: number, periodDays: number) {
  const baseGold = MEMBERSHIP_POLICY.plans.gold.price.toLocaleString();
  const baseDays = MEMBERSHIP_POLICY.period_days;
  return detail
    .replace(baseGold, goldPrice.toLocaleString())
    .replaceAll(`${baseDays}-day`, `${periodDays}-day`)
    .replaceAll(`${baseDays} days`, `${periodDays} days`);
}

function TierGradientLayer({
  index,
  slide,
  colors,
}: {
  index: number;
  slide: SharedValue<number>;
  colors: readonly [string, string];
}) {
  const style = useAnimatedStyle(() => ({
    opacity: interpolate(slide.value, [index - 1, index, index + 1], [0, 1, 0], Extrapolation.CLAMP),
  }));
  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, style]}>
      <LinearGradient
        colors={colors}
        start={WALLET_DIAGONAL_START}
        end={WALLET_DIAGONAL_END}
        style={StyleSheet.absoluteFill}
      />
    </Animated.View>
  );
}

function TierGradient({ slide, mode }: { slide: SharedValue<number>; mode: "light" | "dark" | "mono" }) {
  return (
    <>
      {MEMBERSHIP_TIERS.map((tier, index) => (
        <TierGradientLayer
          key={tier}
          index={index}
          slide={slide}
          colors={[MEMBERSHIP_TIER_TOKENS[mode][tier].accent1, MEMBERSHIP_TIER_TOKENS[mode][tier].accent2]}
        />
      ))}
    </>
  );
}

export function CoinMembershipPlans({
  state,
  loading,
  error,
  activePlan,
  onSelectPlan,
  balance,
  onRetry,
  onPurchased,
  onTopUpNeeded,
  onToast,
  onLayoutY,
}: {
  state: MembershipState | null;
  loading: boolean;
  error: string | null;
  activePlan: MembershipTier;
  onSelectPlan: (tier: MembershipTier) => void;
  balance: number;
  onRetry: () => void;
  onPurchased: () => Promise<void>;
  onTopUpNeeded: () => void;
  onToast: (message: string) => void;
  onLayoutY?: (y: number) => void;
}) {
  const styles = useStyles(makeStyles);
  const { resolvedTheme } = useTheme();
  const reducedMotion = useReducedMotion();
  const slide = useSharedValue(MEMBERSHIP_TIERS.indexOf(activePlan));
  const edgeGlow = useSharedValue(0.92);
  const cardLift = useSharedValue(0);
  const [switchWidth, setSwitchWidth] = useState(0);
  const [selected, setSelected] = useState<"premium" | "gold" | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [purchaseError, setPurchaseError] = useState<string | null>(null);
  const request = useRef({ tier: "", key: "" });

  const policy = state?.policy ?? MEMBERSHIP_POLICY;
  const tier = state?.tier ?? "free";
  const periodDays = policy.period_days;
  const palette = MEMBERSHIP_TIER_TOKENS[resolvedTheme];
  const theme = palette[activePlan];

  const triggerEdgeGlow = () => {
    if (reducedMotion) {
      edgeGlow.value = 0.92;
      cardLift.value = 0;
      return;
    }
    edgeGlow.value = withSequence(
      withTiming(0.28, { duration: 60 }),
      withTiming(1, { duration: 180 }),
      withTiming(0.92, { duration: 160 })
    );
    cardLift.value = withSequence(
      withTiming(-2.5, { duration: 150 }),
      withTiming(0, { duration: 180 })
    );
  };

  useEffect(() => {
    slide.value = withTiming(MEMBERSHIP_TIERS.indexOf(activePlan), {
      duration: reducedMotion ? 0 : 240,
    });
    if (reducedMotion) {
      edgeGlow.value = 0.92;
      cardLift.value = 0;
    } else {
      edgeGlow.value = withSequence(
        withTiming(0.3, { duration: 50 }),
        withTiming(1, { duration: 190 }),
        withTiming(0.92, { duration: 150 })
      );
      cardLift.value = withSequence(
        withTiming(-2, { duration: 160 }),
        withTiming(0, { duration: 180 })
      );
    }
  }, [activePlan, cardLift, edgeGlow, reducedMotion, slide]);

  const slideStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: (slide.value * switchWidth) / 3 }],
  }));

  const edgeGlowStyle = useAnimatedStyle(() => ({
    opacity: edgeGlow.value,
  }));

  const cardLiftStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: cardLift.value }],
  }));

  const openPurchase = (target: "premium" | "gold") => {
    vibrate("tap");
    if (request.current.tier !== target || !request.current.key) {
      request.current = { tier: target, key: newRequestKey() };
    }
    setSelected(target);
    setPurchaseError(null);
  };

  const confirm = async () => {
    if (!selected || busy) return;
    setBusy(true);
    setPurchaseError(null);
    const result = await purchaseMembership(selected, request.current.key);
    setBusy(false);
    if (result.success) {
      vibrate("success");
      setSelected(null);
      request.current = { tier: "", key: "" };
      onToast(
        result.replayed
          ? "Your membership purchase was already confirmed."
          : "Your membership is confirmed. Connect more, your way."
      );
      await onPurchased();
    } else {
      vibrate("warning");
      setPurchaseError(result.error ?? "Please try again.");
    }
  };

  const plan = policy.plans[activePlan];
  const current = tier === activePlan;
  const disabled =
    loading ||
    !state ||
    (tier === "gold" && activePlan === "premium") ||
    (current && Boolean(state?.next_subscription));

  const primaryRows = [
    { icon: "chatbubbles-outline" as const, label: "New chats", value: `${plan.chat_unlocks} / day` },
    {
      icon: "sparkles-outline" as const,
      label: "Hint unlocks",
      value: plan.hints ? `${plan.hints} included` : `${policy.hint_coin_cost} coins each`,
    },
    { icon: "images-outline" as const, label: "Public feed photos", value: `${plan.feed_photos} / post` },
    { icon: "call-outline" as const, label: "Voice & video calls", value: plan.calls ? "Included" : "With Premium" },
  ];

  const extraRows = [
    { icon: "lock-closed-outline" as const, label: "Permanent unlocked chats", value: "Always kept" },
    { icon: "mic-outline" as const, label: "Text, voice notes & stickers", value: "Free" },
    {
      icon: "camera-outline" as const,
      label: "Chat photos",
      value: activePlan === "free" ? `${policy.chat_photo_coin_cost} coins each` : "Included",
    },
    { icon: "chatbubble-ellipses-outline" as const, label: "Anonymous messaging", value: "Always included" },
    {
      icon: "shield-checkmark-outline" as const,
      label: "Verification opportunity",
      value:
        activePlan === "gold"
          ? "Blue or White review"
          : activePlan === "premium"
            ? "Blue review"
            : "Not yet eligible",
    },
  ];

  return (
    <View
      style={styles.section}
      accessibilityLabel="Membership Plans"
      onLayout={(event) => onLayoutY?.(event.nativeEvent.layout.y)}
    >
      <View style={styles.sectionTitleRow}>
        <Text style={styles.sectionTitle}>Membership Plans</Text>
        <Text style={styles.periodNote}>{periodDays} days · manual renewal</Text>
      </View>
      <Text style={styles.sectionHint}>{MEMBERSHIP_HEADLINE}</Text>

      {!loading && error ? (
        <View style={styles.alertRow} accessibilityRole="alert">
          <Text style={styles.alertText}>{error}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={onRetry}
            style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}
          >
            <Text style={styles.retryText}>Retry</Text>
          </Pressable>
        </View>
      ) : null}

      <View
        style={styles.tierSwitch}
        accessibilityRole="tablist"
        onLayout={(e) => setSwitchWidth(Math.max(0, e.nativeEvent.layout.width - 8))}
      >
        {switchWidth > 0 ? (
          <Animated.View
            pointerEvents="none"
            style={[styles.switchThumb, { width: switchWidth / 3 }, slideStyle]}
          >
            <TierGradient slide={slide} mode={resolvedTheme} />
          </Animated.View>
        ) : null}
        {MEMBERSHIP_TIERS.map((t) => {
          const isSelected = activePlan === t;
          const iconName =
            t === "free" ? "person-outline" : t === "premium" ? "diamond-outline" : "ribbon-outline";
          return (
            <Pressable
              key={t}
              accessibilityRole="tab"
              accessibilityState={{ selected: isSelected }}
              onPress={() => {
                vibrate("tap");
                if (activePlan === t) {
                  triggerEdgeGlow();
                } else {
                  onSelectPlan(t);
                  setExpanded(false);
                }
              }}
              style={styles.tierTab}
            >
              <Ionicons
                name={iconName}
                size={15}
                color={isSelected ? theme.onAccent : walletMuted()}
              />
              <Text
                numberOfLines={1}
                style={[styles.tierTabText, isSelected && { color: theme.onAccent }]}
              >
                {t[0].toUpperCase() + t.slice(1)}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <Animated.View
        key={activePlan}
        entering={
          reducedMotion
            ? undefined
            : FadeInDown.duration(220).withInitialValues({ transform: [{ translateY: 6 }] })
        }
        layout={reducedMotion ? undefined : LinearTransition.duration(220)}
        style={[styles.planLiftWrap, cardLiftStyle]}
      >
        {/* Soft dark ground cushion beneath the 3D slab so the card floats visibly
            off the wallet canvas without flat-controls-forbidden RN shadow props. */}
        <View
          pointerEvents="none"
          style={[styles.ambientUnderlay, { backgroundColor: theme.ambient }]}
        />

        {/* Subtle outer ambient halo rhyming with the selected card's tier colour. */}
        <Animated.View pointerEvents="none" style={[styles.edgeOuterHalo, edgeGlowStyle]}>
          <LinearGradient
            colors={[theme.edgeGlowSoft, theme.edgeGlowMid, theme.edgeGlowClear]}
            start={{ x: 0.5, y: 0 }}
            end={{ x: 0.5, y: 0.9 }}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>

        {/* 4dp extruded 3D pedestal base giving the card real physical slab thickness. */}
        <View style={[styles.cardPedestal, { backgroundColor: theme.pedestal }]}>
          {/* 1.25dp slim optical edge-glowing light: luminous along the top & upper
              bevel, fading smoothly to transparent at the pedestal base (zero stroke). */}
          <View style={[styles.edgeLightRim, { backgroundColor: theme.surface2 }]}>
            <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, edgeGlowStyle]}>
              <LinearGradient
                colors={[theme.edgeGlow, theme.edgeGlowMid, theme.edgeGlowClear]}
                start={{ x: 0.16, y: 0 }}
                end={{ x: 0.84, y: 0.88 }}
                style={StyleSheet.absoluteFill}
              />
            </Animated.View>

            <Pressable
              accessible={false}
              onPress={() => {
                vibrate("tap");
                triggerEdgeGlow();
              }}
              style={[styles.planCard, { backgroundColor: theme.surface2 }]}
            >
              {/* Thick, 100% opaque top-to-bottom tier slab fill. */}
              <LinearGradient
                pointerEvents="none"
                colors={[theme.surface1, theme.surface2]}
                start={{ x: 0.5, y: 0 }}
                end={{ x: 0.5, y: 1 }}
                style={StyleSheet.absoluteFill}
              />

              {/* Subtle top-edge inner light kiss rhyming with the tier colour. */}
              <Animated.View pointerEvents="none" style={[styles.topInnerBloom, edgeGlowStyle]}>
                <LinearGradient
                  colors={[theme.edgeGlowSoft, theme.edgeGlowClear]}
                  start={{ x: 0.5, y: 0 }}
                  end={{ x: 0.5, y: 1 }}
                  style={StyleSheet.absoluteFill}
                />
              </Animated.View>

              <View style={styles.planHead}>
                <View style={[styles.planBadgeIcon, { backgroundColor: theme.tint }]}>
                  <Ionicons
                    name={
                      activePlan === "gold"
                        ? "ribbon-outline"
                        : activePlan === "premium"
                          ? "diamond-outline"
                          : "person-outline"
                    }
                    size={20}
                    color={theme.icon}
                  />
                </View>
                <View style={styles.planTitleWrap}>
                  <Text style={styles.planTitle} numberOfLines={1}>
                    {plan.name}
                  </Text>
                  <Text style={styles.planPromise} numberOfLines={2}>
                    {activePlan === "free"
                      ? "A private place to start connecting."
                      : activePlan === "premium"
                        ? "More conversations. More discovery."
                        : "Our fullest way to connect and share."}
                  </Text>
                </View>
                {current ? (
                  <View style={[styles.planPill, { backgroundColor: theme.tint }]}>
                    <Text style={[styles.planPillText, { color: theme.icon }]}>Current plan</Text>
                  </View>
                ) : activePlan === "premium" ? (
                  <View style={[styles.planPill, { backgroundColor: theme.tint }]}>
                    <Text style={[styles.planPillText, { color: theme.icon }]}>Popular</Text>
                  </View>
                ) : null}
              </View>

              <View style={styles.planPrice}>
                <Text
                  style={[
                    styles.planPriceNumber,
                    { color: activePlan === "free" ? walletInk() : theme.icon },
                  ]}
                >
                  {plan.price === 0 ? "Free" : plan.price.toLocaleString()}
                </Text>
                {plan.price > 0 ? (
                  <Text style={styles.planPricePeriod}>coins / {periodDays} days</Text>
                ) : null}
              </View>

              <View style={styles.featuresList}>
                {primaryRows.map((row) => (
                  <View key={row.label} style={[styles.featureRow, { borderTopColor: theme.divider }]}>
                    <View style={[styles.featureIcon, { backgroundColor: theme.tint }]}>
                      <Ionicons name={row.icon} size={16} color={theme.icon} />
                    </View>
                    <Text style={styles.featureLabel}>{row.label}</Text>
                    <Text style={styles.featureValue}>{row.value}</Text>
                  </View>
                ))}
                {isPaidTier(activePlan) && (
                  <View style={[styles.featureRow, { borderTopColor: theme.divider }]}>
                    <View style={[styles.featureIcon, { backgroundColor: theme.tint }]}>
                      <Ionicons name="lock-closed-outline" size={16} color={theme.icon} />
                    </View>
                    <View style={styles.featureCopy}>
                      <Text style={styles.featureName}>{MESSAGE_PRIVACY_CARD_COPY.name}</Text>
                      <Text style={styles.featureDetail}>{MESSAGE_PRIVACY_CARD_COPY.description}</Text>
                      <Text style={styles.featureDetail}>{MESSAGE_PRIVACY_CARD_COPY.requirement}</Text>
                    </View>
                  </View>
                )}
              </View>

              <AnimatedDisclosure open={expanded}>
                <View style={styles.featuresList}>
                  {extraRows.map((row) => (
                    <View key={row.label} style={[styles.featureRow, { borderTopColor: theme.divider }]}>
                      <View style={[styles.featureIcon, { backgroundColor: theme.tint }]}>
                        <Ionicons name={row.icon} size={16} color={theme.icon} />
                      </View>
                      <Text style={styles.featureLabel}>{row.label}</Text>
                      <Text style={styles.featureValue}>{row.value}</Text>
                    </View>
                  ))}
                </View>
              </AnimatedDisclosure>

              <View style={styles.planActions}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded }}
                  onPress={() => {
                    vibrate("tap");
                    setExpanded((prev) => !prev);
                  }}
                  style={({ pressed }) => [
                    styles.toggleButton,
                    { backgroundColor: theme.tint },
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.toggleText}>{expanded ? "Fewer features" : "All features"}</Text>
                  <Ionicons
                    name={expanded ? "chevron-up" : "chevron-down"}
                    size={15}
                    color={walletInk()}
                  />
                </Pressable>

                {activePlan === "free" ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      vibrate("tap");
                      router.push("/public-feed");
                    }}
                    style={({ pressed }) => [
                      styles.secondaryCta,
                      { backgroundColor: theme.tint },
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={[styles.secondaryCtaText, { color: theme.icon }]}>Keep connecting</Text>
                  </Pressable>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ disabled }}
                    disabled={disabled}
                    onPress={() => openPurchase(activePlan)}
                    style={({ pressed }) => [
                      styles.primaryCta,
                      disabled && styles.disabled,
                      pressed && !disabled && styles.pressed,
                    ]}
                  >
                    <TierGradient slide={slide} mode={resolvedTheme} />
                    <Text style={[styles.primaryCtaText, { color: theme.onAccent }]}>
                      {planActionLabel(tier, activePlan, Boolean(state?.next_subscription))}
                    </Text>
                  </Pressable>
                )}
              </View>
            </Pressable>
          </View>
        </View>
      </Animated.View>

      <Text style={styles.footnote}>
        Gold replaces Premium allowances; benefits never stack. Hint unlocks reveal coarse metadata, not an identity. Every tier keeps fair-use, moderation and upload safety limits. Verification always requires a separate approval.
      </Text>

      <Sheet
        visible={Boolean(selected)}
        onClose={() => {
          if (!busy) setSelected(null);
        }}
        dismissable={!busy}
        title={selected ? membershipPurchaseCopy(tier, selected).title : "Confirm membership"}
        subtitle="One manual purchase. No automatic renewal."
        variant="center"
      >
        {selected ? (
          <View style={styles.confirmBody}>
            <View style={styles.confirmPriceRow}>
              <Text style={styles.confirmPriceNumber}>
                {policy.plans[selected].price.toLocaleString()}
              </Text>
              <Text style={styles.confirmPriceUnit}>Whisper Coins · {periodDays} days</Text>
            </View>
            <Text style={styles.confirmCopy}>
              {formatPurchaseDetail(
                membershipPurchaseCopy(tier, selected).detail,
                policy.plans[selected === "gold" ? "gold" : "gold"].price,
                periodDays
              )}
            </Text>
            <View style={styles.confirmNotice}>
              <Ionicons name="shield-checkmark-outline" size={17} color={COLORS.cyan} />
              <Text style={styles.confirmNoticeText}>
                Your existing chats, messages and posts stay intact. Verification is not included automatically.
              </Text>
            </View>
            <Text style={styles.confirmFine}>
              Available balance: {(state?.balance ?? balance).toLocaleString()} coins. The server confirms your balance and price before any deduction.
            </Text>
            {purchaseError ? (
              <Text style={styles.confirmError} accessibilityRole="alert">
                {purchaseError}
              </Text>
            ) : null}
            {purchaseError?.includes("coins") ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setSelected(null);
                  onTopUpNeeded();
                }}
                style={({ pressed }) => [styles.topUpButton, pressed && styles.pressed]}
              >
                <Text style={styles.topUpText}>Top up Whisper Coins</Text>
                <Ionicons name="arrow-down" size={14} color={sectionAccent()} />
              </Pressable>
            ) : null}
            <View style={styles.confirmActions}>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => setSelected(null)}
                style={({ pressed }) => [
                  styles.cancelButton,
                  busy && styles.disabled,
                  pressed && !busy && styles.pressed,
                ]}
              >
                <Ionicons name="close" size={15} color={COLORS.text} />
                <Text style={styles.cancelButtonText}>Not now</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void confirm()}
                style={({ pressed }) => [
                  styles.submitButton,
                  busy && styles.disabled,
                  pressed && !busy && styles.pressed,
                ]}
              >
                <LinearGradient
                  colors={WALLET_ACTION_GRADIENT}
                  start={WALLET_DIAGONAL_START}
                  end={WALLET_DIAGONAL_END}
                  style={StyleSheet.absoluteFill}
                />
                <Text style={styles.submitButtonText}>
                  {busy ? "Confirming…" : "Confirm manual purchase"}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </Sheet>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    section: { marginTop: 24 },
    sectionTitleRow: { flexDirection: "row", alignItems: "baseline", gap: 8, marginBottom: 2 },
    sectionTitle: {
      color: walletMuted(),
      fontSize: 12,
      lineHeight: 16,
      fontWeight: "700",
      letterSpacing: 0.9,
      textTransform: "uppercase",
    },
    periodNote: { marginLeft: "auto", color: walletMuted(), fontSize: 11, fontWeight: "600" },
    sectionHint: { color: walletMuted(), fontSize: 11.5, lineHeight: 15, marginBottom: 10 },

    alertRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      paddingVertical: 12,
      paddingHorizontal: 14,
      marginBottom: 12,
      borderRadius: 14,
      backgroundColor: walletCard(),
      borderWidth: 1,
      borderColor: accentLine(),
    },
    alertText: { flex: 1, color: walletMuted(), fontSize: 12, lineHeight: 17 },
    retryButton: {
      minHeight: 32,
      paddingHorizontal: 12,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: accentLine(),
      backgroundColor: accentWash(true),
      alignItems: "center",
      justifyContent: "center",
    },
    retryText: { color: sectionAccent(), fontSize: 11.5, fontWeight: "700" },

    tierSwitch: {
      flexDirection: "row",
      position: "relative",
      padding: 4,
      marginBottom: 12,
      borderRadius: 14,
      backgroundColor: walletCard(),
      borderWidth: 1,
      borderColor: cardLine(),
    },
    switchThumb: {
      position: "absolute",
      top: 4,
      bottom: 4,
      left: 4,
      borderRadius: 10,
      overflow: "hidden",
    },
    tierTab: {
      flex: 1,
      minWidth: 0,
      minHeight: 40,
      paddingHorizontal: 6,
      borderRadius: 10,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
    },
    tierTabText: { color: walletMuted(), fontSize: 12.5, fontWeight: "700", flexShrink: 1 },

    planLiftWrap: {
      position: "relative",
      marginTop: 2,
      marginBottom: 8,
    },
    ambientUnderlay: {
      position: "absolute",
      left: 5,
      right: 5,
      top: 10,
      bottom: -6,
      borderRadius: 20,
    },
    edgeOuterHalo: {
      position: "absolute",
      left: -2,
      right: -2,
      top: -2,
      bottom: 2,
      borderRadius: 20,
      overflow: "hidden",
    },
    cardPedestal: {
      borderRadius: 18,
      paddingBottom: 4.5,
      overflow: "hidden",
    },
    edgeLightRim: {
      position: "relative",
      borderRadius: 17.5,
      padding: 1.25,
      overflow: "hidden",
    },
    planCard: {
      position: "relative",
      overflow: "hidden",
      paddingTop: 20,
      paddingHorizontal: 18,
      paddingBottom: 18,
      borderRadius: 16.5,
      borderWidth: 0,
    },
    topInnerBloom: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      height: 60,
    },
    planHead: { flexDirection: "row", alignItems: "flex-start", gap: 12, minWidth: 0 },
    planBadgeIcon: {
      width: 42,
      height: 42,
      flexShrink: 0,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    planTitleWrap: { flex: 1, minWidth: 0 },
    planTitle: { color: walletInk(), fontSize: 16, lineHeight: 20, fontWeight: "800", letterSpacing: -0.2 },
    planPromise: { color: walletMuted(), fontSize: 12, lineHeight: 16, marginTop: 3 },
    planPill: {
      flexShrink: 0,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 999,
      borderWidth: 0,
      alignItems: "center",
      justifyContent: "center",
    },
    planPillText: { fontSize: 10.5, lineHeight: 14, fontWeight: "700" },

    planPrice: { flexDirection: "row", alignItems: "baseline", gap: 6, paddingTop: 14, paddingBottom: 10 },
    planPriceNumber: {
      fontSize: 28,
      lineHeight: 32,
      fontWeight: "800",
      letterSpacing: -0.8,
      fontVariant: ["tabular-nums"],
    },
    planPricePeriod: { color: walletMuted(), fontSize: 12, fontWeight: "600" },

    featuresList: { flexDirection: "column" },
    featureRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: 46,
      paddingVertical: 8,
      borderTopWidth: 1,
      borderTopColor: cardLine(),
      minWidth: 0,
    },
    featureIcon: {
      width: 32,
      height: 32,
      flexShrink: 0,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    featureLabel: { flex: 1, minWidth: 0, color: walletMuted(), fontSize: 12.5, lineHeight: 17, fontWeight: "500" },
    featureCopy: { flex: 1, minWidth: 0, gap: 3 },
    featureName: { color: walletInk(), fontSize: 12.5, lineHeight: 17, fontWeight: "700" },
    featureDetail: { color: walletMuted(), fontSize: 12.5, lineHeight: 17, fontWeight: "500" },
    featureValue: {
      flexShrink: 0,
      maxWidth: "46%",
      textAlign: "right",
      color: walletInk(),
      fontSize: 12,
      lineHeight: 16,
      fontWeight: "700",
      fontVariant: ["tabular-nums"],
    },

    planActions: { gap: 8, paddingTop: 12 },
    toggleButton: {
      minHeight: 40,
      paddingHorizontal: 14,
      borderRadius: 12,
      borderWidth: 0,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
    },
    toggleText: { color: walletInk(), fontSize: 12.5, fontWeight: "700" },
    primaryCta: {
      minHeight: 42,
      paddingHorizontal: 16,
      borderRadius: 12,
      overflow: "hidden",
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
    },
    primaryCtaText: { fontSize: 13, fontWeight: "700" },
    secondaryCta: {
      minHeight: 42,
      paddingHorizontal: 16,
      borderRadius: 12,
      borderWidth: 0,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
    },
    secondaryCtaText: { color: sectionAccent(), fontSize: 13, fontWeight: "700" },
    footnote: { color: walletMuted(), fontSize: 11, lineHeight: 17, marginTop: 10, marginHorizontal: 2 },

    confirmBody: { gap: 14 },
    confirmPriceRow: { flexDirection: "row", alignItems: "baseline", gap: 8 },
    confirmPriceNumber: {
      color: COLORS.text,
      fontSize: 34,
      lineHeight: 38,
      fontWeight: "800",
      letterSpacing: -1,
      fontVariant: ["tabular-nums"],
    },
    confirmPriceUnit: { color: COLORS.textSoft, fontSize: 13, fontWeight: "600" },
    confirmCopy: { color: COLORS.textSoft, fontSize: 13, lineHeight: 20 },
    confirmNotice: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 10,
      paddingVertical: 12,
      paddingHorizontal: 14,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: COLORS.surface,
    },
    confirmNoticeText: { flex: 1, color: COLORS.text, fontSize: 12, lineHeight: 18 },
    confirmFine: { color: COLORS.muted, fontSize: 12, lineHeight: 18 },
    confirmError: { color: COLORS.danger, fontSize: 12, lineHeight: 18, fontWeight: "600" },
    topUpButton: {
      alignSelf: "flex-start",
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      minHeight: 36,
      paddingHorizontal: 12,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: accentLine(),
      backgroundColor: accentWash(true),
    },
    topUpText: { color: sectionAccent(), fontSize: 12, fontWeight: "700" },
    confirmActions: { flexDirection: "row", gap: 10, marginTop: 4 },
    cancelButton: {
      flex: 1,
      minHeight: 42,
      paddingHorizontal: 14,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: COLORS.surface,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
    },
    cancelButtonText: { color: COLORS.text, fontSize: 13, fontWeight: "700" },
    submitButton: {
      flex: 1,
      minHeight: 42,
      paddingHorizontal: 14,
      borderRadius: 12,
      overflow: "hidden",
      alignItems: "center",
      justifyContent: "center",
    },
    submitButtonText: { color: WALLET_ON_GRADIENT, fontSize: 13, fontWeight: "700" },
    pressed: { opacity: 0.85 },
    disabled: { opacity: 0.5 },
  });
