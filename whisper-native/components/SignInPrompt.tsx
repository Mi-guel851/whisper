import { borderlessPopupStyle } from "@/lib/popupChrome";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { GradientButton } from "@/components/GradientButton";
import { GoogleMark } from "@/components/ui/GoogleMark";
import { Sheet } from "@/components/Sheet";
import { router } from "expo-router";
import { useCallback, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import { ROUTES } from "@/constants/routes";
import { vibrate } from "@/lib/haptics";
import { useSession } from "@/lib/session";
import { COLORS, FILLS, GLASS, RADIUS, useStyles } from "@/lib/theme";

/**
 * THE SIGN-IN PROMPT — what a signed-out tap on a gated control answers.
 *
 * A guest may read the public feed but must join before liking or replying.
 * Keep the tapped action in the heading and match the web guest gate: a small
 * branded privacy note, one clear gradient join action, Google through the
 * existing signup route and a quiet login link. Other signed-out native entry
 * points reuse this surface; none of them starts auth inside a modal.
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

  const go = useCallback((href: typeof ROUTES.LOGIN | typeof ROUTES.SIGNUP) => {
    onClose();
    vibrate("tap");
    router.push(href);
  }, [onClose]);

  const title = detail.startsWith("To ") ? `Sign up to ${detail.slice(3)}` : "Join Whisper";

  return (
    <Sheet visible={visible} onClose={onClose} title={title} subtitle="Everyone can explore. Join Whisper to take part." variant="center" scroll>
      <View style={borderlessPopupStyle(styles.body)}>
        <View style={borderlessPopupStyle(styles.intro)}>
          <View style={borderlessPopupStyle(styles.icon)}>
            <Ionicons name="lock-closed-outline" size={17} color={COLORS.violet} />
          </View>
          <Text style={styles.introText}>Your posts, replies and saved whispers stay with your account.</Text>
        </View>

        <View style={borderlessPopupStyle(styles.actions)}>
          <GradientButton label="Create a free account" size="md" onPress={() => go(ROUTES.SIGNUP)} />
          <Pressable
            onPress={() => go(ROUTES.SIGNUP)}
            accessibilityRole="button"
            accessibilityLabel="Continue with Google"
            style={borderlessPopupStyle(({ pressed }) => [styles.google, pressed && styles.pressed])}
          >
            <GoogleMark size={20} />
            <Text style={styles.googleText}>Continue with Google</Text>
          </Pressable>
        </View>

        <View style={borderlessPopupStyle(styles.footnote)}>
          <Text style={styles.footnoteText}>Already have one? </Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Log in" onPress={() => go(ROUTES.LOGIN)} hitSlop={10}>
            <Text style={styles.loginText}>Log in</Text>
          </Pressable>
        </View>
      </View>
    </Sheet>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    body: { paddingTop: 4, paddingBottom: 4 },
    intro: {
      flexDirection: "row", alignItems: "center", gap: 12, padding: 13,
      backgroundColor: FILLS[1], borderColor: COLORS.border, borderWidth: 1,
      borderRadius: RADIUS.lg,
    },
    icon: {
      width: 40, height: 40, borderRadius: 14, flexShrink: 0,
      alignItems: "center", justifyContent: "center",
      backgroundColor: FILLS[2], borderWidth: 1, borderColor: COLORS.border,
    },
    introText: { color: COLORS.muted, flex: 1, fontSize: 12.5, lineHeight: 19 },
    actions: { gap: 10, marginTop: 18 },
    google: {
      width: "100%", minHeight: 52, flexDirection: "row", gap: 10,
      alignItems: "center", justifyContent: "center", paddingHorizontal: 12,
      backgroundColor: "#ffffff", borderRadius: RADIUS.lg,
      borderWidth: 1, borderColor: "rgba(21,14,41,0.1)",
    },
    googleText: { color: "#16121f", fontSize: 14, fontWeight: "800" },
    footnote: {
      flexDirection: "row", alignItems: "center", justifyContent: "center",
      marginTop: 18, paddingTop: 14, borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: COLORS.border,
    },
    footnoteText: { color: COLORS.muted, fontSize: 13 },
    loginText: { color: GLASS.tint === "dark" ? "#B69BFF" : COLORS.violet, fontSize: 13, fontWeight: "800" },
    pressed: { opacity: 0.85 },
  });
