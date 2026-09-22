import AsyncStorage from "@react-native-async-storage/async-storage";
import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { BLUR_METHOD } from "@/lib/blur";
import { LinearGradient } from "expo-linear-gradient";
import { usePathname } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Linking, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";

import { GhostMark } from "@/components/Logo";
import { useSession } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import {
  isTermsPromptOpen,
  setIntroPromptPending,
  subscribePromptState,
} from "@/lib/promptBus";
import { COLORS, FILLS, GLASS, GLASS_LEVELS, GRADIENT_COLORS, RADIUS, useStyles } from "@/lib/theme";
import { vibrate } from "@/lib/haptics";

export type SocialPlatform = "x" | "instagram" | "facebook" | "tiktok" | "snapchat" | "whatsapp";
type SocialLink = { platform: SocialPlatform; url: string; handle: string };

const DEFAULT_LINKS: SocialLink[] = [
  { platform: "x", url: "https://x.com/Whi_sper__", handle: "@Whi_sper__" },
  { platform: "instagram", url: "https://www.instagram.com/whi_sper__?igsi=cTdjOGZ3ZjBycnR4", handle: "@whi_sper__" },
  { platform: "facebook", url: "https://www.facebook.com/profile.php?id=61593168031689", handle: "Whisper" },
  { platform: "tiktok", url: "https://tiktok.com", handle: "" },
];

const LABELS: Record<SocialPlatform, string> = {
  x: "X",
  instagram: "Instagram",
  facebook: "Facebook",
  tiktok: "TikTok",
  snapchat: "Snapchat",
  whatsapp: "WhatsApp",
};

const SURFACES: Record<SocialPlatform, { bg: string; fg: string }> = {
  x: { bg: "#111111", fg: "#FFFFFF" },
  instagram: { bg: "#E1306C", fg: "#FFFFFF" },
  facebook: { bg: "#1877F2", fg: "#FFFFFF" },
  tiktok: { bg: "#101010", fg: "#FFFFFF" },
  snapchat: { bg: "#FFFC00", fg: "#111111" },
  whatsapp: { bg: "#25D366", fg: "#062E16" },
};

