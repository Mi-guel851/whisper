import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, { FadeInDown, useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";

import { CoinBadge } from "@/components/CoinBadge";
import { CoinReceiptSheet, type CoinReceipt } from "@/components/CoinReceiptSheet";
import { CoinTipSheet } from "@/components/CoinTipSheet";
import { ConfirmSheet } from "@/components/Sheet";
import { Screen } from "@/components/Screen";
import { BLUR_METHOD } from "@/lib/blur";
import {
  COIN_PACKAGES,
  FEED_POST_COST,
  HINT_UNLOCK_COST,
  SEND_IMAGE_COST,
  SEND_VOICE_COST,
  UNLOCK_CHAT_COST,
  fetchTransactions,
  fetchWallet,
  type CoinPackage,
} from "@/lib/coins";
import { formatCoins, timeAgo } from "@/lib/format";
import { vibrate } from "@/lib/haptics";
import { describeOutcome, useCoinPricing, useCoinPurchase } from "@/lib/paystack";
import { useSession } from "@/lib/session";
import { useToast } from "@/lib/toast";
import { COLORS, FILLS, GLASS, GRADIENT_COLORS, SPRINGS, useStyles } from "@/lib/theme";
import type { CoinTransaction, Wallet } from "@/lib/types";

/**
 * WHISPER NATIVE 3.0 — Coin Store Premium Rebuild
 * Root modal route: pushed via /coins from the feed badge and settings.
 */
export default function CoinsScreen() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { userId } = useSession();
  const { showToast } = useToast();
  const { purchase, ready, unavailableReason } = useCoinPurchase();
  const pricing = useCoinPricing(userId);

  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [transactions, setTransactions] = useState<CoinTransaction[]>([]);
  const [selected, setSelected] = useState<CoinPackage | null>(null);
  const [buying, setBuying] = useState(false);
  const [tipOpen, setTipOpen] = useState(false);
  const [cancelNotice, setCancelNotice] = useState(false);
  const [receipt, setReceipt] = useState<CoinReceipt | null>(null);

  const load = useCallback(async () => {
    if (!userId) return;
    const [row, history] = await Promise.all([fetchWallet(userId), fetchTransactions(userId, 20)]);
    setWallet(row);
    setTransactions(history);
  }, [userId]);

  useEffect(() => { void load(); }, [load]);

  const buy = useCallback(async (pkg: CoinPackage) => {
    if (!userId || buying) return;
    if (!ready) { showToast(unavailableReason ?? "Payments not configured.", { variant: "warning" }); return; }
    setBuying(true); setSelected(pkg);
    const outcome = await purchase(pkg, { country: pricing.country, rates: pricing.rates });
    setBuying(false); setSelected(null);
    if (outcome.kind === "credited") {
      vibrate("success"); showToast(`Added ${formatCoins(pkg.coins)} coins`, { variant: "success" });
      await load(); return;
    }
    if (outcome.kind === "cancelled") { setCancelNotice(true); return; }
    const described = describeOutcome(outcome, pkg.coins);
    showToast(described.message, { variant: described.tone === "error" ? "error" : "subtle" });
  }, [buying, load, pricing.country, pricing.rates, purchase, ready, showToast, unavailableReason, userId]);

  return (
    <Screen padded={false} edges={["top", "left", "right"]}>
      <BlurView intensity={80} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={styles.header}>
        <Pressable onPress={() => router.back()} hitSlop={10}><Ionicons name="chevron-back" size={24} color={COLORS.text} /></Pressable>
        <Text style={styles.headerTitle}>Coin Store</Text>
        <CoinBadge balance={wallet?.balance ?? null} />
      </BlurView>

      <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 40 }]} showsVerticalScrollIndicator={false}>
        <Animated.View entering={FadeInDown.springify()}>
          <BlurView intensity={70} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={styles.infoCard}>
             <View style={styles.infoHead}>
                <Ionicons name="diamond" size={20} color={COLORS.cyan} />
                <Text style={styles.infoTitle}>Whisper Coins</Text>
             </View>
             <Text style={styles.infoBody}>Buy coins for whisper hints, image sends, and one-time inbox chat access from one premium wallet.</Text>
             <View style={styles.costGrid}>
                {[
                  { label: "Chat unlock", value: UNLOCK_CHAT_COST },
                  { label: "Photo", value: SEND_IMAGE_COST },
                  { label: "Voice note", value: SEND_VOICE_COST },
                  { label: "Hint", value: HINT_UNLOCK_COST },
                  { label: "Post", value: FEED_POST_COST },
                ].map((item) => (
                  <View key={item.label} style={styles.costChip}>
                    <Text style={styles.costValue}>{item.value}</Text>
                    <Text style={styles.costLabel}>{item.label}</Text>
                  </View>
                ))}
             </View>
             <Pressable
               onPress={() => setTipOpen(true)}
               style={styles.transferButton}
               accessibilityRole="button"
               accessibilityLabel="Transfer coins to another Whispers wallet"
             >
               <Ionicons name="paper-plane-outline" size={17} color={COLORS.cyan} />
               <Text style={styles.transferText}>Transfer coins</Text>
               <Ionicons name="chevron-forward" size={16} color={COLORS.subtle} />
             </Pressable>
          </BlurView>
        </Animated.View>

        <Text style={styles.sectionLabel}>PACKAGES</Text>

        <View style={styles.packagesContainer}>
          {COIN_PACKAGES.map((pkg, idx) => (
            <PackageCardItem key={pkg.coins} pkg={pkg} price={pricing.priceFor(pkg)} busy={buying && selected?.coins === pkg.coins} onBuy={() => void buy(pkg)} index={idx} />
          ))}
        </View>

        <Text style={styles.sectionLabel}>RECENT ACTIVITY</Text>
        <BlurView intensity={70} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={styles.activityCard}>
          {transactions.length === 0 ? (
            <View style={styles.emptyHistory}><Text style={styles.emptyText}>No activity yet</Text></View>
          ) : (
            transactions.map((row) => (
              <TransactionRowItem
                key={row.id}
                row={row}
                onPress={() => setReceipt({
                  status: "completed",
                  amount: row.amount,
                  typeLabel: transactionTypeLabel(row.transaction_type, row.amount),
                  detail: row.description || "Wallet activity",
                  createdAt: row.created_at,
                  reference: row.reference || row.id,
                })}
              />
            ))
          )}
        </BlurView>
      </ScrollView>

      <CoinTipSheet
        visible={tipOpen}
        onClose={() => setTipOpen(false)}
        balance={wallet?.balance ?? null}
        onDone={() => void load()}
      />
      <ConfirmSheet visible={cancelNotice} title="Cancelled" onConfirm={() => setCancelNotice(false)} onCancel={() => setCancelNotice(false)} />
      <CoinReceiptSheet receipt={receipt} onClose={() => setReceipt(null)} />
    </Screen>
  );
}

