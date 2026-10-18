import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import * as Clipboard from "expo-clipboard";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useRef, useState } from "react";
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { Sheet } from "@/components/Sheet";
import { CoinsGlyph } from "@/components/CoinsGlyph";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { SPRINGS } from "@/lib/theme";
import {
  TRANSFER_FEE,
  WALLET_ADDRESS_EXAMPLE,
  normalizeAddress,
  validateTransferAmount,
  walletAddressGroups,
} from "@/lib/coins";
import { vibrate } from "@/lib/haptics";
import { COLORS, FILLS, GLASS, GRADIENT_COLORS, useStyles } from "@/lib/theme";

/**
 * WHISPER NATIVE — Transfer Whisper Coins
 *
 * Pixel port of the web's components/wallet/TransferCoinsModal.tsx, so the
 * sheet that opens from the coin page's "Transfer coins" button reads exactly
 * like the web modal:
 *
 *   "Transfer Whisper Coins" / "Send coins straight to another Whispers
 *   wallet." → Available balance row → Recipient wallet address with the
 *   in-field Paste button and the green normalized-address echo → Amount with
 *   "Send max" → "No transfer fee" line → gradient "Send N coins" button →
 *   the instant-and-final warning.
 *
 * The behaviour is the web's too: errors appear on blur (touched), the sheet
 * cannot be dismissed mid-transfer, and one idempotency key is minted per
 * opening so a retry of the same attempt is a replay at the database, never a
 * second transfer. Every rule — address validity, self-transfer, amount,
 * balance — is re-enforced inside `transfer_whisper_coins`; these checks only
 * save a round trip.
 */

const MONO = Platform.select({ ios: "Menlo", default: "monospace" });

/** Fixed web identity marks from the modal. */
const COIN_YELLOW = "#FDE047"; // lucide Coins, text-yellow-200
const SEND_MAX_CYAN = "#67E8F9"; // text-cyan-300
const ERROR_RED = "#F87171"; // --theme-error on the dark card
const SUCCESS_GREEN = "#34D399"; // --theme-success / emerald-400

