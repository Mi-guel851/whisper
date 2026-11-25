import { borderlessPopupStyle } from "@/lib/popupChrome";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import * as Clipboard from "expo-clipboard";
import { LinearGradient } from "expo-linear-gradient";
import React, { useEffect, useRef, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import { Sheet } from "@/components/Sheet";
import { ArrowDownLeftGlyph, ArrowUpRightGlyph } from "@/components/CoinsGlyph";
import { formatTransferTimestamp } from "@/lib/coins";
import { vibrate } from "@/lib/haptics";
import { useToast } from "@/lib/toast";
import { COLORS, FILLS, GLASS, GRADIENT_COLORS, RADIUS, useStyles } from "@/lib/theme";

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

  const success = receipt?.status === "completed";
  /* A transfer receipt fetched from history can be either side of the
     transfer, and a fresh one is always outgoing since only the sender
     initiates. A ledger receipt sets this from the sign of the amount. */
  const incoming = receipt?.direction === "in";

  const accent = success ? COLORS.success : COLORS.danger;

  /* Transfers only. A ledger row has no fee, and a "Fee: None" line on a
     streak reward is a question the user never asked. */
  const showFee = receipt?.hasFee === true;

  /* Built as data so the first visible row can skip the divider — the web's
     `divide-y` draws between rows, never above the first. */
  const rows: { label: string; value: string; mono?: boolean; emphasis?: boolean }[] = receipt
    ? [
        { label: "Transaction type", value: receipt.typeLabel || "Coin Transfer" },
        ...(receipt.detail ? [{ label: "Details", value: receipt.detail }] : []),
        ...(receipt.senderAddress ? [{ label: "From", value: receipt.senderAddress, mono: true }] : []),
        ...(receipt.recipientAddress ? [{ label: "To", value: receipt.recipientAddress, mono: true }] : []),
        ...(showFee
          ? [
              {
                label: "Fee",
                value: (receipt.fee ?? 0) > 0 ? `${(receipt.fee ?? 0).toLocaleString()} coins` : "None",
              },
            ]
          : []),
        { label: "Date", value: formatTransferTimestamp(receipt.createdAt) },
        ...(typeof receipt.newBalance === "number" && success && !incoming
          ? [{ label: "New balance", value: `${receipt.newBalance.toLocaleString()} coins`, emphasis: true }]
          : []),
      ]
    : [];

  return (
    <Sheet visible={Boolean(receipt)} onClose={onClose} scroll={false}>
      {receipt ? (
        <View style={borderlessPopupStyle(styles.body)}>
          {/* Status seal */}
          <View style={borderlessPopupStyle(styles.statusBlock)}>
            <View style={borderlessPopupStyle([styles.statusSeal, success ? styles.successSeal : styles.failureSeal])}>
              <Ionicons name={success ? "checkmark" : "close"} size={30} color={accent} />
            </View>
            <Text style={[styles.statusText, { color: accent }]}>{success ? "Successful" : "Failed"}</Text>
            <View style={borderlessPopupStyle(styles.amountRow)}>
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
          <View style={borderlessPopupStyle(styles.tear)} />

          <View style={borderlessPopupStyle(styles.rows)}>
            {rows.map((row, index) => (
              <ReceiptRow
                key={row.label}
                label={row.label}
                value={row.value}
                mono={row.mono}
                emphasis={row.emphasis}
                first={index === 0}
              />
            ))}
          </View>

          {/* Reference sits apart from the rows — it's the one value a user
              copies out, so it gets its own affordance. */}
          <Pressable
            onPress={() => void copyReference()}
            style={borderlessPopupStyle(({ pressed }) => [styles.reference, pressed && styles.pressed])}
            accessibilityRole="button"
            accessibilityLabel="Copy reference"
          >
            <View style={borderlessPopupStyle(styles.referenceCopy)}>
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

          <View style={borderlessPopupStyle(styles.actions)}>
            {!success && onRetry ? (
              <Pressable
                onPress={onRetry}
                style={borderlessPopupStyle(({ pressed }) => [styles.retryButton, pressed && styles.pressed])}
                accessibilityRole="button"
                accessibilityLabel="Try again"
              >
                <Text style={styles.retryText}>Try again</Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={onClose}
              style={borderlessPopupStyle(({ pressed }) => [styles.doneButton, pressed && styles.pressed])}
              accessibilityRole="button"
              accessibilityLabel="Done"
            >
              <LinearGradient
                colors={[...GRADIENT_COLORS]}
                start={{ x: 0, y: 0.5 }}
                end={{ x: 1, y: 0.5 }}
                style={borderlessPopupStyle(StyleSheet.absoluteFill)}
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
  first = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
  emphasis?: boolean;
  first?: boolean;
}) {
  const styles = useStyles(makeStyles);
  return (
    <View style={[styles.row, first ? styles.rowFirst : undefined]}>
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
    /* Web receipt seal: soft 16% wash, 45% ring — the theme's own softs are fainter. */
    successSeal: {
      backgroundColor: GLASS.tint === "light" ? "rgba(18,161,80,0.16)" : "rgba(34,197,94,0.16)",
      borderColor: GLASS.tint === "light" ? "rgba(18,161,80,0.45)" : "rgba(34,197,94,0.45)",
    },
    failureSeal: {
      backgroundColor: GLASS.tint === "light" ? "rgba(217,45,32,0.16)" : "rgba(239,68,68,0.16)",
      borderColor: GLASS.tint === "light" ? "rgba(217,45,32,0.45)" : "rgba(239,68,68,0.45)",
    },
    /* Web eyebrow: uppercase, tracking 0.28em. */
    statusText: { fontSize: 11, lineHeight: 15, fontWeight: "700", letterSpacing: 3.08, textTransform: "uppercase", marginTop: 16 },
    amountRow: { flexDirection: "row", alignItems: "baseline", gap: 8, marginTop: 8 },
    amount: { fontSize: 32, lineHeight: 32, fontWeight: "900", fontVariant: ["tabular-nums"] }, // leading-none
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
    rowFirst: { borderTopWidth: 0 }, // divide-y: no divider above the first row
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
      backgroundColor: FILLS[1], // web: bg-[color:var(--theme-chip)] at 16px/12px padding
    },
    referenceCopy: { flex: 1, minWidth: 0 },
    referenceLabel: { color: COLORS.muted, fontSize: 11, letterSpacing: 1.98, fontWeight: "400", textTransform: "uppercase" }, // tracking-[0.18em]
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
    retryText: { color: COLORS.text, fontSize: 15, fontWeight: "700" }, // .premium-button: 0.9375rem
    doneButton: {
      flex: 1,
      overflow: "hidden",
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 10,
      borderRadius: RADIUS.lg,
    },
    doneText: { color: COLORS.contrast, fontSize: 15, fontWeight: "700" }, // text-[0.9375rem] font-bold
    pressed: { opacity: 0.85 },
  });

export default CoinReceiptSheet;