function PackageCardItem({ pkg, price, busy, onBuy, index }: { pkg: CoinPackage; price: string; busy: boolean; onBuy: () => void; index: number }) {
  const styles = useStyles(makeStyles);
  const scale = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  return (
    <Animated.View entering={FadeInDown.delay(index * 100).springify()} style={animatedStyle}>
      <Pressable onPressIn={() => { scale.value = withSpring(0.96, SPRINGS.snappy); }} onPressOut={() => { scale.value = withSpring(1, SPRINGS.snappy); }} onPress={onBuy}>
        <BlurView intensity={70} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={styles.packageCard}>
           <View style={styles.packageHead}>
             <View style={styles.packageCoins}>
                <Ionicons name="diamond" size={24} color={COLORS.cyan} />
                <View>
                  <Text style={styles.packageAmount}>{formatCoins(pkg.coins)}</Text>
                  <Text style={styles.packageSub}>{pkg.label}</Text>
                </View>
             </View>
             <Text style={styles.packagePrice}>{price}</Text>
           </View>
           <Text style={styles.packageDesc}>Instantly credited to your wallet after secure payment.</Text>
           <View style={styles.buyButton}>
              <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
              <Text style={styles.buyText}>{busy ? "Processing..." : "Buy Now"}</Text>
           </View>
        </BlurView>
      </Pressable>
    </Animated.View>
  );
}

