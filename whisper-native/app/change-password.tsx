import React, { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Redirect, router } from "expo-router";

import { Screen } from "@/components/Screen";
import { AuthIcon } from "@/components/ui/AuthIcons";
import { AUTH, AuthBackground, AuthBrand, AuthButton, AuthGlass, AuthHeading, GlowInput } from "@/components/ui";
import { ROUTES } from "@/constants/routes";
import {
  FORCED_PASSWORD_RULES,
  FORCED_PASSWORD_RULE_MESSAGE,
  checkForcedPassword,
} from "@/lib/forcedPasswordChange";
import { safeErrorMessage } from "@/lib/errors";
import { useSession } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import { useToast } from "@/lib/toast";

/**
 * Replace the temporary password an admin set — the native twin of
 * `app/change-password/page.tsx`. No back door. New password, confirm,
 * the three live rules, then Contact support and Sign out.
 */
export default function ChangePassword() {
  const { userId, loading, signOut } = useSession();
  const { showToast } = useToast();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [passwordUpdated, setPasswordUpdated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const check = checkForcedPassword(password);

  async function clearFlagAndFinish() {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      setError("Your session has expired. Sign in again with your new password.");
      return false;
    }
    const { error: flagError } = await supabase
      .from("profiles")
      .update({ must_change_password: false, temp_password_set_at: null })
      .eq("id", user.id);
    if (flagError) {
      setError("Your new password is saved, but the temporary-password flag could not be cleared. Try again in a moment, or contact support if it keeps happening.");
      return false;
    }
    showToast("Password updated successfully", { variant: "success" });
    router.replace("/(tabs)/feed");
    return true;
  }

  async function save() {
    if (busy) return;
    setError(null);
    if (passwordUpdated) {
      setBusy(true);
      await clearFlagAndFinish();
      setBusy(false);
      return;
    }
    if (!check.valid) {
      showToast(FORCED_PASSWORD_RULE_MESSAGE, { variant: "warning" });
      return;
    }
    if (password !== confirm) {
      showToast("Passwords don't match.", { variant: "warning" });
      return;
    }
    setBusy(true);
    const { error: updateError } = await supabase.auth.updateUser({ password });
    if (updateError) {
      setBusy(false);
      setError(safeErrorMessage(updateError));
      return;
    }
    setPasswordUpdated(true);
    const done = await clearFlagAndFinish();
    setBusy(false);
    if (!done) return;
  }

  async function leave() {
    await signOut();
    router.replace("/(auth)/login");
  }

  if (!loading && !userId) return <Redirect href="/(auth)/login" />;

  const buttonLabel = passwordUpdated ? "Try again" : "Update Password";

  return (
    <AuthGlass>
      <Screen ambient={<AuthBackground />} padded={false} edges={["top", "left", "right"]}>
        <ScrollView
          automaticallyAdjustKeyboardInsets
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.content}
        >
          <View style={styles.card}>
            <AuthBrand compact />
            <AuthHeading
              title="Change Your Password"
              subtitle="You must set a new password before continuing"
              size={AUTH.titleSizeLarge}
              align="center"
            />
            <View style={styles.fields}>
              <GlowInput
                label="New password"
                hideLabel
                icon="lock-closed-outline"
                value={password}
                onChangeText={setPassword}
                placeholder="At least 8 characters"
                secureTextEntry
                autoComplete="new-password"
                editable={!busy && !passwordUpdated}
              />
              <GlowInput
                label="Confirm new password"
                hideLabel
                icon="lock-closed-outline"
                value={confirm}
                onChangeText={setConfirm}
                placeholder="Repeat your new password"
                secureTextEntry
                autoComplete="new-password"
                editable={!busy && !passwordUpdated}
                onSubmitEditing={() => void save()}
              />
              <View accessibilityLiveRegion="polite" style={styles.rules}>
                {FORCED_PASSWORD_RULES.map((rule) => {
                  const ok = check.checks[rule.key];
                  return (
                    <View key={rule.key} style={styles.rule}>
                      <AuthIcon name={ok ? "check" : "x"} size={12} strokeWidth={ok ? 3 : 2.5} color={ok ? "#22c55e" : "rgba(122,122,138,1)"} />
                      <Text style={[styles.ruleText, { color: ok ? "#22c55e" : "rgba(122,122,138,1)" }]}>{rule.text}</Text>
                    </View>
                  );
                })}
              </View>
              {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
              <AuthButton
                label={buttonLabel}
                icon={passwordUpdated ? undefined : "arrow-forward"}
                loading={busy}
                disabled={busy}
                onPress={() => void save()}
              />
            </View>
            <View style={styles.escape}>
              <Pressable accessibilityRole="link" onPress={() => router.push(ROUTES.SUPPORT)} style={styles.escapeLink}>
                <AuthIcon name="life-buoy" size={14} color={AUTH.link} />
                <Text style={styles.escapeText}>Contact support</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => void leave()} style={styles.escapeLink}>
                <AuthIcon name="log-out" size={14} color={AUTH.link} />
                <Text style={styles.escapeText}>Sign out</Text>
              </Pressable>
            </View>
          </View>
        </ScrollView>
      </Screen>
    </AuthGlass>
  );
}

const styles = StyleSheet.create({
  card: { width: "100%", maxWidth: 448, alignSelf: "center" },
  content: { flexGrow: 1, justifyContent: "center", paddingHorizontal: 20, paddingVertical: 32 },
  fields: { gap: 16, marginTop: 28 },
  rules: { gap: 4 },
  rule: { flexDirection: "row", alignItems: "center", gap: 6 },
  ruleText: { fontSize: 12, fontWeight: "600" },
  error: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(239,68,68,0.25)",
    backgroundColor: "rgba(239,68,68,0.08)",
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: "rgba(254,226,226,0.9)",
    fontSize: 12.5,
    lineHeight: 18,
  },
  escape: { marginTop: 24, flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 16 },
  escapeLink: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 8 },
  escapeText: { color: AUTH.link, fontSize: 13, fontWeight: "700" },
});
