import { ProfileSurface } from "@/components/profile/ProfileSurface";
import { StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { LinearGradient } from "expo-linear-gradient";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { WhisperCoinIcon } from "@/components/WhisperCoinIcon";
import CoinChestIllustration from "./CoinChestIllustration";
import { COLORS, GLASS, GRADIENT_COLORS, useStyles } from "@/lib/theme";

/** Web WalletChip/CSS geometry with the same chest artwork; no live blur. */
export function ProfileWalletCard({ balance, onPress, onPressIn }: { balance: number; onPress: () => void; onPressIn?: () => void }) {
  const styles = useStyles(makeStyles);
  return <ProfileSurface radius={20} style={{ marginTop: 18, alignSelf: "stretch" }}><View style={styles.card}>
    <LinearGradient pointerEvents="none" colors={["rgba(34,211,238,0.08)", "rgba(139,92,246,0.06)", "transparent"]} start={{x:1,y:0.5}} end={{x:0,y:1}} style={StyleSheet.absoluteFill} />
    <View style={styles.copy}>
      <LinearGradient colors={GRADIENT_COLORS} style={styles.coin}>
        <WhisperCoinIcon size={25} />
      </LinearGradient>
      <View style={styles.detail}>
        <View style={styles.balanceRow}>
          <Text style={styles.balance} maxFontSizeMultiplier={1.2} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>{balance.toLocaleString()}</Text>
          <Text style={styles.label}>COINS</Text>
        </View>
        <Pressable onPress={onPress} onPressIn={onPressIn} accessibilityRole="button" accessibilityLabel={`Open the coin wallet. Balance ${balance.toLocaleString()} coins`} style={styles.action}>
          <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
          <Text style={styles.actionText}>Get coins</Text><Ionicons name="arrow-forward" size={14} color={COLORS.contrast} />
        </Pressable>
      </View>
    </View>
    <View pointerEvents="none" accessible={false} style={styles.art}><CoinChestIllustration /></View>
  </View></ProfileSurface>;
}

const makeStyles = () => StyleSheet.create({
  card: { alignSelf: "stretch", minHeight: 106, paddingVertical: 13, paddingLeft: 14, paddingRight: 12, borderRadius: 20, borderWidth: 0, borderColor: GLASS.borderStrong, backgroundColor: COLORS.surfaceSolid, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6, overflow: "hidden" },
  copy: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 10 },
  coin: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center", flexShrink: 0 },
  detail: { flexShrink: 1, minWidth: 0 },
  balanceRow: { flexDirection: "row", alignItems: "baseline", gap: 6, flexWrap: "wrap" },
  balance: { color: COLORS.text, fontSize: 22, fontWeight: "700", letterSpacing: -0.7, fontVariant: ["tabular-nums"] },
  label: { color: COLORS.muted, fontSize: 10, fontWeight: "700", letterSpacing: 1.1 },
  action: { alignSelf: "flex-start", marginTop: 9, minHeight: 31, borderRadius: 999, paddingHorizontal: 13, paddingVertical: 7, flexDirection: "row", alignItems: "center", gap: 6, overflow: "hidden" },
  actionText: { color: COLORS.contrast, fontSize: 12, fontWeight: "700" },
  art: { width: 104, minWidth: 70, flexShrink: 1, alignItems: "center" },
});