function transactionTypeLabel(type: string, amount: number) {
  const normalized = type.toLowerCase();
  if (normalized.includes("feed") || normalized.includes("post") || amount < 0) return "Coin Spend";
  if (normalized.includes("purchase") || normalized.includes("topup") || normalized.includes("credit")) return "Coin Purchase";
  return "Coin Transfer";
}

function TransactionRowItem({ row, onPress }: { row: any; onPress: () => void }) {
  const styles = useStyles(makeStyles);
  const incoming = row.amount > 0;
  return (
    <Pressable onPress={onPress} style={styles.transaction} accessibilityRole="button" accessibilityLabel="Open transaction receipt">
       <View style={[styles.transIcon, { backgroundColor: incoming ? COLORS.successSoft : COLORS.dangerSoft }]}>
          <Ionicons name={incoming ? "arrow-down" : "arrow-up"} size={14} color={incoming ? COLORS.success : COLORS.danger} />
       </View>
       <View style={{ flex: 1 }}>
          <Text style={styles.transTitle}>{row.description || "Activity"}</Text>
          <Text style={styles.transTime}>{timeAgo(row.created_at)}</Text>
       </View>
       <Text style={[styles.transAmount, { color: incoming ? COLORS.success : COLORS.muted }]}>{incoming ? "+" : "-"}{formatCoins(Math.abs(row.amount))}</Text>
    </Pressable>
  );
}

const makeStyles = () => StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingBottom: 16, borderBottomWidth: 1, borderBottomColor: COLORS.border, backgroundColor: GLASS.header.bg },
  headerTitle: { color: COLORS.text, fontSize: 20, fontWeight: "900" },
  scroll: { padding: 16, gap: 16 },
  infoCard: { borderRadius: 24, overflow: "hidden", borderWidth: 1, borderColor: GLASS.card.border, backgroundColor: GLASS.card.bg, padding: 20, gap: 12 },
  infoHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  infoTitle: { color: COLORS.text, fontSize: 20, fontWeight: "900" },
  infoBody: { color: COLORS.muted, fontSize: 14, lineHeight: 20 },
  costGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 },
  costChip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, backgroundColor: FILLS[1], alignItems: "center", minWidth: 80 },
  costValue: { color: COLORS.cyan, fontSize: 16, fontWeight: "900" },
  costLabel: { color: COLORS.subtle, fontSize: 10, fontWeight: "700" },
  transferButton: { minHeight: 46, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 13, borderRadius: 14, backgroundColor: GLASS.buttonSecondary.bg, borderWidth: 1, borderColor: GLASS.border },
  transferText: { flex: 1, color: COLORS.text, fontSize: 13.5, fontWeight: "800" },
  sectionLabel: { color: COLORS.subtle, fontSize: 12, fontWeight: "900", letterSpacing: 1, marginTop: 8 },
  packagesContainer: { gap: 12 },
  packageCard: { borderRadius: 24, overflow: "hidden", borderWidth: 1, borderColor: GLASS.card.border, backgroundColor: GLASS.card.bg, padding: 16, gap: 12 },
  packageHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  packageCoins: { flexDirection: "row", alignItems: "center", gap: 10 },
  packageAmount: { color: COLORS.text, fontSize: 24, fontWeight: "900" },
  packageSub: { color: COLORS.subtle, fontSize: 12, fontWeight: "600" },
  packagePrice: { color: COLORS.cyan, fontSize: 20, fontWeight: "900" },
  packageDesc: { color: COLORS.muted, fontSize: 13 },
  buyButton: { height: 48, borderRadius: 16, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  buyText: { color: COLORS.contrast, fontSize: 15, fontWeight: "800" },
  activityCard: { borderRadius: 24, overflow: "hidden", borderWidth: 1, borderColor: GLASS.card.border, backgroundColor: GLASS.card.bg, padding: 4 },
  emptyHistory: { padding: 40, alignItems: "center" },
  emptyText: { color: COLORS.muted, fontSize: 14 },
  transaction: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14 },
  transIcon: { width: 32, height: 32, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  transTitle: { color: COLORS.text, fontSize: 14, fontWeight: "700" },
  transTime: { color: COLORS.subtle, fontSize: 11 },
  transAmount: { fontSize: 15, fontWeight: "800" },
});
