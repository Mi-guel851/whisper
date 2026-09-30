import { router, useLocalSearchParams } from "expo-router";
import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import * as Linking from "expo-linking";

import { safeErrorMessage } from "@/lib/errors";
import { destinationAfterAuth } from "@/lib/googleAuth";
import { supabase } from "@/lib/supabase";
import { useToast } from "@/lib/toast";
import { COLORS, useStyles } from "@/lib/theme";

type CallbackParams = {
  code?: string | string[];
  error?: string | string[];
  error_description?: string | string[];
};

function first(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

function callbackFromUrl(url: string | null) {
  if (!url) return { code: "", error: "" };
  const parsed = Linking.parse(url);
  const params = parsed.queryParams ?? {};
  /* With a custom scheme, `whisper://auth-callback` parses `auth-callback` as
     the hostname; slash-form links can put it in `path` instead. */
  const callbackPath = `${parsed.hostname ?? ""}/${parsed.path ?? ""}`;
  if (!callbackPath.split("/").includes("auth-callback")) return { code: "", error: "" };
  const queryValue = (value: unknown) => (Array.isArray(value) ? String(value[0] ?? "") : String(value ?? ""));
  return {
    code: queryValue(params.code),
    error: queryValue(params.error_description) || queryValue(params.error),
  };
}

export default function AuthCallback() {
  const styles = useStyles(makeStyles);
  const params = useLocalSearchParams<CallbackParams>();
  const { showToast } = useToast();
  const handled = useRef(false);
  const [label, setLabel] = useState("Finishing secure sign-in…");

  const routeCode = first(params.code);
  const routeError = first(params.error_description) || first(params.error);

  useEffect(() => {
    if (handled.current) return;

    void (async () => {
      let code = routeCode;
      let authError = routeError;
      if (!code && !authError) {
        const fromInitialUrl = callbackFromUrl(await Linking.getInitialURL().catch(() => null));
        code = fromInitialUrl.code;
        authError = fromInitialUrl.error;
      }
      if (!code && !authError) return;

      handled.current = true;
      try {
        if (authError) {
          if (/access_denied|cancel/i.test(authError)) throw new Error("Google sign-in was cancelled.");
          throw new Error(authError);
        }

        const { data, error } = await supabase.auth.exchangeCodeForSession(code);
        if (error) throw error;

        const userId = data.user?.id ?? data.session?.user?.id ?? "";
        if (!userId) throw new Error("Google didn't return an account. Please try again.");

        setLabel("Opening your Whisper account…");
        router.replace(await destinationAfterAuth(userId));
      } catch (cause) {
        const message = safeErrorMessage(cause, "Google sign-in couldn't be completed. Please try again.");
        showToast(message, { variant: "error" });
        router.replace("/(auth)/login");
      }
    })();
  }, [routeCode, routeError, showToast]);

  return (
    <View style={styles.root}>
      <ActivityIndicator size="large" color={COLORS.cyan} />
      <Text style={styles.label}>{label}</Text>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    root: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 14,
      backgroundColor: COLORS.background,
      paddingHorizontal: 24,
    },
    label: { color: COLORS.muted, fontSize: 14, fontWeight: "600", textAlign: "center" },
  });
