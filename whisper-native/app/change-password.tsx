import React, { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { Redirect, router } from "expo-router";

import { AuthIcon } from "@/components/ui/AuthIcons";
import { AUTH, AuthShell, AuthBrand, AuthButton, AuthHeading, GlowInput } from "@/components/ui";
import { ROUTES } from "@/constants/routes";
import {
  FORCED_PASSWORD_RULES,
  FORCED_PASSWORD_RULE_MESSAGE,
  checkForcedPassword,
} from "@/lib/forcedPasswordChange";
import { safeErrorMessage } from "@/lib/errors";
import { noteMustChangePassword } from "@/lib/passwordFlag";
import { useSessionIdentity } from "@/lib/session";
import { supabase, withAuthTimeout } from "@/lib/supabase";
import { useToast } from "@/lib/toast";
import { useStyles } from "@/lib/theme";

/**
 * Replace the temporary password an admin set — the native twin of
 * `app/change-password/page.tsx`. No back door. New password, confirm,
 * the three live rules, then Contact support and Sign out.
 */
export default function ChangePassword() {
  const styles = useStyles(makeStyles);
  const { userId, loading, signOut } = useSessionIdentity();
  const { showToast } = useToast();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [passwordUpdated, setPasswordUpdated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const check = checkForcedPassword(password);

  async function clearFlagAndFinish() {
    const { data: { user } } = await withAuthTimeout("getUser", () => supabase.auth.getUser());
    if (!user) {
      setError("Your session has expired. Sign in again with your new password.");
      return false;
    }
    const { error: flagError } = await withAuthTimeout("clearPasswordFlag", () => supabase
      .from("profiles")
      .update({ must_change_password: false, temp_password_set_at: null })
      .eq("id", user.id));
    if (flagError) {
      setError("Your new password is saved, but the temporary-password flag could not be cleared. Try again in a moment, or contact support if it keeps happening.");
      return false;
    }
    /* The cached flag must agree before the route change, or the root gate
       would bounce straight back here on its stale `true`. */
    noteMustChangePassword(user.id, false);
    showToast("Password updated successfully", { variant: "success" });
    router.replace("/(tabs)/feed");
    return true;
  }

  async function save() {
    if (busy) return;
    setError(null);
    if (!passwordUpdated && !check.valid) {
      showToast(FORCED_PASSWORD_RULE_MESSAGE, { variant: "warning" });
      return;
    }
    if (!passwordUpdated && password !== confirm) {
      showToast("Passwords don't match.", { variant: "warning" });
      return;
    }
    setBusy(true);
    try {
      if (!passwordUpdated) {
        const { error: updateError } = await withAuthTimeout("updateUser", () => supabase.auth.updateUser({ password }));
        if (updateError) { setError(safeErrorMessage(updateError)); return; }
        setPasswordUpdated(true);
      }
      await clearFlagAndFinish();
    } catch (cause) {
      setError(safeErrorMessage(cause, "Couldn't finish updating your password. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  async function leave() {
    await signOut();
    router.replace("/(auth)/login");
  }

  if (!loading && !userId) return <Redirect href="/(auth)/login" />;

  const buttonLabel = passwordUpdated ? "Try again" : "Update Password";

  return (
    <AuthShell>

            <AuthBrand compact />
            <AuthHeading
              title="Change Your Password"
              subtitle="You must set a new password before continuing"
              size={AUTH.titleSizeLarge}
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
                      <AuthIcon name={ok ? "check" : "x"} size={12} strokeWidth={ok ? 3 : 2.5} color={ok ? AUTH.successOnAuth : AUTH.subtitleOnAuth} />
                      <Text style={[styles.ruleText, { color: ok ? AUTH.successOnAuth : AUTH.subtitleOnAuth }]}>{rule.text}</Text>
                    </View>
                  );
                })}
              </View>
              {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
              <AuthButton
                label={buttonLabel}
                  loadingLabel={passwordUpdated ? "Finishing up..." : "Updating..."}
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
    </AuthShell>
  );
}

/* THEMED AT RENDER TIME, NOT AT IMPORT TIME.
   This sheet read the live palette at module scope, so it froze the
   colours of whichever theme was active on the first import and kept
   them until the process restarted — a theme change showed the new
   palette everywhere except here, or arrived only after a relaunch.
   As a factory behind `useStyles` it is rebuilt on every palette change. */
const makeStyles = () => StyleSheet.create({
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
  escape: { marginTop: 24, flexDirection: "row", justifyContent: "flex-start", alignItems: "center", gap: 16 },
  escapeLink: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 8 },
  escapeText: { color: AUTH.link, fontSize: 13, fontWeight: "700" },
});