function newIdempotencyKey() {
  // The web's non-secure-context fallback, used unconditionally here: RN has
  // no global crypto.randomUUID, and this is still unique enough to key one
  // attempt — `k-<ms>-<9 base36 chars>`.
  return `k-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

export function TransferCoinsSheet({
  visible,
  onClose,
  balance,
  ownAddress,
  onSubmit,
}: {
  visible: boolean;
  onClose: () => void;
  balance: number;
  ownAddress: string | null;
  /**
   * Resolves once the transfer has been settled or rejected by the database.
   * `idempotencyKey` is stable across retries of the same attempt, so a
   * double-submit can never move coins twice.
   */
  onSubmit: (input: { address: string; amount: number; idempotencyKey: string }) => Promise<void>;
}) {
  const styles = useStyles(makeStyles);
  /* The confirm is the one press in this sheet that spends money, so it gets the
     app's own press curve (`SPRINGS.snappy`, what `GradientButton` and the FAB
     use) rather than an opacity change. */
  const submitScale = useSharedValue(1);
  const submitSpring = useAnimatedStyle(() => ({ transform: [{ scale: submitScale.value }] }));

  const [address, setAddress] = useState("");
  const [amount, setAmount] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [touched, setTouched] = useState({ address: false, amount: false });

  /* One key per attempt, minted when the sheet opens. The database treats a
     repeat of the same key as a replay and returns the original receipt. */
  const [idempotencyKey, setIdempotencyKey] = useState(newIdempotencyKey);

  /* Belt to the `submitting` braces: two taps in the same tick can both read
     `submitting === false` before either render lands. */
  const inFlightKey = useRef<string | null>(null);

  /* Reset for the next transfer once the sheet is dismissed — the web's
     adjust-during-render pattern, so no stale form ever paints. */
  const [wasVisible, setWasVisible] = useState(visible);
  if (wasVisible !== visible) {
    setWasVisible(visible);
    if (!visible) {
      setAddress("");
      setAmount("");
      setTouched({ address: false, amount: false });
      setSubmitting(false);
      setIdempotencyKey(newIdempotencyKey());
    }
  }

  const normalized = normalizeAddress(address);
  const isSelf = Boolean(normalized && ownAddress && normalized === ownAddress);

  const addressError = !address.trim()
    ? null
    : !normalized
      ? "That doesn't look like a Whispers wallet address."
      : isSelf
        ? "That's your own wallet — pick someone else's address."
        : null;

  const amountCheck = validateTransferAmount(amount, balance);
  const amountError = amountCheck.error;

  const ready = Boolean(normalized) && !isSelf && amountCheck.valid;

  const handlePaste = useCallback(async () => {
    const text = await Clipboard.getStringAsync();
    if (!text) return;
    setAddress(text.trim());
    setTouched((t) => ({ ...t, address: true }));
  }, []);

  const handleSubmit = useCallback(async () => {
    setTouched({ address: true, amount: true });
    if (!ready || !normalized) return;
    // Already submitting this exact attempt — ignore the repeat tap.
    if (inFlightKey.current === idempotencyKey) return;

    inFlightKey.current = idempotencyKey;
    setSubmitting(true);
    try {
      await onSubmit({ address: normalized, amount: Number(amount), idempotencyKey });
    } finally {
      setSubmitting(false);
    }
  }, [ready, normalized, amount, idempotencyKey, onSubmit]);

  const showAddressError = touched.address && addressError;
  const showAmountError = touched.amount && amountError;

  return (
    <Sheet
      visible={visible}
      onClose={submitting ? () => {} : onClose}
      title="Transfer Whisper Coins"
      subtitle="Send coins straight to another Whispers wallet."
      titleStyle={styles.sheetTitle}
      subtitleStyle={styles.sheetSubtitle}
      dismissable={!submitting}
      showClose={!submitting}
      scroll
    >
      <View style={styles.body}>
        {/* Available balance — the number every other field is judged
            against, so it sits above them rather than as a hint underneath. */}
        <View style={styles.balanceCard}>
          <LinearGradient
            colors={[...GRADIENT_COLORS]}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          />
          <View style={styles.balanceLeft}>
            <Text style={styles.fieldLabel}>Available balance</Text>
            <View style={styles.balanceValue}>
              <CoinsGlyph size={15} color={COIN_YELLOW} />
              <Text style={styles.balanceNumber}>{balance.toLocaleString()}</Text>
            </View>
          </View>
          {/* The label the pill carries everywhere else, so the number in this
              sheet is never a bare figure. */}
          <Text style={styles.balanceUnit}>COINS</Text>
        </View>

        {/* Recipient ------------------------------------------------------ */}
        <Text style={[styles.fieldLabel, styles.recipientLabel]}>Recipient wallet address</Text>
        {/* Paste sits *inside* the field rather than beside it — the web's
            call, so a 28-character address keeps the full width. */}
        <View style={styles.inputWrap}>
          <TextInput
            value={address}
            onChangeText={setAddress}
            onBlur={() => setTouched((t) => ({ ...t, address: true }))}
            editable={!submitting}
            autoCapitalize="characters"
            autoCorrect={false}
            autoComplete="off"
            placeholder={WALLET_ADDRESS_EXAMPLE}
            placeholderTextColor={COLORS.subtle}
            style={[styles.input, styles.addressInput]}
          />
          <Pressable
            onPress={() => void handlePaste()}
            disabled={submitting}
            hitSlop={6}
            style={({ pressed }) => [styles.pasteButton, pressed && styles.pastePressed, submitting && styles.disabled]}
            accessibilityRole="button"
            accessibilityLabel="Paste wallet address"
          >
            <Ionicons name="clipboard-outline" size={17} color={COLORS.muted} />
          </Pressable>
        </View>

        <View style={styles.messageSlot}>
          {showAddressError ? (
            <View style={styles.msgRow}>
              <Ionicons name="alert-circle-outline" size={13} color={ERROR_RED} />
              <Text style={[styles.msgError]}>{addressError}</Text>
            </View>
          ) : normalized && !isSelf ? (
            /* Grouped, not streamed: `WHISPERS · A1B2 · C3D4 · E5F6 · G7H8` is
               readable and scannable at a glance, which is what an address you
               are about to send money to has to be. Same grouping the wallet
               card and the web modal use, from the same helper. */
            <View style={styles.recipientChip}>
              <View style={styles.msgRow}>
                <Ionicons name="wallet-outline" size={13} color={SUCCESS_GREEN} />
                <Text style={styles.msgOk} numberOfLines={1}>
                  {walletAddressGroups(normalized).join("  ·  ")}
                </Text>
              </View>
              <Text style={styles.recipientHint}>Recipient</Text>
            </View>
          ) : null}
        </View>

        {/* Amount -------------------------------------------------------- */}
        <View style={styles.amountHead}>
          <Text style={styles.fieldLabel}>Amount</Text>
          <Pressable
            onPress={() => {
              setAmount(String(balance));
              setTouched((t) => ({ ...t, amount: true }));
            }}
            disabled={submitting || balance <= 0}
            style={({ pressed }) => [styles.sendMax, pressed && styles.pastePressed, (submitting || balance <= 0) && styles.disabled]}
            accessibilityRole="button"
            accessibilityLabel="Send max"
          >
            <Text style={styles.sendMaxText}>Send max</Text>
          </Pressable>
        </View>
        <View style={styles.inputWrap}>
          {/* The coin marks the field as a currency amount before anything is
              typed — the web's reasoning: without it this reads as a bare
              number box. */}
          <View style={styles.amountLead} pointerEvents="none">
            <CoinsGlyph size={17} color={COIN_YELLOW} />
          </View>
          <TextInput
            value={amount}
            onChangeText={(value) => setAmount(value.replace(/[^\d]/g, ""))}
            onBlur={() => setTouched((t) => ({ ...t, amount: true }))}
            editable={!submitting}
            keyboardType="number-pad"
            placeholder="0"
            placeholderTextColor={COLORS.subtle}
            style={[styles.input, styles.amountInput]}
          />
        </View>

        <View style={styles.messageSlot}>
          {showAmountError ? (
            <View style={styles.msgRow}>
              <Ionicons name="alert-circle-outline" size={13} color={ERROR_RED} />
              <Text style={styles.msgError}>{amountError}</Text>
            </View>
          ) : null}
        </View>

        {TRANSFER_FEE === 0 ? <Text style={styles.feeNote}>No transfer fee — the recipient gets the full amount.</Text> : null}

        {/* premium-button-primary: gradient pill, white ink. */}
        <Animated.View style={[styles.submitWrap, submitSpring]}>
        <Pressable
          onPress={() => {
            vibrate("tap");
            void handleSubmit();
          }}
          onPressIn={() => {
            submitScale.value = withSpring(0.965, SPRINGS.snappy);
          }}
          onPressOut={() => {
            submitScale.value = withSpring(1, SPRINGS.snappy);
          }}
          disabled={!ready || submitting}
          style={({ pressed }) => [styles.submit, pressed && styles.pastePressed, (!ready || submitting) && styles.disabled]}
          accessibilityRole="button"
          accessibilityLabel="Send coins"
        >
          <LinearGradient
            colors={[...GRADIENT_COLORS]}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={StyleSheet.absoluteFill}
          />
          {submitting ? (
            <>
              <ActivityIndicator size="small" color="#FFFFFF" />
              <Text style={styles.submitText}>Processing transfer…</Text>
            </>
          ) : (
            <>
              <Text style={styles.submitText}>{`Send${amountCheck.valid ? ` ${Number(amount).toLocaleString()} coins` : " coins"}`}</Text>
              <Ionicons name="arrow-forward" size={16} color="#FFFFFF" />
            </>
          )}
        </Pressable>
        </Animated.View>

        <Text style={styles.legalNote}>
          Transfers are instant and final. Double-check the address — coins sent to the wrong wallet can&apos;t be
          recalled.
        </Text>
      </View>
    </Sheet>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    // The web Modal's header: 20px/700 title, 14px secondary description.
    sheetTitle: { fontSize: 20, fontWeight: "700", letterSpacing: -0.28 },
    sheetSubtitle: { fontSize: 14, fontWeight: "400", color: COLORS.textSoft, paddingTop: 6 },
    body: { paddingTop: 2, paddingBottom: 8 },
    balanceCard: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      borderRadius: 20,
      overflow: "hidden",
      paddingHorizontal: 16,
      paddingVertical: 13,
      backgroundColor: FILLS[1], // var(--fill-2)
      borderWidth: 1,
      borderColor: GLASS.border,
    },
    balanceLeft: { flex: 1, minWidth: 0, gap: 4 },
    balanceUnit: { color: "#fff", opacity: 0.8, fontSize: 9.5, fontWeight: "900", letterSpacing: 1 },
    fieldLabel: { color: COLORS.textSoft, fontSize: 13, fontWeight: "600" }, // text-[0.8125rem] text-secondary
    balanceValue: { flexDirection: "row", alignItems: "center", gap: 6 },
    balanceNumber: { color: "#fff", fontSize: 19, fontWeight: "900", letterSpacing: -0.4, fontVariant: ["tabular-nums"] },
    recipientLabel: { marginTop: 20 }, // mt-5
    inputWrap: { marginTop: 8, justifyContent: "center" },
    input: {
      borderRadius: 16, // .premium-input
      borderWidth: 1,
      borderColor: GLASS.border,
      backgroundColor: COLORS.card,
      minHeight: 48,
      paddingHorizontal: 15,
      paddingVertical: 13,
      color: COLORS.text,
      fontSize: 16,
    },
    addressInput: { fontFamily: MONO, fontSize: 15, letterSpacing: -0.3, paddingRight: 52 }, // .premium-input-action
    pasteButton: {
      position: "absolute",
      right: 8,
      top: "50%",
      marginTop: -18,
      width: 36,
      height: 36,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
    },
    pastePressed: { opacity: 0.7 },
    disabled: { opacity: 0.5 },
    messageSlot: { minHeight: 22, paddingTop: 8 },
    msgRow: { flexDirection: "row", alignItems: "center", gap: 6 },
    msgError: { color: ERROR_RED, fontSize: 12, fontWeight: "500", flexShrink: 1 },
    msgOk: { color: SUCCESS_GREEN, fontSize: 12.5, fontFamily: MONO, flexShrink: 1, fontWeight: "700" },
    recipientChip: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, marginTop: 2, paddingHorizontal: 11, paddingVertical: 8, borderRadius: 14, borderWidth: 1, borderColor: GLASS.border, backgroundColor: FILLS[0] },
    recipientHint: { color: COLORS.subtle, fontSize: 9.5, fontWeight: "800", letterSpacing: 0.9, textTransform: "uppercase" },
    amountHead: { marginTop: 16, flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 12 }, // web: mt-4
    sendMax: {
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 4,
      backgroundColor: FILLS[0], // var(--fill-1)
    },
    sendMaxText: { color: SEND_MAX_CYAN, fontSize: 12, fontWeight: "700" },
    amountLead: { position: "absolute", left: 14, top: "50%", marginTop: -9, zIndex: 1 },
    amountInput: { paddingLeft: 44, fontSize: 18, fontWeight: "900", fontVariant: ["tabular-nums"] }, // .premium-input-lead
    feeNote: { color: COLORS.subtle, fontSize: 12, marginTop: 4 },
    submitWrap: { marginTop: 20 }, // mt-5
    submit: {
      overflow: "hidden",
      borderRadius: 999, // the reference wallets send from a full-round pill
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingVertical: 12,
    },
    submitText: { color: "#FFFFFF", fontSize: 15, fontWeight: "700" }, // .premium-button: 650 → closest native weight
    legalNote: { marginTop: 12, textAlign: "center", fontSize: 11, lineHeight: 18, color: COLORS.subtle }, // leading-relaxed
  });

export default TransferCoinsSheet;
