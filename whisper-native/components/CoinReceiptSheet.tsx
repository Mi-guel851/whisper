import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import { LinearGradient } from "expo-linear-gradient";
import React, { useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

import { Sheet } from "@/components/Sheet";
import { ArrowDownLeftGlyph, ArrowUpRightGlyph } from "@/components/CoinsGlyph";
import { formatTransferTimestamp } from "@/lib/coins";
import { vibrate } from "@/lib/haptics";
import { useToast } from "@/lib/toast";
import { COLORS, GLASS, GRADIENT_COLORS, RADIUS, useStyles } from "@/lib/theme";

/**
 * WHISPER NATIVE — wallet receipt
 *
 * Pixel port of the web's components/wallet/WalletReceiptModal.tsx: one
 * receipt for *every* wallet movement, not just transfers. A transfer receipt
 * is simply the superset — counterparty addresses, a fee row and a failure
 * state — so the three extras that describe a transfer are optional fields on
 * one shape, and purchases, spends, refunds, rewards and grants render in the
 * same visual language with those rows omitted.
 *
 * Everything on it is either a wallet address (masked by the database before
 * it reaches the client) or a number: no names, usernames, emails or user ids
 * — a receipt is the most screenshotted surface in the app.
 */
export type CoinReceipt = {
  status?: "completed" | "failed";
  amount: number;
  /** The "Transaction type" row. Defaults to "Coin Transfer" when absent. */
  typeLabel?: string;
  /** The ledger row's own wording; empty/null hides the row. */
  detail: string | null;
  createdAt: string;
  reference: string;
  /** Direction the coins moved. Defaults to "out" (a fresh send). */
  direction?: "in" | "out";
  /** Transfers only — render the Fee row. Ledger receipts leave this unset. */
  hasFee?: boolean;
  fee?: number;
  /** Counterparty, masked by the database. Null hides the row. */
  senderAddress?: string | null;
  recipientAddress?: string | null;
  /** Failure banner text, shown only on failed receipts. */
  failureReason?: string | null;
  /** The sender-side balance after a completed send — the "New balance" row. */
  newBalance?: number;
};

const MONO = Platform.OS === "ios" ? "Menlo" : "monospace";

export function CoinReceiptSheet({
  receipt,
  onClose,
  onRetry,
}: {
  receipt: CoinReceipt | null;
  onClose: () => void;
  /** Reopens the transfer form after a failure — the web's "Try again". */
  onRetry?: () => void;
}) {
  const styles = useStyles(makeStyles);
  const { showToast } = useToast();
  const [copied, setCopied] = useState(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (resetTimer.current) clearTimeout(resetTimer.current);
    };
  }, []);

  const reference = receipt?.reference;

  /* Clear the copied flag when a different receipt is shown — adjusted during
     render so the check mark never lingers into the next receipt's paint. */
  const [copiedFor, setCopiedFor] = useState(reference);
  if (copiedFor !== reference) {
    setCopiedFor(reference);
    setCopied(false);
  }

  const copyReference = async () => {
    if (!reference || reference === "—") return;
    try {
      await Clipboard.setStringAsync(reference);
      vibrate("tap");
      setCopied(true);
      if (resetTimer.current) clearTimeout(resetTimer.current);
      resetTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast("Couldn't copy the reference.", { variant: "error" });
    }
  };

  const success = receipt?.status !== "failed";
  /* A transfer receipt fetched from history can be either side of the
     transfer, and a fresh one is always outgoing since only the sender
     initiates. A ledger receipt sets this from the sign of the amount. */
  const incoming = receipt?.direction === "in";

  const accent = success ? COLORS.success : COLORS.danger;

  /* Transfers only. A ledger row has no fee, and a "Fee: None" line on a
     streak reward is a question the user never asked. */
  const showFee = receipt?.hasFee === true;

  return (
    <Sheet visible={Boolean(receipt)} onClose={onClose} scroll={false}>
      {receipt ? (
        <View style={styles.body}>
          {/* Status seal */}
          <View style={styles.statusBlock}>
            <View style={[styles.statusSeal, success ? styles.successSeal : styles.failureSeal]}>
              <Ionicons name={success ? "checkmark" : "close"} size={30} color={accent} />
            </View>
            <Text style={[styles.statusText, { color: accent }]}>{success ? "Successful" : "Failed"}</Text>
            <View style={styles.amountRow}>
              {incoming ? (
                <ArrowDownLeftGlyph size={22} color={success ? accent : COLORS.muted} />
              ) : (
                <ArrowUpRightGlyph size={22} color={success ? accent : COLORS.muted} />
              )}
              <Text style={[styles.amount, { color: success ? COLORS.text : COLORS.muted }]}>
                {/* Absolute value: the arrow already carries the direction, and a
                    minus sign next to a downward arrow reads as a double negative. */}
                {Math.abs(receipt.amount).toLocaleString()}
              </Text>
              <Text style={styles.coins}>coins</Text>
            </View>
            {!success && receipt.failureReason ? (
              <Text style={styles.failureBanner}>{receipt.failureReason}</Text>
            ) : null}
          </View>

          {/* Perforated tear line — the one overtly "receipt" flourish. */}
          <View style={styles.tear} />

          <View style={styles.rows}>
            <ReceiptRow label="Transaction type" value={receipt.typeLabel || "Coin Transfer"} />
            {receipt.detail ? <ReceiptRow label="Details" value={receipt.detail} /> : null}
            {receipt.senderAddress ? <ReceiptRow label="From" value={receipt.senderAddress} mono /> : null}
            {receipt.recipientAddress ? <ReceiptRow label="To" value={receipt.recipientAddress} mono /> : null}
            {showFee ? (
              <ReceiptRow label="Fee" value={(receipt.fee ?? 0) > 0 ? `${(receipt.fee ?? 0).toLocaleString()} coins` : "None"} />
            ) : null}
            <ReceiptRow label="Date" value={formatTransferTimestamp(receipt.createdAt)} />
            {typeof receipt.newBalance === "number" && success && !incoming ? (
              <ReceiptRow label="New balance" value={`${receipt.newBalance.toLocaleString()} coins`} emphasis />
            ) : null}
          </View>

          {/* Reference sits apart from the rows — it's the one value a user
              copies out, so it gets its own affordance. */}
          <Pressable
            onPress={() => void copyReference()}
            style={({ pressed }) => [styles.reference, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel="Copy reference"
          >
            <View style={styles.referenceCopy}>
              <Text style={styles.referenceLabel}>REFERENCE</Text>
              <Text style={styles.referenceValue} numberOfLines={1}>
                {receipt.reference}
              </Text>
            </View>
            <Ionicons
              name={copied ? "checkmark" : "copy-outline"}
              size={16}
              color={copied ? "#34D399" : COLORS.muted}
            />
          </Pressable>

          <View style={styles.actions}>
            {!success && onRetry ? (
              <Pressable
                onPress={onRetry}
                style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel="Try again"
              >
                <Text style={styles.retryText}>Try again</Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={onClose}
              style={({ pressed }) => [styles.doneButton, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel="Done"
            >
              <LinearGradient
                colors={[...GRADIENT_COLORS]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={StyleSheet.absoluteFill}
              />
              <Text style={styles.doneText}>Done</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </Sheet>
  );
}

function ReceiptRow({
  label,
  value,
  mono = false,
  emphasis = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
  emphasis?: boolean;
}) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text
        style={[styles.rowValue, mono && styles.rowMono, emphasis ? styles.rowEmphasis : styles.rowNormal]}
        numberOfLines={2}
      >
        {value}
      </Text>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    body: { paddingTop: 6, paddingBottom: 2 },
    statusBlock: { alignItems: "center" },
    statusSeal: { width: 64, height: 64, borderRadius: 32, alignItems: "center", justifyContent: "center", borderWidth: 1 },
    successSeal: { backgroundColor: COLORS.successSoft, borderColor: COLORS.success },
    failureSeal: { backgroundColor: COLORS.dangerSoft, borderColor: COLORS.danger },
    /* Web eyebrow: uppercase, tracking 0.28em. */
    statusText: { fontSize: 11, fontWeight: "900", letterSpacing: 2.8, textTransform: "uppercase", marginTop: 16 },
    amountRow: { flexDirection: "row", alignItems: "baseline", gap: 8, marginTop: 8 },
    amount: { fontSize: 32, lineHeight: 36, fontWeight: "900", fontVariant: ["tabular-nums"] },
    coins: { color: COLORS.muted, fontSize: 13, fontWeight: "700", marginBottom: 4 },
    failureBanner: {
      marginTop: 12,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 8,
      color: COLORS.danger,
      backgroundColor: COLORS.dangerSoft,
      fontSize: 13,
      fontWeight: "500",
      textAlign: "center",
    },
    tear: { height: 1, borderTopWidth: 1, borderTopColor: GLASS.border, borderStyle: "dashed", marginVertical: 20 },
    rows: {},
    row: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 16,
      paddingVertical: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: GLASS.border,
    },
    rowLabel: { flexShrink: 0, color: COLORS.muted, fontSize: 13 },
    rowValue: { flex: 1, color: COLORS.text, fontSize: 13, textAlign: "right" },
    rowMono: { fontFamily: MONO },
    rowNormal: { fontWeight: "600" },
    rowEmphasis: { fontWeight: "900" },
    reference: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      marginTop: 16,
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderRadius: RADIUS.lg,
      borderWidth: 1,
      borderColor: GLASS.border,
      backgroundColor: GLASS.buttonSecondary.bg,
    },
    referenceCopy: { flex: 1, minWidth: 0 },
    referenceLabel: { color: COLORS.muted, fontSize: 11, letterSpacing: 1.8, fontWeight: "700", textTransform: "uppercase" },
    referenceValue: {
      color: COLORS.text,
      fontSize: 13,
      fontWeight: "600",
      marginTop: 2,
      fontFamily: MONO,
      fontVariant: ["tabular-nums"],
    },
    actions: { flexDirection: "row", gap: 10, marginTop: 20 },
    retryButton: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 10,
      borderRadius: RADIUS.lg,
      backgroundColor: GLASS.tint === "light" ? "rgba(109,63,224,0.10)" : "rgba(139,92,246,0.12)",
      borderWidth: 1,
      borderColor: GLASS.tint === "light" ? "rgba(109,63,224,0.26)" : "rgba(139,92,246,0.26)",
    },
    retryText: { color: COLORS.text, fontSize: 14, fontWeight: "700" },
    doneButton: {
      flex: 1,
      overflow: "hidden",
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 10,
      borderRadius: RADIUS.lg,
    },
    doneText: { color: "#FFFFFF", fontSize: 14, fontWeight: "800" },
    pressed: { opacity: 0.85 },
  });

export default CoinReceiptSheet;
