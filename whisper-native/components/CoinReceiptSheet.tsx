import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import { LinearGradient } from "expo-linear-gradient";
import React, { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Sheet } from "@/components/Sheet";
import { vibrate } from "@/lib/haptics";
import { useToast } from "@/lib/toast";
import { COLORS, GLASS, GRADIENT_COLORS, RADIUS, useStyles } from "@/lib/theme";

export type CoinReceipt = {
  status?: "completed" | "failed";
  amount: number;
  typeLabel: string;
  detail: string;
  createdAt: string;
  reference: string;
};

function dateLabel(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Native receipt for settled spends, purchases, rewards, and transfers.
 *  One full static page — compact type and icons so nothing needs a scroll. */
export function CoinReceiptSheet({
  receipt,
  onClose,
}: {
  receipt: CoinReceipt | null;
  onClose: () => void;
}) {
  const styles = useStyles(makeStyles);
  const { showToast } = useToast();
  const [copied, setCopied] = useState(false);
  const success = receipt?.status !== "failed";

  const copyReference = async () => {
    if (!receipt?.reference || receipt.reference === "—") return;
    try {
      await Clipboard.setStringAsync(receipt.reference);
      setCopied(true);
      vibrate("success");
      showToast("Reference copied", { variant: "subtle" });
      setTimeout(() => setCopied(false), 1800);
    } catch {
      showToast("Couldn't copy the reference.", { variant: "error" });
    }
  };

  return (
    <Sheet visible={Boolean(receipt)} onClose={onClose} scroll={false}>
      {receipt ? (
        <View style={styles.body}>
          <View style={styles.statusBlock}>
            <View style={[styles.statusSeal, success ? styles.successSeal : styles.failureSeal]}>
              <Ionicons name={success ? "checkmark" : "close"} size={26} color={success ? COLORS.success : COLORS.danger} />
            </View>
            <Text style={[styles.statusText, { color: success ? COLORS.success : COLORS.danger }]}>{success ? "SUCCESSFUL" : "FAILED"}</Text>
            <View style={styles.amountRow}>
              <Ionicons name={success ? "arrow-up" : "close"} size={18} color={success ? COLORS.success : COLORS.danger} />
              <Text style={styles.amount}>{Math.abs(receipt.amount)}</Text>
              <Text style={styles.coins}>coins</Text>
            </View>
          </View>

          <View style={styles.tear} />

          <View style={styles.rows}>
            <ReceiptRow label="Transaction type" value={receipt.typeLabel} />
            <ReceiptRow label="Details" value={receipt.detail} />
            <ReceiptRow label="Date" value={dateLabel(receipt.createdAt)} />
          </View>

          <Pressable onPress={() => void copyReference()} style={styles.reference} accessibilityRole="button" accessibilityLabel="Copy reference">
            <View style={styles.referenceCopy}>
              <Text style={styles.referenceLabel}>REFERENCE</Text>
              <Text style={styles.referenceValue} numberOfLines={1}>{receipt.reference}</Text>
            </View>
            <Ionicons name={copied ? "checkmark" : "copy-outline"} size={15} color={copied ? COLORS.success : COLORS.muted} />
          </Pressable>

          <Pressable onPress={onClose} style={({ pressed }) => [styles.done, pressed && styles.pressed]}>
            <LinearGradient colors={GRADIENT_COLORS} style={StyleSheet.absoluteFill} />
            <Text style={styles.doneText}>Done</Text>
          </Pressable>
        </View>
      ) : null}
    </Sheet>
  );
}

function ReceiptRow({ label, value }: { label: string; value: string }) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue} numberOfLines={2}>{value}</Text>
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  body: { paddingTop: 2, paddingBottom: 2 },
  statusBlock: { alignItems: "center" },
  statusSeal: { width: 64, height: 64, borderRadius: 32, alignItems: "center", justifyContent: "center", borderWidth: 1 },
  successSeal: { backgroundColor: COLORS.successSoft, borderColor: COLORS.success },
  failureSeal: { backgroundColor: COLORS.dangerSoft, borderColor: COLORS.danger },
  statusText: { fontSize: 11, fontWeight: "900", letterSpacing: 2, marginTop: 12 },
  amountRow: { flexDirection: "row", alignItems: "baseline", gap: 6, marginTop: 8 },
  amount: { color: COLORS.text, fontSize: 32, lineHeight: 36, fontWeight: "900", fontVariant: ["tabular-nums"] },
  coins: { color: COLORS.muted, fontSize: 12, fontWeight: "800" },
  tear: { height: 1, borderTopWidth: 1, borderTopColor: GLASS.border, borderStyle: "dashed", marginVertical: 14 },
  rows: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: GLASS.border },
  row: { minHeight: 40, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: GLASS.border },
  rowLabel: { color: COLORS.muted, fontSize: 12.5 },
  rowValue: { flex: 1, color: COLORS.text, fontSize: 12.5, fontWeight: "800", textAlign: "right" },
  reference: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 12, paddingHorizontal: 12, paddingVertical: 10, borderRadius: RADIUS.lg, borderWidth: 1, borderColor: GLASS.border, backgroundColor: GLASS.buttonSecondary.bg },
  referenceCopy: { flex: 1, minWidth: 0 },
  referenceLabel: { color: COLORS.muted, fontSize: 9.5, letterSpacing: 1.6, fontWeight: "700" },
  referenceValue: { color: COLORS.text, fontSize: 12, fontWeight: "700", marginTop: 3, fontVariant: ["tabular-nums"] },
  done: { height: 44, borderRadius: RADIUS.pill, overflow: "hidden", alignItems: "center", justifyContent: "center", marginTop: 12 },
  doneText: { color: COLORS.contrast, fontSize: 14, fontWeight: "900" },
  pressed: { opacity: 0.82, transform: [{ scale: 0.98 }] },
});

export default CoinReceiptSheet;
