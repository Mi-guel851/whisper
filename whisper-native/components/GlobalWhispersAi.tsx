import { subscribeAiPost, type AiPostContext } from "../../shared/aiContext";
import { useIsFocused } from "expo-router";
import { usePathname } from "expo-router";
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { WhispersAiLauncher } from "@/components/WhispersAiLauncher";
import { scheduleIdleTask } from "@/lib/idleTask";

/* The panel graph (phase 4) loads on first open, prefetched on idle
   after sign-in — a logged-out or never-opening session never
   evaluates it. The launcher shell stays static and instant. */
type WhispersAiComponent = React.ComponentType<any>;
let whispersAiComponent: WhispersAiComponent | null = null;
function loadWhispersAi(): WhispersAiComponent {
  if (!whispersAiComponent) {
    whispersAiComponent = require("@/components/WhispersAi").WhispersAi as WhispersAiComponent;
  }
  return whispersAiComponent;
}
import { useUserId } from "@/lib/session";
import { TAB_BAR_SPACE } from "@/lib/theme";

/**
 * The panel is mounted once at the root and keeps its transcript across routes.
 * Native-stack screens can cover root siblings, so the actual button belongs
 * inside each screen's `screenLayout` instead of next to the navigator. Only
 * the focused, signed-in screen renders it; all buttons open the same panel.
 */
const OpenAssistantContext = createContext<(() => void) | null>(null);

const HIDDEN_EXACT = new Set([
  "/", "/index", "/login", "/signup", "/forgot-password", "/onboarding",
  "/setup", "/complete-profile", "/banned", "/choose-platform",
  "/create-whisper", "/conversation", "/call", "/picker-test",
]);
const HIDDEN_PREFIXES = ["/(auth)", "/u/", "/chat/", "/call/"];
const TAB_ROUTES = new Set(["/feed", "/discover", "/dms", "/notifications", "/profile", "/(tabs)"]);

function normalizedPath(pathname: string | null): string {
  if (!pathname) return "";
  return pathname.length > 1 ? pathname.replace(/\/+$/, "").toLowerCase() : pathname;
}

/** Follow the web's signed-out and full-screen-composer exclusions. */
export function assistantHiddenOn(pathname: string | null): boolean {
  const path = normalizedPath(pathname);
  return !path || HIDDEN_EXACT.has(path) || HIDDEN_PREFIXES.some((prefix) => path.startsWith(prefix));
}

// Route labels exclude private parameters. Explicit post context carries only a public post ID. These
// fixed labels mirror the web page-context vocabulary; unknown pages send {}.
const PAGE_CONTEXT: Record<string, string> = {
  "/feed": "dashboard", "/public-feed": "feed", "/whisper-detail": "feed", "/discover": "discover", "/dms": "chats",
  "/notifications": "whispers", "/profile": "profile", "/u": "profile",
  "/coins": "coins", "/premium": "coins", "/wallet": "coins",
  "/friends": "friends", "/analytics": "analytics", "/saved": "feed",
  "/appearance": "appearance", "/settings": "settings",
  "/feedback": "support", "/contact-support": "support",
  "/community-guidelines": "support", "/privacy": "settings", "/terms": "settings",
};

export function GlobalWhispersAiProvider({ children }: { children: React.ReactNode }) {
  const userId = useUserId();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [postContext, setPostContext] = useState<AiPostContext | null>(null);
  // The panel builds its modal tree and animation state even while closed.
  // Initialize it on first use, then keep it mounted across routes so its
  // in-memory conversation survives. Never carry it to another account.
  const [openedForUser, setOpenedForUser] = useState<string | null>(null);
  const previousUser = useRef(userId);
  const active = Boolean(userId) && !assistantHiddenOn(pathname);
  const openAssistant = useCallback(() => {
    if (!userId) return;
    loadWhispersAi();
    setOpenedForUser(userId);
    setOpen(true);
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    const idle = scheduleIdleTask(() => { loadWhispersAi(); });
    return () => idle.cancel();
  }, [userId]);

  useEffect(() => subscribeAiPost(post => {
    if (!userId) return;
    loadWhispersAi();
    setPostContext(post); setOpenedForUser(userId); setOpen(true);
  }), [userId]);

  useEffect(() => {
    if (previousUser.current !== userId) {
      previousUser.current = userId;
      setPostContext(null);
      setOpenedForUser(null);
      setOpen(false);
    }
    if (!active) setOpen(false);
  }, [active, userId]);

  const path = normalizedPath(pathname).replace(/^\/\(tabs\)/, "") || "/feed";
  return (
    <OpenAssistantContext.Provider value={openAssistant}>
      {children}
      {userId && openedForUser === userId && whispersAiComponent ? (
        React.createElement(whispersAiComponent, {
          key: `${userId}:${postContext?.postId ?? "help"}`,
          postContext,
          onRemovePostContext: () => setPostContext(null),
          showLauncher: false,
          open: open && active,
          onOpenChange: setOpen,
          contextPage: PAGE_CONTEXT[path],
        })
      ) : null}
    </OpenAssistantContext.Provider>
  );
}

/** Rendered inside each root native-stack screen, above its tab bar/content. */
export function GlobalWhispersAiScreen({ children }: { children: React.ReactElement }) {
  const userId = useUserId();
  const pathname = usePathname();
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const openAssistant = useContext(OpenAssistantContext);
  const path = normalizedPath(pathname);
  const onTabs = TAB_ROUTES.has(path) || path.startsWith("/(tabs)");
  const onFeed = path === "/feed" || path === "/(tabs)/feed" || path === "/(tabs)";
  const bottomOffset = onFeed ? TAB_BAR_SPACE + 64 : onTabs ? TAB_BAR_SPACE + 16 : Math.max(24, insets.bottom + 16);

  return (
    <View style={styles.screen}>
      {children}
      {focused && userId && openAssistant && !assistantHiddenOn(pathname) ? (
        <WhispersAiLauncher bottomOffset={bottomOffset} onOpen={openAssistant} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({ screen: { flex: 1 } });
