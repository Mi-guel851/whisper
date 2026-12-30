import { useEffect, useState, type ReactNode } from "react";
import { Keyboard, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { StatusBar } from "expo-status-bar";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAuthChrome } from "@/lib/useAuthChrome";
import { AuthBackground } from "./AuthBackground";
import { AuthGlass } from "./AuthGlass";
import { useStyles } from "@/lib/theme";
import { AUTH } from "./tokens";
import { AUTH_LAYOUT, AUTH_RIM_INSET, authLayoutForWidth, authViewportLayout } from "./authLayout";

/** Native translation of web AuthShell: one frameless, centred form column.
 * Keep the decorative viewport independent of keyboard/scrolling content.
 * Insets belong to the native shell, not to each page's hand-tuned padding. */
export function AuthShell({ children, accessory }: { children: ReactNode; accessory?: ReactNode }) {
  const chrome = useAuthChrome();
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const dimensions = useWindowDimensions();
  const layout = authLayoutForWidth(dimensions.width);
  const [keyboard, setKeyboard] = useState(false);
  const [contentHeight, setContentHeight] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", () => setKeyboard(true));
    const hide = Keyboard.addListener("keyboardDidHide", () => setKeyboard(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  const available = Math.max(1, (viewportHeight || dimensions.height));
  const fit = authViewportLayout(available, contentHeight, keyboard, dimensions.fontScale);

  return (
    <AuthGlass>
      {/* THE SHELL IS THE THEME'S ROOM, not a fixed dark one.
          The ground, the ink and the status-bar icons all come from the user's
          palette, so choosing Luminous and then signing out no longer drops you
          into a black screen with white type. */}
      <View style={[styles.root, { backgroundColor: chrome.backgroundTop }]} testID="auth-shell">
        <StatusBar style={chrome.isLight ? "dark" : "light"} />
        <AuthBackground />
        <KeyboardAvoidingView style={[styles.flex, { paddingTop: insets.top + (chrome.solid ? AUTH_LAYOUT.shellPaddingY : AUTH_RIM_INSET), paddingBottom: insets.bottom + (chrome.solid ? AUTH_LAYOUT.shellPaddingY : AUTH_RIM_INSET), overflow: "hidden" }]} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <ScrollView
            style={{ flex: 1 }}
            onLayout={event => setViewportHeight(event.nativeEvent.layout.height)}
            scrollEnabled={fit.scrollEnabled}
            overScrollMode="never"
            alwaysBounceVertical={false}
            contentContainerStyle={[styles.scroll, {
              paddingVertical: 4,
              ...(!fit.scrollEnabled ? { height: Math.max(1, viewportHeight || dimensions.height - insets.top - insets.bottom - AUTH_RIM_INSET * 2) } : {}),
            }]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            bounces={false}
          >
            <View onLayout={event => setContentHeight(event.nativeEvent.layout.height)} style={[styles.column, { paddingHorizontal: layout.columnPaddingX, paddingVertical: layout.columnPaddingY, flexShrink: 0, transform: [] }]} testID="auth-column">{children}</View>
          </ScrollView>
        </KeyboardAvoidingView>
        {accessory}
      </View>
    </AuthGlass>
  );
}

/* A FACTORY, not a module constant: `AUTH.backgroundTop` is rebound on every
   palette change, and a sheet built at import froze the first theme. These
   components already re-render with the palette, so rebuilding here makes the
   frame match the room on the same frame. */
const makeStyles = () => StyleSheet.create({
  /* The live colour is applied inline from the palette; this is the pre-theme
     default for the frame before the first themed render. */
  root: { flex: 1, backgroundColor: AUTH.backgroundTop },
  flex: { flex: 1 },
  scroll: { flexGrow: 1, justifyContent: "flex-start", paddingHorizontal: AUTH_LAYOUT.shellPaddingX },
  column: {
    width: "100%", maxWidth: AUTH_LAYOUT.columnMaxWidth, alignSelf: "center",
    paddingHorizontal: AUTH_LAYOUT.columnPaddingX, paddingVertical: AUTH_LAYOUT.columnPaddingY,
  },
});
