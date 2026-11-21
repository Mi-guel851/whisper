import type { ReactNode } from "react";
import { KeyboardAvoidingView, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { StatusBar } from "expo-status-bar";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AuthBackground } from "./AuthBackground";
import { AuthGlass } from "./AuthGlass";
import { AUTH_LAYOUT, authLayoutForWidth } from "./authLayout";

/** Native translation of web AuthShell: one frameless, centred form column.
 * Keep the decorative viewport independent of keyboard/scrolling content.
 * Insets belong to the native shell, not to each page's hand-tuned padding. */
export function AuthShell({ children, accessory }: { children: ReactNode; accessory?: ReactNode }) {
  const insets = useSafeAreaInsets();
  const layout = authLayoutForWidth(useWindowDimensions().width);
  return (
    <AuthGlass>
      <View style={styles.root} testID="auth-shell">
        <StatusBar style="light" />
        <AuthBackground />
        <KeyboardAvoidingView style={styles.flex} behavior="padding">
          <ScrollView
            contentContainerStyle={[styles.scroll, {
              paddingTop: insets.top + AUTH_LAYOUT.shellPaddingY,
              paddingBottom: insets.bottom + AUTH_LAYOUT.shellPaddingY,
            }]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            bounces={false}
          >
            <View style={[styles.column, { paddingHorizontal: layout.columnPaddingX, paddingVertical: layout.columnPaddingY }]} testID="auth-column">{children}</View>
          </ScrollView>
        </KeyboardAvoidingView>
        {accessory}
      </View>
    </AuthGlass>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#050208" },
  flex: { flex: 1 },
  scroll: { flexGrow: 1, justifyContent: "center", paddingHorizontal: AUTH_LAYOUT.shellPaddingX },
  column: {
    width: "100%", maxWidth: AUTH_LAYOUT.columnMaxWidth, alignSelf: "center",
    paddingHorizontal: AUTH_LAYOUT.columnPaddingX, paddingVertical: AUTH_LAYOUT.columnPaddingY,
  },
});