const PATHS: Record<SocialPlatform, string> = {
  x: "M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z",
  instagram: "M12 0C5.37 0 0 5.37 0 12s5.37 12 12 12 12-5.37 12-12S18.63 0 12 0Zm0 5.3a6.7 6.7 0 1 1 0 13.4 6.7 6.7 0 0 1 0-13.4Zm7.1-.9a1.55 1.55 0 1 1 0 3.1 1.55 1.55 0 0 1 0-3.1Z",
  facebook: "M9.1 23.7v-8H6.6v-3.7h2.5v-1.6c0-4.1 1.8-6 5.9-6 .4 0 1 .1 1.5.1v3.4h-.7c-.7 0-1.3.1-1.7.3-.3.2-.4.6-.4 1.2V12h3.9l-.7 3.7h-3.2v8.2C19.4 23.2 24 18.2 24 12 24 5.4 18.6 0 12 0S0 5.4 0 12c0 5.6 3.9 10.4 9.1 11.7Z",
  tiktok: "M12.5 0h3.9c.1 1.5.6 3.1 1.8 4.2 1.1 1.1 2.7 1.6 4.2 1.8v4c-1.4-.1-2.9-.4-4.2-1-.6-.3-1.1-.6-1.6-.9 0 2.9 0 5.8-.1 8.7-.1 1.4-.5 2.8-1.4 3.9-1.3 1.9-3.6 3.2-5.9 3.2-1.4.1-2.9-.3-4.1-1-2-1.2-3.4-3.4-3.7-5.7 0-.5 0-1 0-1.5.2-1.9 1.1-3.7 2.6-5 1.7-1.4 4-2.1 6.2-1.7v4.4c-1-.3-2.2-.2-3.1.4-.6.4-1.1 1-1.4 1.8-.2.5-.2 1.1-.1 1.6.2 1.6 1.8 3 3.5 2.9 1.1 0 2.2-.7 2.8-1.6.2-.3.4-.7.4-1.1.1-1.8.1-3.6.1-5.4 0-4 0-8 .1-12.1Z",
  snapchat: "M12.2.8c1 0 4.3.3 5.9 3.8.5 1.2.4 3.2.3 4.8v.6c.1 0 .2.1.4.1.3 0 .7-.1 1-.3.2-.1.3-.1.5-.1.2 0 .4 0 .5.1.5.1.7.5.7.8 0 .5-.4.8-1.2 1.2-.1 0-.2.1-.3.1-.5.1-1.1.4-1.3.8-.1.2-.1.5.1.9 0 0 1.5 3.5 4.8 4 .3 0 .4.3.4.5 0 .1 0 .2-.1.2-.2.6-1.3 1-3.1 1.3-.1.1-.1.4-.2.6 0 .2-.1.4-.1.6-.1.3-.3.4-.6.4h-.1c-.1 0-.3 0-.5-.1-.4-.1-.8-.1-1.3-.1-.3 0-.6 0-.9.1-.6.1-1.1.5-1.7.9-.9.6-1.8 1.3-3.3 1.3h-.3c-1.5 0-2.4-.7-3.3-1.3-.6-.4-1.1-.8-1.7-.9-.3 0-.6-.1-.9-.1-.5 0-1 .1-1.3.1-.2 0-.4.1-.5.1-.4 0-.5-.2-.6-.4-.1-.2-.1-.4-.1-.6-.1-.2-.1-.5-.2-.6-1.9-.2-3-.6-3.2-1.2 0-.1-.1-.2-.1-.2 0-.2.2-.5.4-.5 3.3-.5 4.7-3.9 4.8-4 .2-.3.2-.6.1-.9-.2-.4-.9-.7-1.3-.8-.1 0-.2-.1-.3-.1-1.1-.4-1.3-.9-1.2-1.3.1-.5.7-.8 1.2-.8.1 0 .3 0 .4.1.4.2.8.3 1.1.3.2 0 .4-.1.5-.1l-.1-.6C6.8 5.1 6.7 3.1 7.2 2 7.4 1.1 10.7.8 11.7.8h.5Z",
  whatsapp: "M17.5 14.4c-.3-.1-1.8-.9-2-.9-.3-.1-.5-.2-.7.1-.2.3-.8 1-1 1.2-.2.2-.3.2-.6.1-.3-.2-1.3-.5-2.4-1.5-.9-.8-1.5-1.8-1.7-2.1-.2-.3 0-.5.1-.6.1-.1.3-.3.5-.5.2-.2.2-.3.3-.5.1-.2.1-.4 0-.5-.1-.1-.7-1.6-.9-2.1-.2-.6-.5-.5-.7-.5h-.6c-.2 0-.5.1-.8.4-.3.3-1 1-1 2.4s1 2.8 1.2 3c.1.2 2 3.1 4.9 4.3.7.3 1.2.5 1.6.6.7.2 1.4.2 1.9.1.6-.1 1.8-.7 2-1.4.2-.7.2-1.3.2-1.4-.1-.1-.3-.2-.6-.3ZM12 24a12 12 0 1 1 0-24 12 12 0 0 1 0 24Z",
};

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
    void supabase
      .from("profiles")
      .select("terms_accepted")
      .eq("id", userId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!alive) return;
        setTermsCheck(error ? "closed" : data?.terms_accepted === true ? "closed" : "open");
      });
    return () => {
      alive = false;
    };
  }, [userId]);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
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
    return () => data.subscription.unsubscribe();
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

  if (links.length === 0) return null;

  return (
    <Modal transparent visible={open} animationType="fade" onRequestClose={close} statusBarTranslucent>
      <View style={styles.scrim}>
        <Animated.View entering={FadeIn.duration(210)} exiting={FadeOut.duration(170)} style={styles.card}>
          <BlurView intensity={GLASS_LEVELS.strong.blurIntensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={styles.glass} />
          <View style={styles.heroWash} />
          <View style={styles.brandTile}>
            <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
            <GhostMark size={34} />
          </View>
          <Text style={styles.title}>Whisper is better with you</Text>
          <Text style={styles.body}>Follow us for new features, prompts and drops before anyone else.</Text>

          <View style={styles.linksRow}>
            {links.map((link) => {
              const surface = SURFACES[link.platform];
              const hasOpened = opened.has(link.platform);
              return (
                <Pressable key={link.platform} onPress={() => handleFollow(link)} style={styles.linkItem} accessibilityRole="button" accessibilityLabel={`${hasOpened ? "Open" : "Follow"} Whisper on ${LABELS[link.platform]}`}>
                  <View style={[styles.socialTile, { backgroundColor: surface.bg, opacity: hasOpened ? 0.55 : 1 }]}>
                    <SocialIcon platform={link.platform} color={surface.fg} />
                    {hasOpened ? (
                      <View style={styles.check}>
                        <Ionicons name="checkmark" size={12} color="#04150d" />
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.handle} numberOfLines={1}>{link.handle || LABELS[link.platform]}</Text>
                </Pressable>
              );
            })}
          </View>

          <Pressable onPress={close} style={({ pressed }) => [styles.later, pressed && { opacity: 0.82 }]} accessibilityRole="button">
            <Text style={styles.laterText}>Maybe later</Text>
          </Pressable>
          <View style={styles.footnote}>
            <Ionicons name="heart-outline" size={12} color={COLORS.subtle} />
            <Text style={styles.footnoteText}>One tap and we&apos;ll stop asking</Text>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

function SocialIcon({ platform, color }: { platform: SocialPlatform; color: string }) {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill={color}>
      <Path d={PATHS[platform]} />
    </Svg>
  );
}

const makeStyles = () => StyleSheet.create({
  scrim: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
    backgroundColor: GLASS.tint === "dark" ? "rgba(2,2,10,0.62)" : "rgba(22,23,44,0.28)",
  },
  card: {
    width: "100%",
    maxWidth: 380,
    borderRadius: RADIUS.xxxl,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: GLASS.border,
    backgroundColor: GLASS.tint === "dark" ? GLASS_LEVELS.strong.backgroundDark : GLASS_LEVELS.strong.backgroundLight,
    alignItems: "center",
    paddingHorizontal: 24,
    paddingTop: 30,
    paddingBottom: 18,
  },
  glass: { ...StyleSheet.absoluteFillObject },
  heroWash: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 150,
    backgroundColor: "rgba(139,92,246,0.12)",
  },
  brandTile: {
    width: 64,
    height: 64,
    borderRadius: 22,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.28)",
  },
  title: { color: COLORS.text, fontSize: 20, fontWeight: "900", textAlign: "center", marginTop: 16 },
  body: { color: COLORS.muted, fontSize: 13, lineHeight: 19, textAlign: "center", marginTop: 7, maxWidth: 280 },
  linksRow: { width: "100%", flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 12, marginTop: 20 },
  linkItem: { width: 72, alignItems: "center", gap: 7, padding: 2 },
  socialTile: {
    width: 48,
    height: 48,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.18)",
  },
  handle: { color: COLORS.muted, fontSize: 10.5, fontWeight: "700", maxWidth: 72, textAlign: "center" },
  check: { position: "absolute", right: -5, bottom: -5, width: 18, height: 18, borderRadius: 9, backgroundColor: COLORS.success, alignItems: "center", justifyContent: "center", borderWidth: 1.5, borderColor: GLASS.border },
  checkText: { color: "#04150d", fontSize: 12, fontWeight: "900" },
  later: { width: "100%", height: 44, borderRadius: RADIUS.pill, backgroundColor: FILLS[2], alignItems: "center", justifyContent: "center", marginTop: 20 },
  laterText: { color: COLORS.text, fontSize: 14, fontWeight: "800" },
  footnote: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 11 },
  footnoteText: { color: COLORS.subtle, fontSize: 11 },
});
