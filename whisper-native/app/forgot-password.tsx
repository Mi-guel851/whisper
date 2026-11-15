import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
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
  AuthBackground,
  AuthBanner,
  AuthBrand,
  AuthButton,
  AuthHeading,
  EdgeGlow,
  EnterFade,
  GlassCard,
  GlowInput,
} from "@/components/ui";
import { apiBase } from "@/lib/feed";
import { vibrate } from "@/lib/haptics";
import { useToast } from "@/lib/toast";
import { COLORS, useStyles } from "@/lib/theme";
import { PasswordStrength } from "@/components/auth/PasswordStrength";
import { PASSWORD_RULE_MESSAGE, checkPassword } from "@/lib/passwordStrength";

/**
 * Reset password mirrors the web order exactly: compact brand lockup, back
 * link, key badge, heading, four fields, then one gradient action. There is no
 * native-only recovery footer or alternate auth content below the card.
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
            <EdgeGlow animated radius={24} intensity={0.68} bloom>
              <GlassCard
                radius={24}
                paddingHorizontal={20}
                paddingVertical={24}
                noShadow
              >
                <AuthBrand compact style={styles.brand} />

                <Pressable
                  onPress={() => ((router.canGoBack && router.canGoBack()) ? router.back() : router.replace("/(auth)/login"))}
                  style={styles.back}
                  hitSlop={8}
                  accessibilityRole="link"
                  accessibilityLabel="Back to login"
                >
                  <Ionicons name="chevron-back" size={16} color={COLORS.muted} />
                  <Text style={styles.backText}>Back to login</Text>
                </Pressable>

                <View style={styles.keyBadge}>
                  <Ionicons name="key-outline" size={24} color={COLORS.violet} />
                </View>

                <AuthHeading
                  title="Reset password"
                  subtitle="Enter your username and the recovery phrase you set when you signed up."
                  size={AUTH.titleSizeLarge}
                  align="center"
                  style={styles.heading}
                />

                <View style={styles.fields}>
                  <GlowInput
                    label="Username"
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
                  label="Reset password"
                  loading={loading}
                  disabled={loading}
                  onPress={() => void handleSubmit()}
                  style={styles.cta}
                />
                <Pressable
                  onPress={() => router.push("/support")}
                  accessibilityRole="link"
                  accessibilityLabel="Contact Support if you lost your recovery phrase"
                  style={{ alignItems: "center", marginTop: 18, paddingVertical: 10, gap: 4 }}
                >
                  <Text style={{ color: COLORS.muted, fontSize: 13 }}>Lost your recovery phrase?</Text>
                  <Text style={{ color: COLORS.violet, fontSize: 14, fontWeight: "700" }}>Contact Support</Text>
                </Pressable>
              </GlassCard>
            </EdgeGlow>
          </EnterFade>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: COLORS.background },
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
    back: {
      flexDirection: "row",
      alignItems: "center",
      alignSelf: "flex-start",
      gap: 3,
      paddingVertical: 4,
      marginBottom: 18,
    },
    backText: { color: COLORS.muted, fontSize: 13, fontWeight: "600" },
    keyBadge: {
      width: 52,
      height: 52,
      borderRadius: 16,
      alignSelf: "center",
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(139,92,246,0.14)",
      borderWidth: 1,
      borderColor: "rgba(167,139,250,0.26)",
    },
    heading: { marginTop: 16 },
    fields: { gap: 16, marginTop: 26 },
    banner: { marginTop: 16 },
    cta: { marginTop: 24 },
  });

