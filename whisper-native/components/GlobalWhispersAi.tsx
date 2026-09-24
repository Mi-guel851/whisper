import { usePathname } from "expo-router";
import React from "react";

import { WhispersAi } from "@/components/WhispersAi";
import { useSession } from "@/lib/session";
import { TAB_BAR_SPACE } from "@/lib/theme";

/**
 * The one app-wide Whispers AI launcher — the native twin of the web's
 * `<WhispersAiAssistant />` mounted once in `app/layout.tsx`.
 *
 * It renders for signed-in users only and follows the web's
 * `assistantHiddenOn` list: off the launch / auth / setup screens, off public
 * `/u/…` profiles, and off live conversations and calls where a floating
 * sparkle would sit on the composer. The compose modal is excluded for the
 * same reason. Everywhere else it is simply there — no screen has to remember
 * to mount it.
 *
 * Over the tab bar it lifts clear of the dock; on the feed it lifts further so
 * it never stacks on the compose "+" that shares the corner.
 */
const HIDDEN_EXACT = new Set([
  "/",
  "/index",
  "/login",
  "/signup",
  "/forgot-password",
  "/setup",
  "/complete-profile",
  "/banned",
  "/choose-platform",
  "/create-whisper",
  "/conversation",
  "/call",
  "/picker-test",
]);

const HIDDEN_PREFIXES = ["/(auth)", "/u/", "/chat/", "/call/"];

/** Routes whose screens draw the bottom tab dock. */
const TAB_ROUTES = new Set(["/feed", "/discover", "/dms", "/notifications", "/profile", "/(tabs)"]);

export function assistantHiddenOn(pathname: string | null): boolean {
  if (!pathname) return true;
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "").toLowerCase() : pathname;
  if (HIDDEN_EXACT.has(path)) return true;
  return HIDDEN_PREFIXES.some((prefix) => path.startsWith(prefix));
}

export function GlobalWhispersAi() {
  const { userId } = useSession();
  const pathname = usePathname();

  if (!userId || assistantHiddenOn(pathname)) return null;

  const path = pathname.replace(/\/+$/, "").toLowerCase();
  const onTabs = TAB_ROUTES.has(path) || path.startsWith("/(tabs)");
  const onFeed = path === "/feed" || path === "/(tabs)/feed" || path === "/(tabs)";
  /* Profile opens the panel from its own account menu, so the corner stays
     free there — exactly as before. */
  if (path === "/profile" || path === "/(tabs)/profile") return null;

  const bottomOffset = onFeed ? TAB_BAR_SPACE + 64 : onTabs ? TAB_BAR_SPACE + 16 : 24;

  return <WhispersAi bottomOffset={bottomOffset} />;
}
