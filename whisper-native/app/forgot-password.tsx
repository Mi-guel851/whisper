import { router } from "expo-router";
import { useState } from "react";
import {
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  AUTH,
  AuthGlass,
  AuthBackButton,
  AuthBackground,
  AuthBanner,
  AuthBrand,
  AuthButton,
  AuthHeading,
  AuthWaveAccent,
  EnterFade,
  GlowInput,
} from "@/components/ui";
import { AuthIcon } from "@/components/ui/AuthIcons";
import { apiBase } from "@/lib/feed";
import { vibrate } from "@/lib/haptics";
import { useToast } from "@/lib/toast";
import { useStyles } from "@/lib/theme";
import { PasswordStrength } from "@/components/auth/PasswordStrength";
import { PASSWORD_RULE_MESSAGE, checkPassword } from "@/lib/passwordStrength";

/**
 * Reset password mirrors the web order exactly: back chevron, compact brand,
 * heading, the crossed ribbon, four fields, then one gradient action.
 */
export default function ForgotPassword() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { showToast } = useToast();

  const [username, setUsername] = useState("");
  const [phrase, setPhrase] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const clearError = () => {
    if (error) setError(null);
  };

  const handleSubmit = async () => {
    if (loading) return;
    setError(null);

    const cleanUsername = username.trim().toLowerCase();
    if (!cleanUsername) {
      setError("Enter your username.");
      return;
    }
    if (!phrase.trim()) {
      setError("Enter your recovery phrase.");
      return;
    }
    if (!checkPassword(newPassword).valid) {
      setError(PASSWORD_RULE_MESSAGE);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords don't match.");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(`${apiBase()}/api/reset-with-phrase`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: cleanUsername, phrase: phrase.trim(), newPassword }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };

      if (!res.ok) {
        setError(data.error || "Something went wrong.");
        vibrate("warning");
        return;
      }

      vibrate("success");
      showToast("Password updated! You can now log in. 🔒", { variant: "success" });
      router.replace("/(auth)/login");
    } catch {
      setError("Can't reach the server. Check your connection.");
      vibrate("warning");
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthGlass>
    <View style={styles.root}>
      <AuthBackground />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior="padding"
      >
        <ScrollView
          contentContainerStyle={[
            styles.scroll,
            {
              paddingTop: Math.max(insets.top, 16) + 12,
              paddingBottom: Math.max(insets.bottom, 20) + 24,
            },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          bounces={false}
        >
          <EnterFade style={styles.cardWrap}>
            <AuthBackButton
              label="Back to login"
              onPress={() => ((router.canGoBack && router.canGoBack()) ? router.back() : router.replace("/(auth)/login"))}
              style={styles.back}
            />
            <AuthBrand compact style={styles.brand} />

            <AuthHeading
              title="Reset Password"
              subtitle="Regain access to your account using your Recovery Key."
              size={AUTH.titleSizeLarge}
              align="center"
              style={styles.heading}
            />

            <View style={styles.wave}>
              <AuthWaveAccent />
            </View>

                <View style={styles.fields}>
                  <GlowInput
                    label="Username"
                    hideLabel
                    icon="at-outline"
                    value={username}
                    onChangeText={(value) => {
                      setUsername(value);
                      clearError();
                    }}
                    placeholder="yourname"
                    autoComplete="username"
                    autoCapitalize="none"
                    returnKeyType="next"
                    editable={!loading}
                  />

                  <GlowInput
                    label="Recovery phrase"
                    hideLabel
                    icon="key-outline"
                    value={phrase}
                    onChangeText={(value) => {
                      setPhrase(value);
                      clearError();
                    }}
                    placeholder="e.g. purple-ghost-echoes-42"
                    secureTextEntry
                    autoComplete="off"
                    editable={!loading}
                    returnKeyType="next"
                  />

                  <GlowInput
                    label="New password"
                    hideLabel
                    icon="lock-closed-outline"
                    value={newPassword}
                    onChangeText={(value) => {
                      setNewPassword(value);
                      clearError();
                    }}
                    placeholder="8+ characters, letters and numbers"
                    secureTextEntry
                    autoComplete="password-new"
                    textContentType="newPassword"
                    editable={!loading}
                    returnKeyType="next"
                  />
                  <PasswordStrength password={newPassword} />

                  <GlowInput
                    label="Confirm new password"
                    hideLabel
                    icon="lock-closed-outline"
                    value={confirmPassword}
                    onChangeText={(value) => {
                      setConfirmPassword(value);
                      clearError();
                    }}
                    placeholder="Repeat your new password"
                    secureTextEntry
                    autoComplete="password-new"
                    textContentType="newPassword"
                    editable={!loading}
                    returnKeyType="done"
                    onSubmitEditing={() => void handleSubmit()}
                    error={confirmPassword && newPassword !== confirmPassword ? "The passwords don't match." : null}
                  />
                </View>

                {error ? (
                  <AuthBanner tone="error" style={styles.banner}>
                    {error}
                  </AuthBanner>
                ) : null}

                <AuthButton
                  label="Reset Password"
                  icon="arrow-forward"
                  loading={loading}
                  disabled={loading}
                  onPress={() => void handleSubmit()}
                  style={styles.cta}
                />
                <View style={styles.lostRow}>
                  <Text style={styles.lostText}>Lost your recovery phrase? </Text>
                  <Pressable
                    onPress={() => router.push("/contact-support")}
                    accessibilityRole="link"
                    accessibilityLabel="Contact Support"
                    style={styles.lostLink}
                  >
                    <AuthIcon name="life-buoy" size={15} color={AUTH.link} />
                    <Text style={styles.lostLinkText}>Contact Support</Text>
                  </Pressable>
                </View>
          </EnterFade>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
    </AuthGlass>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: "#050208" },
    flex: { flex: 1 },
    scroll: {
      flexGrow: 1,
      justifyContent: "center",
      paddingHorizontal: 18,
    },
    cardWrap: {
      width: "100%",
      maxWidth: 400,
      alignSelf: "center",
    },
    brand: { marginBottom: 20 },
    back: { marginBottom: 12 },
    heading: { marginTop: 4 },
    wave: { alignItems: "center", marginTop: 14 },
    fields: { gap: 16, marginTop: 28 },
    lostRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      justifyContent: "center",
      alignItems: "center",
      marginTop: 24,
    },
    lostText: { color: AUTH.footnoteOnAuth, fontSize: 13, textAlign: "center" },
    lostLink: { flexDirection: "row", alignItems: "center", gap: 6 },
    lostLinkText: { color: AUTH.link, fontSize: 13, fontWeight: "700" },
    banner: { marginTop: 16 },
    cta: { marginTop: 24 },
  });

