import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { GradientButton } from "@/components/GradientButton";
import { Sheet } from "@/components/Sheet";
import { router } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { ROUTES } from "@/constants/routes";
import { vibrate } from "@/lib/haptics";
import { useSession } from "@/lib/session";
import { useStyles } from "@/lib/theme";

/**
 * THE SIGN-IN PROMPT — what a signed-out tap on a gated control answers.
 *
 * The web has exactly one click-to-sign-in surface (`ProfileOptionsSheet`):
 * a sheet row that reads "Sign in" over the line "To add, report or block this
 * user", which closes the sheet and routes to `/login`. Everywhere else the web
 * *redirects* — a signed-out visitor never sees a dashboard to tap on. The
 * native app can be sitting on a tab while signed out (an inactivity sign-out,
 * a deep link, a session that expired mid-session), and there a gated control
 * used to do nothing at all: the wallet read a zero balance, "Open whispers"
 * silently stayed put, the streak chip simply vanished.
 *
 * So this is the web's row, promoted to a popup: the same label, the same
 * "To …" detail line, the same violet icon tile, inside the app's standard
 * centred sheet, with one gradient action that goes to `/(auth)/login` and one
 * way out. It is the only sign-in surface in the app, and it is reached only by
 * tapping something that genuinely needs an account.
 *
 * usage:
 *   const { gate, prompt } = useSignInGate();
 *   onPress={() => gate("To buy Whisper Coins", () => router.push(ROUTES.COINS))}
 *   … return <>{…}{prompt}</>;
 */
export function useSignInGate() {
  const { userId } = useSession();
  const [detail, setDetail] = useState<string | null>(null);

  const gate = useCallback(
    (detail: string, action: () => void) => {
      if (userId) {
        action();
        return;
      }
      vibrate("tap");
      setDetail(detail);
    },
    [userId]
  );

  const close = useCallback(() => setDetail(null), []);

  /* The node is built here so a call site renders `{prompt}` at the end of its
     tree and never has to hold a `visible` boolean of its own. */
  const prompt = <SignInPrompt visible={detail !== null} detail={detail ?? ""} onClose={close} />;

  return { gate, prompt, signedIn: Boolean(userId) };
}

export function SignInPrompt({
  visible,
  detail,
  onClose,
}: {
  visible: boolean;
  /** The web's "To …" line: what this particular tap needed an account for. */
  detail: string;
  onClose: () => void;
}) {
  const styles = useStyles(makeStyles);

  const go = useCallback(() => {
    onClose();
    vibrate("tap");
    router.push(ROUTES.LOGIN);
  }, [onClose]);

  return (
    <Sheet visible={visible} onClose={onClose} title="Sign in" variant="center">
      <View style={styles.row}>
        <View style={styles.icon}>
          <Ionicons name="log-in-outline" size={18} color="#a78bfa" />
        </View>
        <View style={styles.copy}>
          <Text style={styles.label}>Sign in</Text>
          <Text style={styles.detail}>{detail}</Text>
        </View>
      </View>

      <Text style={styles.body}>
        New here? Signing in creates your Whisper account, with your own
        anonymous link to share.
      </Text>

      <GradientButton label="Sign in" size="md" onPress={go} style={styles.cta} />

      <Pressable
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel="Not now"
        style={({ pressed }) => [styles.notNow, pressed && styles.pressed]}
      >
        <Text style={styles.notNowText}>Not now</Text>
      </Pressable>
    </Sheet>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    row: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 4 },
    icon: {
      width: 38,
      height: 38,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(124, 58, 237, 0.22)",
      borderWidth: 1,
      borderColor: "rgba(124, 58, 237, 0.4)",
    },
    copy: { flex: 1, minWidth: 0 },
    label: { color: "#ffffff", fontSize: 14, fontWeight: "700" },
    detail: { marginTop: 2, color: "#888888", fontSize: 12 },
    body: { marginTop: 12, color: "#888888", fontSize: 12, lineHeight: 18 },
    cta: { marginTop: 16 },
    notNow: { marginTop: 10, paddingVertical: 10, alignItems: "center" },
    pressed: { opacity: 0.85 },
    notNowText: { color: "#cccccc", fontSize: 13, fontWeight: "600" },
  });
