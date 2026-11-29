import { MorphSheet } from "@/components/MorphSheet";
import { borderlessPopupStyle } from "@/lib/popupChrome";
import { MotionPresence } from "@/components/SpringModal";
import { LinearGradient } from "expo-linear-gradient";
import { PopupBackdrop } from "@/components/PopupBackdrop";
import { useCallPriority } from "@/lib/useCallPriority";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { usePathname } from "expo-router";
import React, { useEffect, useMemo, useState } from "react";
import { Linking, StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { SpringModal as Modal } from "@/components/SpringModal";
import Animated from "react-native-reanimated";
import { usePopupFade } from "@/lib/popupAnim";

import { GhostMark } from "@/components/Logo";
import { SOCIAL_LABELS, SocialChip, type SocialPlatform } from "@/components/SocialIcon";
import { useSession } from "@/lib/session";
import { subscribeToAuthChanges, supabase, withAuthTimeout } from "@/lib/supabase";
import {
  isTermsPromptOpen,
  setIntroPromptPending,
  subscribePromptState,
} from "@/lib/promptBus";
import { COLORS, GLASS, RADIUS, GRADIENT_COLORS, GRADIENT_START, GRADIENT_END, useStyles } from "@/lib/theme";
import { vibrate } from "@/lib/haptics";

export type { SocialPlatform } from "@/components/SocialIcon";
type SocialLink = { platform: SocialPlatform; url: string; handle: string };

const DEFAULT_LINKS: SocialLink[] = [
  { platform: "x", url: "https://x.com/Whi_sper__", handle: "@Whi_sper__" },
  { platform: "instagram", url: "https://www.instagram.com/whi_sper__?igsi=cTdjOGZ3ZjBycnR4", handle: "@whi_sper__" },
  { platform: "facebook", url: "https://www.facebook.com/profile.php?id=61593168031689", handle: "Whisper" },
  { platform: "tiktok", url: "https://tiktok.com", handle: "" },
];

const STORAGE_VERSION = "v2";
const LAST_SHOWN_KEY = `whisper-social-prompt-${STORAGE_VERSION}`;
const OPENED_KEY = `whisper-social-opened-${STORAGE_VERSION}`;
const APPEAR_DELAY_MS = 4500;
const COOLDOWN_MS = 30 * 60 * 1000;
let shownThisRuntime = false;
let sawSignedOut = false;
let skipCooldownOnce = false;

function configuredLinks(): SocialLink[] {
  const env: Partial<Record<SocialPlatform, string | undefined>> = {
    x: process.env.EXPO_PUBLIC_SOCIAL_X,
    instagram: process.env.EXPO_PUBLIC_SOCIAL_INSTAGRAM,
    facebook: process.env.EXPO_PUBLIC_SOCIAL_FACEBOOK,
    tiktok: process.env.EXPO_PUBLIC_SOCIAL_TIKTOK,
    snapchat: process.env.EXPO_PUBLIC_SOCIAL_SNAPCHAT,
    whatsapp: process.env.EXPO_PUBLIC_SOCIAL_WHATSAPP,
  };
  const handles: Partial<Record<SocialPlatform, string | undefined>> = {
    x: process.env.EXPO_PUBLIC_SOCIAL_X_HANDLE,
    instagram: process.env.EXPO_PUBLIC_SOCIAL_INSTAGRAM_HANDLE,
    facebook: process.env.EXPO_PUBLIC_SOCIAL_FACEBOOK_HANDLE,
    tiktok: process.env.EXPO_PUBLIC_SOCIAL_TIKTOK_HANDLE,
    snapchat: process.env.EXPO_PUBLIC_SOCIAL_SNAPCHAT_HANDLE,
    whatsapp: process.env.EXPO_PUBLIC_SOCIAL_WHATSAPP_HANDLE,
  };
  const links = DEFAULT_LINKS.map((link) => ({
    ...link,
    url: (env[link.platform] || link.url).trim(),
    handle: (handles[link.platform] || link.handle).trim(),
  }));
  const listed = new Set(links.map((link) => link.platform));
  for (const platform of Object.keys(env) as SocialPlatform[]) {
    const url = env[platform]?.trim();
    if (url && !listed.has(platform)) links.push({ platform, url, handle: (handles[platform] || "").trim() });
  }
  return links.filter((link) => link.url.startsWith("http"));
}

async function readSet(): Promise<Set<string>> {
  try {
    const raw = await AsyncStorage.getItem(OPENED_KEY);
    return new Set(raw ? raw.split(",").filter(Boolean) : []);
  } catch {
    return new Set();
  }
}

export default function SocialFollowPrompt() {
  const callBusy = useCallPriority();
  const styles = useStyles(makeStyles);
  const pathname = usePathname();
  const { userId } = useSession();
  const links = useMemo(() => configuredLinks(), []);
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const [arm, setArm] = useState(0);
  const [termsOpen, setTermsOpen] = useState(isTermsPromptOpen());
  const [termsCheck, setTermsCheck] = useState<"checking" | "open" | "closed">("checking");

  const hiddenRoute =
    pathname.includes("(auth)") ||
    ["/", "/login", "/signup", "/signup-email", "/forgot-password", "/onboarding", "/complete-profile", "/banned"].includes(pathname);

  useEffect(() => {
    return subscribePromptState(() => {
      const openNow = isTermsPromptOpen();
      setTermsOpen(openNow);
      if (!openNow) setTermsCheck("closed");
    });
  }, []);

  useEffect(() => {
    let alive = true;
    if (!userId) {
      setTermsCheck("closed");
      return () => {
        alive = false;
      };
    }
    setTermsCheck("checking");
    void withAuthTimeout("check terms acceptance", () =>
      supabase.from("profiles").select("terms_accepted").eq("id", userId).maybeSingle()
    )
      .then(({ data, error }) => {
        if (!alive) return;
        setTermsCheck(error ? "closed" : data?.terms_accepted === true ? "closed" : "open");
      })
      .catch((error) => {
        console.warn("[terms] could not check acceptance:", error);
        if (alive) setTermsCheck("closed");
      });
    return () => {
      alive = false;
    };
  }, [userId]);

  useEffect(() => {
    const subscription = subscribeToAuthChanges((event, session) => {
      if (!session) {
        sawSignedOut = true;
        shownThisRuntime = false;
        setOpen(false);
        setIntroPromptPending(false);
        return;
      }
      if (event === "SIGNED_IN" && sawSignedOut) {
        sawSignedOut = false;
        shownThisRuntime = false;
        skipCooldownOnce = true;
        setArm((value) => value + 1);
      }
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    /* TermsGate owns the intro lock while its consent modal is visible. Close a
       social prompt that is already on screen as well, so an admin-side terms
       reset cannot leave the wrong popup above the consent gate. */
    if (termsOpen) {
      setOpen(false);
      setIntroPromptPending(false);
      return;
    }
    if (!userId || hiddenRoute || links.length === 0 || termsCheck !== "closed" || shownThisRuntime) {
      if (!userId) setOpen(false);
      setIntroPromptPending(false);
      return;
    }

    setIntroPromptPending(true);
    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        const alreadyOpened = await readSet();
        if (cancelled) return;
        setOpened(alreadyOpened);
        if (links.every((link) => alreadyOpened.has(link.platform))) {
          setIntroPromptPending(false);
          return;
        }

        if (!skipCooldownOnce) {
          const last = Number((await AsyncStorage.getItem(LAST_SHOWN_KEY).catch(() => "0")) || 0);
          if (last > 0 && Date.now() - last < COOLDOWN_MS) {
            setIntroPromptPending(false);
            return;
          }
        }

        shownThisRuntime = true;
        skipCooldownOnce = false;
        await AsyncStorage.setItem(LAST_SHOWN_KEY, String(Date.now())).catch(() => {});
        if (!cancelled) setOpen(true);
      })();
    }, APPEAR_DELAY_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [arm, hiddenRoute, links, termsCheck, termsOpen, userId]);

  const close = () => {
    setOpen(false);
    setIntroPromptPending(false);
  };

  const handleFollow = (link: SocialLink) => {
    vibrate("tap");
    setOpened((current) => {
      const next = new Set(current).add(link.platform);
      void AsyncStorage.setItem(OPENED_KEY, Array.from(next).join(","));
      return next;
    });
    close();
    void Linking.openURL(link.url);
  };

  const { mounted, backdropStyle, finishExit } = usePopupFade(open, true);

  if (links.length === 0 || !mounted || callBusy) return <MotionPresence>{null}</MotionPresence>;

  return <MotionPresence>{(
    <Modal motion="none" transparent visible={mounted} animationType="none" onRequestClose={close} statusBarTranslucent>
      <View style={borderlessPopupStyle(styles.scrim)}>
        <PopupBackdrop active={mounted} />
        <Animated.View style={borderlessPopupStyle([styles.backdrop, backdropStyle])}>

          <Pressable style={borderlessPopupStyle(StyleSheet.absoluteFill)} onPress={close} accessibilityRole="button" accessibilityLabel="Dismiss follow prompt" />
        </Animated.View>
        <MorphSheet visible={open} onExitComplete={finishExit} style={{ width: "100%", maxWidth: 380 }}>
        <View style={borderlessPopupStyle(styles.card)}>
          <View style={borderlessPopupStyle(styles.brandTile)}>
            <GhostMark size={34} />
          </View>
          <Text style={styles.title}>Whisper is better with you</Text>
          <Text style={styles.body}>Follow us for new features, prompts and drops before anyone else.</Text>

          <View style={borderlessPopupStyle(styles.linksRow)}>
            {links.map((link) => {
              const hasOpened = opened.has(link.platform);
              return (
                <Pressable
                  key={link.platform}
                  onPress={() => handleFollow(link)}
                  style={borderlessPopupStyle(({ pressed }) => [styles.linkItem, pressed && styles.linkItemPressed])}
                  accessibilityRole="button"
                  accessibilityLabel={`${hasOpened ? "Open" : "Follow"} Whisper on ${SOCIAL_LABELS[link.platform]}`}
                >
                  <SocialChip platform={link.platform} size={48} radius={16} iconSize={22} style={hasOpened ? styles.chipOpened : undefined}>
                    {hasOpened ? (
                      <View style={borderlessPopupStyle(styles.check)}>
                        <Ionicons name="checkmark" size={12} color="#04150d" />
                      </View>
                    ) : null}
                  </SocialChip>
                  <Text style={styles.handle} numberOfLines={1}>{link.handle || SOCIAL_LABELS[link.platform]}</Text>
                </Pressable>
              );
            })}
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Maybe later"
            onPress={close}
            style={borderlessPopupStyle(({ pressed }) => [styles.later, pressed && styles.linkItemPressed])}
          >
            <LinearGradient pointerEvents="none" colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={borderlessPopupStyle(StyleSheet.absoluteFill)} />
            <Text style={styles.laterText}>Maybe later</Text>
          </Pressable>
          <View style={borderlessPopupStyle(styles.footnote)}>
            <Ionicons name="heart-outline" size={12} color={COLORS.subtle} />
            <Text style={styles.footnoteText}>One tap and we&apos;ll stop asking</Text>
          </View>
        </View></MorphSheet>
      </View>
    </Modal>
  )}</MotionPresence>;
}

const makeStyles = () => StyleSheet.create({
  scrim: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "transparent",
  },
  card: {
    width: "100%",
    maxWidth: 380,
    borderRadius: RADIUS.xxxl,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: GLASS.border,
    /* Opaque on purpose: blur is off app-wide, so an 86% "glass" modal
         is simply see-through. */
      backgroundColor: COLORS.surfaceSolid,
    alignItems: "center",
    paddingHorizontal: 22,
    paddingTop: 24,
    paddingBottom: 16,
  },
  brandTile: {
    width: 64,
    height: 64,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  title: { color: COLORS.text, fontSize: 20, fontWeight: "900", textAlign: "center", marginTop: 16 },
  body: { color: COLORS.muted, fontSize: 13, lineHeight: 19, textAlign: "center", marginTop: 7, maxWidth: 280 },
  linksRow: { width: "100%", flexDirection: "row", flexWrap: "wrap", justifyContent: "center", alignItems: "flex-start", gap: 12, marginTop: 20 },
  linkItem: { width: 72, alignItems: "center", gap: 8, paddingVertical: 4 },
  linkItemPressed: { transform: [{ scale: 0.95 }], opacity: 0.9 },
  chipOpened: { opacity: 0.55 },
  handle: { color: COLORS.muted, fontSize: 10.5, fontWeight: "700", maxWidth: 72, textAlign: "center" },
  check: { position: "absolute", right: -5, bottom: -5, width: 18, height: 18, borderRadius: 9, backgroundColor: COLORS.success, alignItems: "center", justifyContent: "center", borderWidth: 1.5, borderColor: GLASS.border },
  later: {
    width: "100%",
    marginTop: 22,
    minHeight: 48,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  laterText: { color: COLORS.contrast, fontSize: 15, fontWeight: "800" },
  footnote: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 11 },
  footnoteText: { color: COLORS.subtle, fontSize: 11 },
});
